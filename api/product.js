import { AsyncLocalStorage } from "node:async_hooks";
import { buildProductQuery } from "../lib/product-queries.js";
import { collectPurchases } from "../lib/purchase.js";
import { findProductImage } from "../lib/product-image.js";
import { lookupHealthFood, lookupFood, lookupOverseasBlock } from "../lib/mfds.js";
import { classifyProduct } from "../lib/classify.js";
import { makeField, findUnsourcedFacts } from "../lib/product-format.js";
import { makeSourceResult } from "../lib/lookup-format.js";
import { makeCacheKey, getCachedCard, saveCard, saveAdvertiserMatch } from "../lib/cache.js";

const SOURCE_TIMEOUT_MS = 12_000;
const MAX_SOURCE_RECORDS = 3;
const MFDS_INTERVAL_MS = 300;
const NON_FOOD_HINTS = ["의류", "패션", "잡화", "화장품", "뷰티", "전자"];
const NON_FOOD_MESSAGE = "식품이 아닌 제품이라 조회하지 않았어요";
const TIMEOUT_MESSAGE = "시간이 오래 걸려 건너뛰었어요";
const FAILURE_MESSAGE = "조회 중 문제가 생겨 건너뛰었어요";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

// 이 API의 조회 문맥에서만 기존 lib 로그를 가린다. 다른 요청의 로그는 그대로 전달한다.
// 문맥은 늦게 끝나는 조회에도 남아, 시간 초과 뒤 원본 로그가 새어 나오지 않는다.
const LOG_STATE = Symbol.for("adcheck.product.logState");
if (!globalThis[LOG_STATE]) {
  const scope = new AsyncLocalStorage();
  const write = console.log.bind(console);
  console.log = (...args) => {
    const context = scope.getStore();
    if (!context) return write(...args);
    const entry = args[0];
    if (isObject(entry) && typeof entry.status === "string" && Number.isFinite(entry.elapsedMs)) {
      context.events.push({ status: entry.status, elapsedMs: entry.elapsedMs });
    }
  };
  globalThis[LOG_STATE] = { scope, write };
}
const logging = globalThis[LOG_STATE];

function validClues(clues) {
  if (!isObject(clues)) return false;
  for (const key of ["brands", "urls", "adCopy"]) {
    if (clues[key] != null && (!Array.isArray(clues[key]) ||
        !clues[key].every((item) => isObject(item) && typeof item.value === "string"))) return false;
  }
  for (const key of ["accountName", "productName", "productCategory", "platform"]) {
    if (clues[key] != null && (!isObject(clues[key]) || typeof clues[key].value !== "string")) return false;
  }
  return true;
}

function validAdvertiser(value) {
  return isObject(value) && ["auto", "user", "none"].includes(value.selectedBy) &&
    ["key", "name", "domain", "grade", "basis"].every((key) => value[key] == null || typeof value[key] === "string");
}

function visionInput(value) {
  const pages = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!isObject(item) || !text(item.url)) continue;
    try {
      const url = new URL(item.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
      pages.push({ url: url.href, title: typeof item.title === "string" ? Array.from(item.title).slice(0, 200).join("") : "" });
      if (pages.length === 10) break;
    } catch { /* 주소가 아닌 항목과 추가 속성은 쓰지 않는다. */ }
  }
  return pages;
}

function requestInput(body) {
  // 원본 본문·이미지 데이터·AI 원본을 비동기 조회가 끝날 때까지 보관하지 않는다.
  const clues = body.confirmedClues ?? {};
  const clue = (value) => value == null ? null : { value: value.value, source: text(value.source) };
  const selected = body.selectedAdvertiser;
  return {
    confirmedClues: { brands: (clues.brands ?? []).map(clue), productName: clue(clues.productName), productCategory: clue(clues.productCategory) },
    selectedAdvertiser: { key: text(selected.key), name: text(selected.name), domain: text(selected.domain),
      grade: text(selected.grade) ?? "unavailable", selectedBy: selected.selectedBy, basis: text(selected.basis) },
    visionPages: visionInput(body.visionPages),
  };
}

const sourceError = (source, message) => makeSourceResult({ source, status: "error", message });
function normalizeSource(source, value) {
  if (!isObject(value) || value.source !== source || !Array.isArray(value.records)) throw new Error("invalid source");
  if (typeof value.checkedAt !== "string" || !Number.isFinite(Date.parse(value.checkedAt))) throw new Error("invalid timestamp");
  return { ...makeSourceResult({ source, status: value.status, query: text(value.query), url: text(value.url),
    records: value.records, message: text(value.message) }), checkedAt: value.checkedAt };
}

/** lib가 취소 신호를 받지 않으므로 12초 뒤 결과만 제외하고 늦은 실패도 처리한다. */
async function runLookup(work, normalize, fallback) {
  const started = performance.now();
  const context = { events: [] };
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback(TIMEOUT_MESSAGE)), SOURCE_TIMEOUT_MS); });
  const task = logging.scope.run(context, () => Promise.resolve().then(work).then(normalize).catch(() => fallback(FAILURE_MESSAGE)));
  try { return { value: await Promise.race([task, deadline]), elapsedMs: Math.round(performance.now() - started), events: context.events }; }
  finally { clearTimeout(timer); }
}

async function runSource(source, work) {
  const state = await runLookup(work, (value) => normalizeSource(source, value), (message) => sourceError(source, message));
  logging.write({ source, status: state.value.status, elapsedMs: state.elapsedMs });
  return state.value;
}

async function runFoodSources(productQuery) {
  const { productName, advertiserName, brand, categoryHint } = productQuery;
  const companyHint = advertiserName ?? brand;
  const lookups = [
    ["mfds_hff", () => lookupHealthFood({ productName, companyHint })],
    ["mfds_food", () => lookupFood({ productName, companyHint })],
    ["mfds_overseas_block", () => lookupOverseasBlock({ productName, brand })],
  ];
  const nonFood = NON_FOOD_HINTS.some((hint) => categoryHint?.includes(hint));
  const sources = [];
  for (const [source, work] of lookups) {
    if (nonFood) {
      sources.push(makeSourceResult({ source, status: "skipped", query: productName, message: NON_FOOD_MESSAGE }));
      logging.write({ source, status: "skipped", elapsedMs: 0 });
    } else {
      if (sources.length) await new Promise((resolve) => setTimeout(resolve, MFDS_INTERVAL_MS));
      sources.push(await runSource(source, work));
    }
  }
  return sources;
}

function imageFailure(purchases, message) {
  const targets = purchases.filter((item) => ["official", "sale_page"].includes(item.kind)).slice(0, 2);
  return { field: makeField({ key: "image", grade: "unavailable", note: message }),
    sourceResults: targets.map((item) => sourceError(item.source, message)) };
}

async function runImage(purchases, productQuery) {
  const state = await runLookup(() => findProductImage({ purchases, productQuery }), (value) => {
    if (!isObject(value?.field) || value.field.key !== "image" || !Array.isArray(value.sourceResults)) throw new Error("invalid image result");
    return { field: value.field, sourceResults: value.sourceResults.map((item) => normalizeSource(item.source, item)) };
  }, (message) => imageFailure(purchases, message));
  state.value.sourceResults.forEach((source, index) => logging.write({ source: source.source, status: source.status,
    elapsedMs: source.message === TIMEOUT_MESSAGE ? state.elapsedMs : state.events[index]?.elapsedMs ?? state.elapsedMs }));
  return state.value;
}

function removeUnsourcedFacts(card) {
  for (const key of findUnsourcedFacts(card)) {
    if (Object.hasOwn(card.fields, key)) card.fields[key] = makeField({ key, grade: "unavailable", note: "출처를 확인하지 못했어요" });
    else {
      const index = /^purchases\[(\d+)\]$/.exec(key)?.[1];
      if (index !== undefined && card.purchases[index]) card.purchases[index] = { ...card.purchases[index], grade: "unavailable" };
    }
    logging.write(key);
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ ok: false, error: "POST 요청만 사용할 수 있어요." });
    }
    let body = req.body;
    if (typeof body === "string" || Buffer.isBuffer(body)) {
      try { body = JSON.parse(body.toString()); } catch {
        return res.status(400).json({ ok: false, error: "요청을 JSON 형식으로 보내 주세요." });
      }
    }
    if (!isObject(body) || !validAdvertiser(body.selectedAdvertiser)) {
      return res.status(400).json({ ok: false, error: "선택한 광고주 정보를 확인해 주세요. 선택하지 않았다면 selectedBy를 none으로 보내 주세요." });
    }
    if (body.confirmedClues != null && !validClues(body.confirmedClues)) {
      return res.status(400).json({ ok: false, error: "확인한 단서의 입력 형식을 확인해 주세요." });
    }
    const refresh = body.refresh === true;
    const { confirmedClues, selectedAdvertiser, visionPages } = requestInput(body);
    body = null;
    req.body = undefined;

    const productQuery = buildProductQuery({ confirmedClues, selectedAdvertiser });
    const cacheKey = makeCacheKey(productQuery, selectedAdvertiser);
    const cachedCard = refresh ? null : await getCachedCard(cacheKey);
    if (selectedAdvertiser.selectedBy === "user" && productQuery.brand) {
      void saveAdvertiserMatch({ brand: productQuery.brand, selectedAdvertiser }).catch(() => {});
    }
    if (cachedCard) return res.status(200).json({ ok: true, card: cachedCard, cached: true });
    const purchases = collectPurchases({ productQuery, selectedAdvertiser, visionPages });
    let image = null, hff = null, food = null, block = null;
    if (productQuery.hasProduct) {
      const states = await Promise.allSettled([
        runImage(purchases, productQuery),
        runFoodSources(productQuery),
      ]);
      image = states[0].status === "fulfilled" ? states[0].value : imageFailure(purchases, FAILURE_MESSAGE);
      [hff, food, block] = states[1].status === "fulfilled" ? states[1].value
        : ["mfds_hff", "mfds_food", "mfds_overseas_block"].map((source) => sourceError(source, FAILURE_MESSAGE));
    }
    const { category, ingredients, hazard } = classifyProduct({ productQuery, hff, food, block });
    const none = selectedAdvertiser.selectedBy === "none";
    const card = {
      advertiser: { key: none ? null : selectedAdvertiser.key, name: productQuery.advertiserName,
        domain: productQuery.advertiserDomain, grade: none ? "unavailable" : selectedAdvertiser.grade, selectedBy: selectedAdvertiser.selectedBy },
      product: productQuery.productName
        ? { name: productQuery.productName, nameSource: confirmedClues.productName?.source === "user" ? "user" : "ai_clue" }
        : { name: null, nameSource: null },
      fields: { image: image?.field ?? makeField({ key: "image", grade: "not_applicable" }), category, ingredients, hazard },
      purchases,
      sources: [...(image?.sourceResults ?? []), hff, food, block].filter(Boolean)
        .map((source) => ({ ...source, records: source.records.slice(0, MAX_SOURCE_RECORDS) })),
      checkedAt: new Date().toISOString(),
    };
    removeUnsourcedFacts(card);
    if (!card.sources.some((source) => source.status === "error")) await saveCard(cacheKey, card);
    return res.status(200).json({ ok: true, card, cached: false });
  } catch {
    return res.status(500).json({ ok: false, error: "제품·구매처 확인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요." });
  } finally { req.body = undefined; }
}
