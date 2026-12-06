import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { buildConfirmedClues } from "./eval-identify.mjs";
import { median } from "./eval-extract.mjs";
import { findUnsourcedFacts } from "../lib/product-format.js";
import { FIELD_LABELS, GRADE_LABELS, SOURCE_LABELS, PRODUCT_SOURCE_LABELS } from "../public/js/labels.js";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const BASE_URL = "http://localhost:3000";
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4_500_000;
const FIELD_KEYS = ["image", "category", "ingredients", "hazard"];
const FACT_GRADES = new Set(["confirmed", "estimated"]);
const COUNT_STATUSES = ["found", "not_found", "skipped", "error"];
const SOURCE_NAMES = { ...SOURCE_LABELS, ...PRODUCT_SOURCE_LABELS };
const PRODUCT_SOURCES = ["official_mall", "sale_page", "mfds_hff", "mfds_food", "mfds_overseas_block"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

class EvaluationError extends Error {}

export function parseArgs(args) {
  let limit = null, refresh = true;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--limit" && limit === null && /^[1-9]\d*$/.test(args[index + 1] ?? "") &&
        Number.isSafeInteger(Number(args[index + 1]))) limit = Number(args[++index]);
    else if (args[index] === "--no-refresh" && refresh) refresh = false;
    else throw new EvaluationError("실행 방법: node scripts/eval-product.mjs [--limit 양의 정수] [--no-refresh]");
  }
  return { limit, refresh };
}

function containsImage(value) {
  if (typeof value === "string") return /^\s*data:/i.test(value);
  return value !== null && typeof value === "object" && Object.entries(value)
    .some(([key, item]) => key.toLowerCase() === "imagebase64" || containsImage(item));
}

async function readCluesCache(path) {
  try {
    const clues = JSON.parse(await readFile(path, "utf8"));
    const entry = (item) => isObject(item) && typeof item.value === "string" && typeof item.source === "string";
    if (!isObject(clues) || !["brands", "adCopy", "urls"].every((key) => Array.isArray(clues[key]) && clues[key].every(entry)) ||
        !["accountName", "productName", "productCategory", "platform"].every((key) => clues[key] === null || entry(clues[key])) || containsImage(clues)) {
      throw new EvaluationError("단서 캐시의 형식이 잘못됐거나 이미지 데이터가 있어 사용하지 않았어요.");
    }
    return clues;
  } catch (failure) {
    if (failure.code === "ENOENT") return null;
    if (failure instanceof EvaluationError) throw failure;
    throw new EvaluationError("단서 캐시를 읽지 못했어요. 해당 JSON 파일의 형식과 권한을 확인해 주세요.");
  }
}

async function requestJson(path, payload, timeoutMs) {
  let body = JSON.stringify(payload);
  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) throw new EvaluationError(`${path}: 요청 크기가 전송 한도를 넘어 보내지 않았어요.`);
  try {
    const pending = fetch(`${BASE_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body, signal: AbortSignal.timeout(timeoutMs) });
    body = null;
    const response = await pending;
    let data;
    try { data = await response.json(); } catch (failure) {
      if (["TimeoutError", "AbortError"].includes(failure.name)) throw failure;
      throw new EvaluationError(`${path}: 서버가 JSON이 아닌 응답을 보냈어요 (HTTP ${response.status}).`);
    }
    if (!response.ok || data?.ok !== true) {
      const reason = typeof data?.error === "string" && !/imageBase64|data:/i.test(data.error)
        ? data.error.replace(/\s+/gu, " ").slice(0, 300) : `요청에 실패했어요 (HTTP ${response.status}).`;
      throw new EvaluationError(`${path}: ${reason}`);
    }
    return data;
  } catch (failure) {
    if (failure instanceof EvaluationError) throw failure;
    throw new EvaluationError(["TimeoutError", "AbortError"].includes(failure.name)
      ? `${path}: ${timeoutMs / 1000}초 안에 응답을 받지 못했어요.`
      : `${path}: 로컬 서버에 연결하지 못했어요. localhost:3000의 vercel dev 실행 상태를 확인해 주세요.`);
  } finally { body = null; }
}

export function selectAdvertiser(result) {
  if (!isObject(result) || !["confirmed", "candidates", "none"].includes(result.status) || !Array.isArray(result.candidates) ||
      !Array.isArray(result.sources) || result.candidates.some((candidate) => !isObject(candidate))) {
    throw new EvaluationError("광고주 식별 응답의 형식이 올바르지 않아요.");
  }
  const candidate = result.candidates[0];
  return { key: candidate?.key ?? null, name: candidate?.name ?? null, domain: candidate?.domain ?? null,
    grade: candidate?.grade ?? "unavailable", evidence: candidate ? structuredClone(Array.isArray(candidate.evidence) ? candidate.evidence : []) : [],
    selectedBy: candidate ? "auto" : "none", checkedAt: result.checkedAt ?? new Date().toISOString() };
}

export function visionPages(result) {
  return result.sources.filter((source) => source?.source === "vision_web")
    .flatMap((source) => Array.isArray(source.records) ? source.records : []).filter((record) => {
      try {
        const url = new URL(record?.sourceUrl);
        return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
      } catch { return false; }
    }).slice(0, 10).map((record) => ({ url: record.sourceUrl, title: typeof record.name === "string" ? record.name : null }));
}

export function analyzeCard(card) {
  if (!isObject(card)) throw new EvaluationError("제품·구매처 응답에 카드가 없어요.");
  const fields = isObject(card.fields) ? card.fields : {};
  const purchases = Array.isArray(card.purchases) ? card.purchases : [];
  const sources = Array.isArray(card.sources) ? card.sources : [];
  const fieldGrades = Object.fromEntries(FIELD_KEYS.map((key) => [key, fields[key]?.grade ?? null]));
  const unsourcedCount = findUnsourcedFacts(card).length;
  // 검사 함수와 같은 범위: confirmed/estimated 필드 + URL 검사를 받는 모든 구매처.
  const factCount = Object.values(fields).filter((field) => FACT_GRADES.has(field?.grade)).length + purchases.length;
  // 제품이 없는 광고는 API가 네 필드 모두 not_applicable로 반환한다.
  const noProduct = FIELD_KEYS.every((key) => fieldGrades[key] === "not_applicable");
  return {
    advertiserName: card.advertiser?.name ?? null, advertiserGrade: card.advertiser?.grade ?? null,
    productName: card.product?.name ?? null, fieldGrades, categoryValue: fields.category?.value ?? null,
    purchaseCounts: Object.fromEntries(["official", "sale_page", "search_link"].map((kind) => [kind, purchases.filter((item) => item?.kind === kind).length])),
    officialUrl: purchases.find((item) => item?.kind === "official")?.url ?? null,
    sources: sources.filter(isObject).map((source) => ({ source: source.source, status: source.status })), unsourcedCount, factCount,
    completed: isObject(card.advertiser) && FIELD_KEYS.every((key) => Object.hasOwn(GRADE_LABELS, fieldGrades[key])) &&
      (purchases.length > 0 || noProduct) && sources.length > 0 && unsourcedCount === 0,
  };
}

export async function evaluateImage(imagePath, { cluesCacheDir, refresh = true }) {
  const record = { filename: basename(imagePath), advertiserName: null, advertiserGrade: null, productName: null,
    fieldGrades: Object.fromEntries(FIELD_KEYS.map((key) => [key, null])), categoryValue: null,
    purchaseCounts: { official: 0, sale_page: 0, search_link: 0 }, officialUrl: null, sources: [],
    unsourcedCount: 0, factCount: 0, completed: false, durationMs: null, error: null, cluesCached: false };
  let resized = null, imageBase64 = null, payload = null;
  try {
    // 확장자까지 포함해 이름이 같은 JPG·PNG의 캐시가 섞이지 않게 한다: 사진.jpg.json.
    const cachePath = join(cluesCacheDir, `${record.filename}.json`);
    let confirmedClues = await readCluesCache(cachePath);
    record.cluesCached = confirmedClues !== null;
    try {
      resized = await sharp(imagePath).autoOrient()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
    } catch { throw new EvaluationError("이미지를 읽거나 줄이지 못했어요. 파일 형식과 손상 여부를 확인해 주세요."); }
    if (resized.length > MAX_IMAGE_BYTES) throw new EvaluationError("이미지를 줄인 뒤에도 4MB를 넘어서 보내지 않았어요.");
    imageBase64 = resized.toString("base64");
    resized = null;
    if (!confirmedClues) {
      payload = { imageBase64, mimeType: "image/jpeg", platform: "unknown", text: { brand: "", adCopy: "", urlOrAccount: "" } };
      const extraction = await requestJson("/api/extract", payload, 30_000);
      payload.imageBase64 = null;
      confirmedClues = buildConfirmedClues(extraction.clues);
      if (containsImage(confirmedClues)) throw new EvaluationError("추출 응답에 이미지 데이터가 있어 단서 캐시에 저장하지 않았어요.");
      await mkdir(cluesCacheDir, { recursive: true });
      try { await writeFile(cachePath, JSON.stringify(confirmedClues, null, 2) + "\n", { encoding: "utf8", flag: "wx" }); }
      catch (failure) {
        if (failure.code !== "EEXIST") throw new EvaluationError("단서 캐시를 저장하지 못했어요. 폴더 권한과 저장 공간을 확인해 주세요.");
        confirmedClues = await readCluesCache(cachePath);
        if (!confirmedClues) throw new EvaluationError("단서 캐시가 사라졌어요. 다시 실행해 주세요.");
      }
    }
    record.productName = confirmedClues.productName?.value ?? null;
    payload = { confirmedClues, imageBase64, mimeType: "image/jpeg" };
    const { result } = await requestJson("/api/identify", payload, 40_000);
    payload.imageBase64 = null;
    imageBase64 = null;
    const selectedAdvertiser = selectAdvertiser(result);
    record.advertiserName = selectedAdvertiser.name;
    record.advertiserGrade = selectedAdvertiser.grade;
    payload = { confirmedClues, selectedAdvertiser, visionPages: visionPages(result) };
    if (refresh) payload.refresh = true;
    let product;
    const started = performance.now();
    try { product = await requestJson("/api/product", payload, 40_000); }
    finally { record.durationMs = Math.round(performance.now() - started); }
    Object.assign(record, analyzeCard(product.card));
  } catch (failure) {
    record.error = failure instanceof EvaluationError ? failure.message : "평가 중 예상하지 못한 오류가 발생했어요.";
  } finally {
    if (payload && Object.hasOwn(payload, "imageBase64")) payload.imageBase64 = null;
    payload = null;
    imageBase64 = null;
    resized = null;
  }
  return record;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function sourceKeys(results) {
  return [...new Set([...PRODUCT_SOURCES, ...results.flatMap((result) => result.sources.map((source) => source.source))])];
}

export function buildCsv(results) {
  const sources = sourceKeys(results);
  const rows = [["파일명", "광고주 이름", "광고주 grade", "제품명", ...FIELD_KEYS.map((key) => `${FIELD_LABELS[key]} grade`), "분류 value",
    "official 개수", "sale_page 개수", "search_link 개수", "공식몰 주소", ...sources.map((source) => `${SOURCE_NAMES[source] ?? source} status`),
    "findUnsourcedFacts 개수", "①~⑤ 표시", "걸린 시간(ms, product 요청만)", "실패 이유", "사진 맞음(O/X)", "분류 맞음(O/X)", "공식몰 맞음(O/X)", "메모"]];
  for (const result of results) rows.push([result.filename, result.advertiserName, result.advertiserGrade, result.productName,
    ...FIELD_KEYS.map((key) => result.fieldGrades[key]), result.categoryValue, ...["official", "sale_page", "search_link"].map((kind) => result.purchaseCounts[kind]),
    result.officialUrl, ...sources.map((source) => result.sources.filter((item) => item.source === source).map((item) => item.status).join(" | ")),
    result.unsourcedCount, result.completed ? "Y" : "N", result.durationMs, result.error, "", "", "", ""]);
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function summarize(results) {
  const gradeCounts = Object.fromEntries(FIELD_KEYS.map((key) => [key, Object.fromEntries([...Object.keys(GRADE_LABELS), "missing"].map((grade) => [grade, 0]))]));
  const sourceCounts = Object.fromEntries(sourceKeys(results).map((source) => [source, Object.fromEntries(COUNT_STATUSES.map((status) => [status, 0]))]));
  for (const result of results) {
    for (const key of FIELD_KEYS) gradeCounts[key][Object.hasOwn(GRADE_LABELS, result.fieldGrades[key]) ? result.fieldGrades[key] : "missing"]++;
    for (const { source, status } of result.sources) if (COUNT_STATUSES.includes(status)) sourceCounts[source][status]++;
  }
  const factCount = results.reduce((sum, result) => sum + result.factCount, 0);
  const unsourcedCount = results.reduce((sum, result) => sum + result.unsourcedCount, 0);
  const times = results.map((result) => result.durationMs).filter(Number.isFinite);
  return { total: results.length, completedCount: results.filter((result) => result.completed).length, factCount, unsourcedCount,
    unsourcedRatio: factCount ? unsourcedCount / factCount : null, gradeCounts, sourceCounts, medianDurationMs: times.length ? median(times) : null };
}

function timeStamp(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}-${String(date.getUTCMilliseconds()).padStart(3, "0")}`;
}

export async function runEvaluation({ limit = null, refresh = true, imagesDir = join(PROJECT_ROOT, "tests", "images"),
  resultsDir = join(PROJECT_ROOT, "tests", "results"), wait = delay, now = () => new Date(), log = console.log } = {}) {
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new EvaluationError("--limit에는 1 이상의 정수를 넣어 주세요.");
  let entries;
  try { entries = await readdir(imagesDir, { withFileTypes: true }); }
  catch { throw new EvaluationError("tests/images 폴더를 만들고 PNG, JPG, WEBP 이미지를 넣어 주세요."); }
  const files = entries.filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })).slice(0, limit ?? undefined);
  if (!files.length) throw new EvaluationError("tests/images에 평가할 PNG, JPG, WEBP 이미지가 없어요.");
  await mkdir(resultsDir, { recursive: true });
  const csvPath = join(resultsDir, `product-${timeStamp(now())}.csv`);
  const results = [];
  log(`평가 시작: ${files.length}장, 이미지 사이에 2초 대기, 제품 캐시 ${refresh ? "우회" : "사용"}`);
  const cluesCacheDir = join(resultsDir, "clues-cache");
  for (const [index, filename] of files.entries()) {
    if (index) await wait(2000);
    const result = await evaluateImage(join(imagesDir, filename), { cluesCacheDir, refresh });
    results.push(result);
    log(`[${index + 1}/${files.length}] ${filename}: ①~⑤ ${result.completed ? "Y" : "N"}, 제품 요청 ${result.durationMs === null ? "미실행" : `${result.durationMs}ms`}, 단서 ${result.cluesCached ? "캐시 사용" : "추출"}`);
  }
  const summary = summarize(results);
  await writeFile(csvPath, buildCsv(results), { encoding: "utf8", flag: "wx" });
  log(`\n①~⑤ 표시 ${summary.completedCount}/${summary.total}`);
  log(`출처 없는 사실 항목 비율: ${summary.unsourcedCount}/${summary.factCount} (${summary.unsourcedRatio === null ? "대상 없음" : `${(summary.unsourcedRatio * 100).toFixed(1)}%`})`);
  log("비율 분모: confirmed/estimated 필드와 URL 검사 대상인 모든 구매처 항목의 합");
  for (const [key, counts] of Object.entries(summary.gradeCounts)) log(`${FIELD_LABELS[key]} grade: ${Object.entries(counts).map(([grade, count]) => `${grade === "missing" ? "미수신/기타" : grade} ${count}`).join(" / ")}`);
  for (const [source, counts] of Object.entries(summary.sourceCounts)) log(`${SOURCE_NAMES[source] ?? source}: ${COUNT_STATUSES.map((status) => `${status} ${counts[status]}`).join(" / ")}`);
  log(`제품 요청 시간 중앙값: ${summary.medianDurationMs === null ? "측정 없음" : `${summary.medianDurationMs}ms`} (축소·추출·식별·2초 대기 제외)`);
  for (const result of results.filter((item) => item.error)) log(`실패: ${result.filename} · ${result.error}`);
  log(`CSV: ${csvPath}`);
  return { results, summary, csvPath };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  Promise.resolve().then(() => runEvaluation(parseArgs(process.argv.slice(2)))).catch((failure) => {
    console.error(failure instanceof EvaluationError ? failure.message : "결과를 저장하지 못했어요. 폴더 권한과 저장 공간을 확인해 주세요.");
    process.exitCode = 1;
  });
}
