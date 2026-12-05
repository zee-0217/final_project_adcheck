import { makeRecord, makeSourceResult, normalizeDomain } from "./lookup-format.js";

const SOURCE = "meta_ad_library";
const TIMEOUT_MS = 8_000;
const LIBRARY_URL = "https://www.facebook.com/ads/library/";
const FIELDS = [
  "id", "page_id", "page_name", "ad_creative_bodies", "ad_creative_link_captions",
  "ad_snapshot_url", "publisher_platforms", "ad_delivery_start_time",
];

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function searchTerms(queries) {
  const brands = Array.isArray(queries?.brandTerms) ? queries.brandTerms.map((item) => item?.value) : [];
  const accounts = Array.isArray(queries?.accountNames) ? queries.accountNames : [];
  const seen = new Set();
  return [...brands, ...accounts].map(text).filter((term) => {
    const key = term.normalize("NFKC").toLowerCase();
    if (!term || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 3);
}

function libraryUrl(params) {
  const url = new URL(LIBRARY_URL);
  url.search = new URLSearchParams({
    active_status: "all", ad_type: "all", country: "KR", ...params, media_type: "all",
  }).toString();
  return url.href;
}

// 코드 100 중 필드 이름을 명시한 오류만 복구한다. 일반적인 매개변수·권한 오류에는 적용하지 않는다.
function unsupportedField(error, fields) {
  if (Number(error?.code) !== 100 || typeof error.message !== "string") return null;
  const patterns = [
    /(?:nonexisting|nonexistent|non-existent|unknown|invalid|unsupported)\s+field\s*[:=]?\s*[(["'`]?([a-z_][a-z0-9_]*)/gi,
    /cannot\s+query\s+field\s*[(["'`]?([a-z_][a-z0-9_]*)/gi,
    /field\s*[(["'`]?([a-z_][a-z0-9_]*)[)\]"'`]*\s+(?:is\s+)?(?:not\s+(?:a\s+)?(?:valid|supported)|does\s+not\s+exist)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of error.message.matchAll(pattern)) {
      if (fields.includes(match[1])) return match[1];
    }
  }
  return null;
}

function metaErrorMessage(error, status) {
  const code = Number(error?.code);
  const prefix = Number.isFinite(code) ? `Meta 오류 코드 ${code}: ` : `Meta HTTP 오류 ${status}: `;
  if (code === 190) return `${prefix}Meta 토큰이 만료됐어요. 새로 받아 .env에 넣어 주세요`;
  if ([10, 200].includes(code)) return `${prefix}광고 라이브러리 API 접근 권한을 확인해 주세요.`;
  if ([4, 17, 32, 613].includes(code) || status === 429) {
    return `${prefix}Meta 조회 요청이 많아요. 잠시 후 다시 시도해 주세요.`;
  }
  if (code === 100) return `${prefix}요청한 검색 조건 또는 필드를 사용할 수 없어요.`;
  return `${prefix}Meta 광고 라이브러리를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.`;
}

/**
 * @param {{brandTerms?: Array<{value: string, from: "clue"|"ai"}>, accountNames?: string[]}} queries
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 * 검색어는 브랜드, 계정명 순서로 중복 없이 최대 3개다. 페이지별 광고 ID는 중복 집계하지 않는다.
 * matchedTerm은 그 페이지를 처음 찾은 검색어이며, query에는 실제 시도한 검색어를 |로 구분해 적는다.
 * 필드 재시도를 제외하면 검색어당 한 번(최대 25개) 조회하고, 페이지네이션은 하지 않는다.
 * 중간 실패는 이미 얻은 records를 보존한 error로 반환한다. 요청 URL·원본 오류·토큰을 로그에 남기지 않는다.
 */
export async function searchMetaAds(queries) {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  if (!token) {
    return makeSourceResult({ source: SOURCE, status: "skipped", message: "Meta 광고 기록은 아래 링크에서 직접 확인할 수 있어요" });
  }

  // Meta 응답이 토큰을 되돌려 주더라도 CLI 출력이나 반환값에 노출하지 않는다.
  const secrets = [...new Set([token, encodeURIComponent(token)])];
  const redact = (value) => secrets.reduce((result, secret) => result.replaceAll(secret, "[토큰 제외]"), value);
  const containsToken = (value) => secrets.some((secret) => value.includes(secret));
  function snapshotUrl(value) {
    try {
      const url = new URL(value);
      if (!["https:", "http:"].includes(url.protocol)) return null;
      url.username = "";
      url.password = "";
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (["access_token", "token", "appsecret_proof"].includes(key.toLowerCase())) url.searchParams.delete(key);
      }
      if (containsToken(url.href) || containsToken(decodeURIComponent(url.href))) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  const pages = new Map();
  const attemptedTerms = [];
  const removedFields = [];
  let firstSearchUrl = null;

  function records() {
    return [...pages.values()].map(({ adIds, ...page }) => makeRecord({
      name: page.name,
      domain: page.domain,
      sourceUrl: libraryUrl({ view_all_page_id: page.pageId, search_type: "page" }),
      detail: {
        pageId: page.pageId,
        adCount: page.adCount,
        creativeBodies: page.creativeBodies,
        snapshotUrls: page.snapshotUrls,
        platforms: page.platforms,
        firstSeen: page.firstSeen,
        matchedTerm: page.matchedTerm,
      },
    }));
  }

  function finish(status, message = null) {
    const removedMessage = removedFields.length
      ? `지원하지 않는 필드 ${removedFields.join(", ")}를 제외하고 다시 조회했어요.` : null;
    return makeSourceResult({
      source: SOURCE,
      status,
      query: attemptedTerms.length ? attemptedTerms.map(redact).join(" | ") : null,
      url: firstSearchUrl,
      records: records(),
      message: [message, removedMessage].filter(Boolean).join(" ") || null,
    });
  }

  function addAds(ads, term) {
    const append = (list, value, limit = Infinity) => {
      if (value && !list.includes(value) && list.length < limit) list.push(value);
    };
    for (const ad of ads) {
      const pageId = text(ad?.page_id);
      if (!pageId || containsToken(pageId)) continue;
      if (!pages.has(pageId)) {
        pages.set(pageId, {
          pageId, name: null, domain: null, adIds: new Set(), adCount: 0,
          creativeBodies: [], snapshotUrls: [], platforms: [], firstSeen: null, matchedTerm: redact(term),
        });
      }
      const page = pages.get(pageId);
      page.name ||= redact(text(ad.page_name)) || null;
      const adId = text(ad.id);
      if (!adId || !page.adIds.has(adId)) page.adCount += 1;
      if (adId) page.adIds.add(adId);
      if (Array.isArray(ad.ad_creative_link_captions)) {
        for (const caption of ad.ad_creative_link_captions) {
          if (typeof caption === "string" && !containsToken(caption)) page.domain ||= normalizeDomain(caption);
        }
      }
      if (Array.isArray(ad.ad_creative_bodies)) {
        for (const body of ad.ad_creative_bodies) {
          if (typeof body === "string" && body.trim()) append(page.creativeBodies, redact(body), 5);
        }
      }
      append(page.snapshotUrls, snapshotUrl(ad.ad_snapshot_url), 3);
      if (Array.isArray(ad.publisher_platforms)) {
        for (const platform of ad.publisher_platforms) append(page.platforms, redact(text(platform)));
      }
      const start = text(ad.ad_delivery_start_time);
      if (start && Number.isFinite(Date.parse(start)) &&
          (!page.firstSeen || Date.parse(start) < Date.parse(page.firstSeen))) {
        page.firstSeen = redact(start);
      }
    }
  }

  try {
    const terms = searchTerms(queries);
    if (!terms.length) return finish("skipped", "검색할 브랜드나 계정명이 없어요.");
    const version = process.env.META_API_VERSION?.trim();
    if (!version || !/^v\d+\.\d+$/.test(version)) {
      return finish("error", "META_API_VERSION을 .env에 v26.0 같은 형식으로 설정해 주세요.");
    }
    let fields = [...FIELDS];
    for (const term of terms) {
      attemptedTerms.push(term);
      firstSearchUrl ||= libraryUrl({ q: redact(term), search_type: "keyword_unordered" });
      // 제외한 필드는 다음 검색어에도 적용한다. 재시도마다 필드가 하나 줄어 반복 횟수가 제한된다.
      while (true) {
        const url = new URL(`https://graph.facebook.com/${version}/ads_archive`);
        url.search = new URLSearchParams({
          search_terms: term,
          ad_reached_countries: JSON.stringify(["KR"]),
          ad_type: "ALL",
          ad_active_status: "ALL",
          search_type: "KEYWORD_UNORDERED",
          limit: "25",
          access_token: token,
          fields: fields.join(","),
        }).toString();
        const response = await fetch(url, {
          method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
        });
        let body;
        try {
          body = await response.json();
        } catch (error) {
          if (["TimeoutError", "AbortError"].includes(error?.name)) throw error;
          return finish("error", response.ok
            ? "Meta 응답을 읽지 못했어요. 올바른 JSON 응답이 아니에요."
            : metaErrorMessage(null, response.status));
        }
        if (!response.ok || body?.error) {
          const field = unsupportedField(body?.error, fields);
          if (field && fields.length > 1) {
            fields = fields.filter((value) => value !== field);
            removedFields.push(field);
            continue;
          }
          return finish("error", metaErrorMessage(body?.error, response.status));
        }
        if (!Array.isArray(body?.data)) return finish("error", "Meta 응답에 광고 목록이 없어요. 잠시 후 다시 시도해 주세요.");
        addAds(body.data, term);
        break;
      }
    }
    return pages.size ? finish("found") : finish("not_found",
      "한국에서만 집행된 상업 광고는 API에 없는 것이 정상이에요. 검색 결과가 없어도 광고가 없다는 뜻은 아니에요.");
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "Meta 조회가 8초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : "Meta 광고 라이브러리에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}
