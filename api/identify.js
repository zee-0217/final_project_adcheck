import { buildQueries } from "../lib/queries.js";
import { searchMetaAds } from "../lib/meta-ads.js";
import { detectWeb } from "../lib/vision.js";
import { readSiteFooter } from "../lib/site-footer.js";
import { lookupSeller } from "../lib/ftc.js";
import { buildLinks } from "../lib/links.js";
import { collectCandidates, scoreCandidates, decide } from "../lib/score.js";
import { makeSourceResult } from "../lib/lookup-format.js";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
const SOURCE_TIMEOUT_MS = 12_000;
const MAX_SOURCE_RECORDS = 5;
const TIMEOUT_MESSAGE = "시간이 오래 걸려 건너뛰었어요";
const FAILURE_MESSAGE = "조회 중 문제가 생겨 건너뛰었어요.";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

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

function hasSearchClue(clues) {
  return [...(clues.brands ?? []), ...(clues.urls ?? []), clues.accountName].some((item) => text(item?.value));
}

function sourceError(source, message = FAILURE_MESSAGE) {
  return makeSourceResult({ source, status: "error", message });
}

function normalizeSource(source, value) {
  if (!isObject(value) || value.source !== source || !Array.isArray(value.records)) throw new Error("invalid source result");
  const result = makeSourceResult({ source, status: value.status, query: text(value.query),
    url: text(value.url), records: value.records, message: text(value.message) });
  if (typeof value.checkedAt === "string" && Number.isFinite(Date.parse(value.checkedAt))) result.checkedAt = value.checkedAt;
  if (source === "vision_web" && isObject(value.extra)) {
    result.extra = {
      entities: Array.isArray(value.extra.entities) ? value.extra.entities.filter((item) => typeof item === "string") : [],
      bestGuess: Array.isArray(value.extra.bestGuess) ? value.extra.bestGuess.filter((item) => typeof item === "string") : [],
    };
  }
  return result;
}

/** 기존 lib는 취소 신호를 받지 않으므로 12초 뒤 결과만 제외한다. 늦은 실패도 내부에서 처리한다. */
async function runSource(source, work) {
  const started = Date.now();
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve(sourceError(source, TIMEOUT_MESSAGE)), SOURCE_TIMEOUT_MS);
  });
  const task = Promise.resolve().then(work).then((value) => normalizeSource(source, value))
    .catch(() => sourceError(source));
  try {
    const result = await Promise.race([task, deadline]);
    console.log({ source, status: result.status, elapsedMs: Date.now() - started });
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupNumbers(numbers) {
  const settled = await Promise.allSettled(numbers.map((brno) => Promise.resolve().then(() => lookupSeller({ brno }))));
  const results = settled.map((entry) => {
    if (entry.status !== "fulfilled") return sourceError("ftc_mail_order");
    try { return normalizeSource("ftc_mail_order", entry.value); } catch { return sourceError("ftc_mail_order"); }
  });
  const records = results.flatMap((result) => result.records);
  const status = records.length ? "found" : results.some((result) => result.status === "error") ? "error"
    : results.some((result) => result.status === "not_found") ? "not_found" : "skipped";
  const messages = [...new Set(results.map((result) => result.message).filter(Boolean))];
  return makeSourceResult({ source: "ftc_mail_order", status, query: numbers.join(" | "),
    url: results.find((result) => result.url)?.url ?? null, records, message: messages.join(" ") || null });
}

async function footerAndSeller(queries) {
  const footer = await runSource("site_footer", () => readSiteFooter(queries));
  const numbers = [...new Set(footer.records.map((record) => record?.detail?.brno)
    .filter((brno) => typeof brno === "string" && /^\d{10}$/.test(brno)))];
  const ftc = await runSource("ftc_mail_order", () => numbers.length ? lookupNumbers(numbers)
    : makeSourceResult({ source: "ftc_mail_order", status: "skipped", message: "사업자등록번호가 없어 공정위 조회를 건너뛰었어요" }));
  return { footer, ftc };
}

export default async function handler(req, res) {
  let imageBase64 = null;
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
    if (!isObject(body) || !validClues(body.confirmedClues)) {
      return res.status(400).json({ ok: false, error: "확인한 단서의 입력 형식을 확인해 주세요." });
    }
    if (!hasSearchClue(body.confirmedClues)) {
      return res.status(400).json({ ok: false, error: "브랜드, URL, 광고 계정명 중 하나 이상 입력해 주세요." });
    }
    if (!(body.imageBase64 == null || typeof body.imageBase64 === "string") ||
        !(body.mimeType == null || typeof body.mimeType === "string")) {
      return res.status(400).json({ ok: false, error: "이미지 데이터와 파일 형식을 확인해 주세요." });
    }
    imageBase64 = body.imageBase64?.trim() || null;
    if (imageBase64) {
      if (imageBase64.length > MAX_BASE64_LENGTH) {
        return res.status(413).json({ ok: false, error: "이미지는 4MB 이하로 보내 주세요." });
      }
      if (imageBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
        return res.status(400).json({ ok: false, error: "이미지 데이터의 Base64 형식이 올바르지 않아요." });
      }
      if (Buffer.byteLength(imageBase64, "base64") > MAX_IMAGE_BYTES) {
        return res.status(413).json({ ok: false, error: "이미지는 4MB 이하로 보내 주세요." });
      }
    }

    const queries = await buildQueries(body.confirmedClues);
    const [metaState, visionState, siteState] = await Promise.allSettled([
      runSource("meta_ad_library", () => searchMetaAds(queries)),
      runSource("vision_web", () => detectWeb({ imageBase64 })),
      footerAndSeller(queries),
    ]);
    const meta = metaState.status === "fulfilled" ? metaState.value : sourceError("meta_ad_library");
    const vision = visionState.status === "fulfilled" ? visionState.value : sourceError("vision_web");
    const footer = siteState.status === "fulfilled" ? siteState.value.footer : sourceError("site_footer");
    const ftc = siteState.status === "fulfilled" ? siteState.value.ftc : sourceError("ftc_mail_order");
    // 표시 이름은 공공 기록과 쇼핑몰 표시를 우선한다. 채점 후 반환 기록만 최대 5개로 줄인다.
    const sources = [ftc, footer, meta, vision];
    const links = buildLinks(queries);
    const candidates = collectCandidates(queries, sources);
    const scored = scoreCandidates(candidates, queries, sources);
    const decision = decide(scored);
    const urls = (body.confirmedClues.urls ?? []).filter((item) => text(item.value));
    const officialOnly = urls.length > 0 && urls.every((item) => item.source === "official_guess");
    const notice = body.basis === "official_guess" || officialOnly
      ? "광고 속 링크가 아니라 브랜드 공식 사이트로 조회한 결과예요. 이 광고를 공식 브랜드가 냈는지는 확인되지 않았어요." : null;
    if (notice) {
      if (decision.status === "confirmed") decision.status = "candidates";
      decision.candidates = decision.candidates.map((candidate) => ({ ...candidate, grade: "estimated" }));
    }
    if (!(body.confirmedClues.urls ?? []).some((item) => item.source === "official_guess") &&
        !queries.domains.some((domain) => domain.from === "clue")) {
      const candidate = decision.candidates.find((item) => item.domain === null &&
        item.evidence.some((evidence) => evidence.type === "ad_name"));
      if (candidate) {
        try {
          const { findOfficialSite } = await import("../lib/official-site.js");
          const officialSiteGuess = await findOfficialSite({ name: candidate.name,
            domainGuesses: queries.domains.filter((domain) => domain.from === "ai").map((domain) => domain.value) });
          if (officialSiteGuess) candidate.officialSiteGuess = officialSiteGuess;
        } catch { /* 공식 사이트를 확인하지 못해도 기존 식별 결과는 유지한다. */ }
      }
    }
    return res.status(200).json({ ok: true, ...(notice ? { notice } : {}), result: {
      status: decision.status, candidates: decision.candidates, links,
      sources: sources.map((source) => ({ ...source, records: source.records.slice(0, MAX_SOURCE_RECORDS) })),
      checkedAt: new Date().toISOString(),
    } });
  } catch {
    return res.status(500).json({ ok: false, error: "광고주를 찾는 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요." });
  } finally {
    imageBase64 = null;
    req.body = undefined;
  }
}
