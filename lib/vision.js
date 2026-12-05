import { makeRecord, makeSourceResult, normalizeDomain } from "./lookup-format.js";

const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";
const SOURCE = "vision_web";
const TIMEOUT_MS = 10_000;
const SOCIAL_DOMAINS = [
  "instagram.com", "facebook.com", "fb.com", "fb.me", "youtube.com", "youtu.be",
  "pinterest.com", "pin.it", "blog.naver.com",
];

function cleanTitle(value) {
  if (!value) return null;
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  const title = value.replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (original, entity) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()];
      const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : " ";
    }).replace(/<[^<>]*(?:>|$)/g, "").replace(/\s+/g, " ").trim();
  return title || null;
}

function errorMessage(error, httpStatus) {
  const code = Number(error?.code);
  const status = error?.status;
  if ([401, 16].includes(code) || httpStatus === 401 || status === "UNAUTHENTICATED") {
    return "Cloud Vision 인증키를 확인해 주세요.";
  }
  if ([403, 7].includes(code) || httpStatus === 403 || status === "PERMISSION_DENIED") {
    return "Cloud Vision API 사용 설정, 결제 설정과 인증키 접근 권한을 확인해 주세요.";
  }
  if ([429, 8].includes(code) || httpStatus === 429 || status === "RESOURCE_EXHAUSTED") {
    return "Cloud Vision 조회 허용량을 초과했어요. 잠시 후 다시 시도해 주세요.";
  }
  if ([400, 3].includes(code) || httpStatus === 400 || status === "INVALID_ARGUMENT") {
    return "이미지를 분석하지 못했어요. 지원되는 이미지 파일인지 확인해 주세요.";
  }
  if ([503, 14].includes(code) || httpStatus === 503 || status === "UNAVAILABLE") {
    return "지금 Cloud Vision 서버가 붐벼요. 잠시 후 다시 시도해 주세요.";
  }
  if ([504, 4].includes(code) || httpStatus === 504 || status === "DEADLINE_EXCEEDED") {
    return "Cloud Vision 서버의 응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요.";
  }
  return "Cloud Vision 웹 검출을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.";
}

/**
 * @param {{imageBase64?: string|null}} [input]
 * @returns {Promise<import("./lookup-format.js").SourceResult & {
 *   extra: {entities: string[], bestGuess: string[]}
 * }>}
 * 같은 도메인은 하나만 반환하며 full 페이지의 제목·출처를 우선한다.
 * entities는 관련성 점수 상위 5개 설명이며, 점수가 없는 항목은 뒤에서 원래 순서를 유지한다.
 * 원본 이미지·응답·인증키·요청 URL은 저장하거나 로그에 남기지 않는다.
 */
export async function detectWeb(input = {}) {
  const started = Date.now();
  let finalStatus = "error";
  let imageBase64 = typeof input?.imageBase64 === "string" ? input.imageBase64.trim() : "";
  input = null;
  let payload = null;
  const finish = (status, message = null, records = [], extra = { entities: [], bestGuess: [] }) => {
    finalStatus = status;
    return { ...makeSourceResult({ source: SOURCE, status, records, message }), extra };
  };

  try {
    const key = process.env.VISION_API_KEY?.trim();
    if (!imageBase64) return finish("skipped", "이미지가 없어 웹 검출을 건너뛰었어요.");
    if (!key) return finish("skipped", "Cloud Vision 인증키가 설정되지 않았어요.");
    const secrets = [key, encodeURIComponent(key), imageBase64];
    const safeText = (value) => {
      if (typeof value !== "string" || !value.trim()) return null;
      let decoded = value;
      try { decoded = decodeURIComponent(value); } catch { /* URL 인코딩이 아닌 문자열은 그대로 검사한다. */ }
      return secrets.some((secret) => value.includes(secret) || decoded.includes(secret)) ? null : value.trim();
    };
    const url = new URL(ENDPOINT);
    url.searchParams.set("key", key);
    payload = { requests: [{ image: { content: imageBase64 }, features: [{ type: "WEB_DETECTION", maxResults: 10 }] }] };
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    let body;
    try {
      body = await response.json();
    } catch (error) {
      if (["TimeoutError", "AbortError"].includes(error?.name)) throw error;
      return finish("error", response.ok ? "Cloud Vision 응답을 읽지 못했어요. 올바른 JSON 응답이 아니에요." : errorMessage(null, response.status));
    }
    if (!response.ok || body?.error) return finish("error", errorMessage(body?.error, response.status));
    const result = Array.isArray(body?.responses) ? body.responses[0] : null;
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      return finish("error", "Cloud Vision 응답에 이미지 분석 결과가 없어요.");
    }
    if (result.error) return finish("error", errorMessage(result.error, response.status));
    const web = result.webDetection ?? {};
    if (typeof web !== "object" || Array.isArray(web) ||
        ["pagesWithMatchingImages", "webEntities", "bestGuessLabels"].some((field) => web[field] != null && !Array.isArray(web[field]))) {
      return finish("error", "Cloud Vision 웹 검출 결과의 형식이 올바르지 않아요.");
    }

    const pages = new Map();
    for (const page of web.pagesWithMatchingImages ?? []) {
      const sourceUrl = safeText(page?.url);
      if (!sourceUrl) continue;
      let parsed;
      try { parsed = new URL(sourceUrl); } catch { continue; }
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) continue;
      const domain = normalizeDomain(sourceUrl);
      if (!domain) continue;
      const match = Array.isArray(page.fullMatchingImages) && page.fullMatchingImages.length ? "full" : "partial";
      const existing = pages.get(domain);
      if (existing && (existing.detail.match === "full" || match !== "full")) continue;
      pages.set(domain, makeRecord({
        name: safeText(cleanTitle(safeText(page.pageTitle))), domain, sourceUrl,
        detail: { match, isSocial: SOCIAL_DOMAINS.some((social) => domain === social || domain.endsWith(`.${social}`)) },
      }));
    }
    const entities = [...(web.webEntities ?? [])]
      .sort((a, b) => (Number.isFinite(b?.score) ? b.score : -Infinity) - (Number.isFinite(a?.score) ? a.score : -Infinity))
      .slice(0, 5).map((entity) => safeText(entity?.description)).filter(Boolean);
    const bestGuess = (web.bestGuessLabels ?? []).map((label) => safeText(label?.label)).filter(Boolean);
    const records = [...pages.values()];
    return finish(records.length ? "found" : "not_found", records.length ? null : "일치하는 이미지가 있는 웹페이지를 찾지 못했어요.", records, { entities, bestGuess });
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "Cloud Vision 조회가 10초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : "Cloud Vision에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  } finally {
    if (payload) payload.requests[0].image.content = null;
    payload = null;
    imageBase64 = null;
    console.log({ elapsedMs: Date.now() - started, status: finalStatus });
  }
}
