import { GoogleGenAI } from "@google/genai";
import { readSiteFooter } from "./site-footer.js";
import { normalizeDomain, normalizeName } from "./lookup-format.js";

const TIMEOUT_MS = 10_000;
const FOOTER_TIMEOUT_MS = 4_000;
// lib/ftc.js의 제작 플랫폼과 lib/site-footer.js의 입점형 쇼핑몰 목록. 하위 도메인도 제외한다.
// 기존 파일의 상수는 export되지 않으므로 이 파일에서 동일한 목록을 적용한다.
const EXCLUDED_DOMAINS = [
  "cafe24.com", "imweb.me", "sixshop.com", "godo.co.kr", "makeshop.co.kr", "smartstore.naver.com",
  "coupang.com", "oliveyoung.co.kr", "brand.naver.com", "musinsa.com", "11st.co.kr",
  "gmarket.co.kr", "auction.co.kr", "kurly.com", "zigzag.kr", "ably.co.kr",
];

const excluded = (domain) => EXCLUDED_DOMAINS.some((platform) => domain === platform || domain.endsWith(`.${platform}`));
const SEARCH_EXCLUDED_DOMAINS = [
  "instagram.com", "facebook.com", "fb.com", "fb.me", "youtube.com", "youtu.be",
  "x.com", "twitter.com", "tiktok.com", "threads.net", "threads.com", "pinterest.com", "pin.it",
  "blog.naver.com", "post.naver.com", "cafe.naver.com", "blog.daum.net", "tistory.com", "pf.kakao.com",
  "wikipedia.org", "namu.wiki", "wikidata.org", "wikimedia.org",
  "news.naver.com", "news.daum.net", "news.google.com",
];

function searchDomain(text) {
  if (typeof text !== "string") return null;
  for (const value of [text, ...(text.match(/\{[^{}]*\}/g) ?? [])]) {
    try {
      const result = JSON.parse(value);
      if (result && Object.hasOwn(result, "domain")) return normalizeDomain(result.domain);
    } catch { /* 설명·코드 블록이 섞이면 JSON 객체 부분만 확인한다. */ }
  }
  return null;
}

async function searchOfficialSite(name, deadline = performance.now() + TIMEOUT_MS) {
  let timer;
  const controller = new AbortController();
  const warn = (status) => console.warn("공식 사이트 검색 실패", { status });
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL;
    if (!apiKey?.trim() || !model?.trim()) { warn("not_configured"); return null; }
    const remaining = deadline - performance.now();
    if (remaining <= 0) { warn("timeout"); return null; }
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => { controller.abort(); warn("timeout"); resolve(null); }, remaining);
    });
    const work = async () => {
      const ai = new GoogleGenAI({ vertexai: false, apiKey,
        httpOptions: { timeout: Math.max(1, Math.ceil(remaining)), retryOptions: { attempts: 1 } } });
      const request = {
        model,
        contents: `${JSON.stringify(name)} 브랜드의 공식 웹사이트를 검색해서 찾아라. 쇼핑몰 제작·입점 플랫폼, SNS, 뉴스, 위키는 제외한다.\n` +
          'JSON 한 줄로만 답한다: {"domain":"..."}. 모르면 {"domain":null}. 도메인은 실제 검색 결과에서 고른다.',
        config: { tools: [{ googleSearch: {} }], temperature: 0, abortSignal: controller.signal },
      };
      // 검색과 JSON 모드의 조합에 의존하지 않고 응답 본문에서 JSON만 읽는다.
      let response;
      try { response = await ai.models.generateContent(request); } catch (error) {
        const fallback = process.env.GEMINI_FALLBACK_MODEL?.trim();
        if (controller.signal.aborted) return null;
        if (Number(error?.status) !== 429 || !fallback) throw error;
        warn(429);
        response = await ai.models.generateContent({ ...request, model: fallback });
      }
      if (controller.signal.aborted || performance.now() >= deadline) return null;
      const domain = searchDomain(response.text);
      if (!domain) { warn("not_found"); return null; }
      if (excluded(domain) || SEARCH_EXCLUDED_DOMAINS.some((base) => domain === base || domain.endsWith(`.${base}`))) {
        warn("excluded_domain"); return null;
      }
      const metadata = response.candidates?.[0]?.groundingMetadata ?? response.groundingMetadata;
      const chunks = Array.isArray(metadata?.groundingChunks) ? metadata.groundingChunks : [];
      const sources = [];
      const seen = new Set();
      for (const chunk of chunks) {
        const web = chunk?.web;
        if (!web || (normalizeDomain(web.title) !== domain && normalizeDomain(web.uri) !== domain)) continue;
        let uri = null;
        if (typeof web.uri === "string") {
          try {
            const url = new URL(web.uri);
            if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
            uri = web.uri;
          } catch { continue; }
        }
        const title = typeof web.title === "string" ? web.title : null;
        const key = JSON.stringify([title, uri]);
        if (seen.has(key)) continue;
        seen.add(key);
        sources.push({ title, uri });
        if (sources.length === 2) break;
      }
      if (!sources.length) { warn("ungrounded_domain"); return null; }
      return { domain, footerName: null, url: `https://${domain}`, method: "search", sources };
    };
    return await Promise.race([work().catch((error) => {
      if (!controller.signal.aborted) {
        const status = Number(error?.status);
        warn(Number.isInteger(status) && status >= 100 && status <= 599 ? status : "unknown");
      }
      return null;
    }), timeout]);
  } catch {
    warn("unknown");
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * AI가 추정한 앞의 두 도메인만 조회하고, 실제 하단 상호가 이름과 일치·포함 관계일 때 반환한다.
 * 하단 확인에 실패하면 Google 검색으로 한 번 보완하고 검색 출처의 도메인을 대조한다.
 * 전체 10초 중 하단 조회는 최대 4초, 검색은 남은 시간을 쓴다. 키·HTML·이미지는 저장하거나 출력하지 않는다.
 * readSiteFooter는 취소 신호를 받지 않아, 하단 대기 제한 뒤 반환된 조회 결과는 무시한다.
 * @param {{name: string, domainGuesses: string[]}|null} input
 * @returns {Promise<{domain: string, footerName: string|null, url: string, method: "footer"|"search", sources?: Array<{title: string|null, uri: string|null}>}|null>}
 */
export async function findOfficialSite(input = {}) {
  const deadline = performance.now() + TIMEOUT_MS;
  let timer;
  try {
    const originalName = typeof input?.name === "string" ? input.name.trim() : "";
    const name = normalizeName(originalName);
    if (!name) return null;
    const domains = [...new Set((Array.isArray(input?.domainGuesses) ? input.domainGuesses : []).slice(0, 2).map(normalizeDomain)
      .filter((domain) => domain && !excluded(domain)))];
    const footerDeadline = Math.min(deadline, performance.now() + FOOTER_TIMEOUT_MS);
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, footerDeadline - performance.now()));
    });
    for (const domain of domains) {
      if (performance.now() >= footerDeadline) break;
      let footer;
      try {
        // readSiteFooter가 받는 조회용 형식이며, AI 도메인을 사용자 단서나 점수로 승격하지 않는다.
        footer = await Promise.race([
          Promise.resolve().then(() => readSiteFooter({ domains: [{ value: domain, from: "clue" }] })), timeout,
        ]);
      } catch { continue; }
      if (!footer || performance.now() >= footerDeadline) break;
      if (!["found", "not_found"].includes(footer.status) || !Array.isArray(footer.records)) continue;
      for (const record of footer.records) {
        const footerName = normalizeName(record?.name);
        if (!footerName || !(name.includes(footerName) || footerName.includes(name))) continue;
        const rawUrl = record.sourceUrl ?? record.detail?.finalUrl;
        if (typeof rawUrl !== "string") continue;
        let url;
        try { url = new URL(rawUrl); } catch { continue; }
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
        const finalDomain = normalizeDomain(url.href);
        if (!finalDomain || excluded(finalDomain)) continue;
        return { domain: finalDomain, footerName: record.name, url: url.href, method: "footer" };
      }
    }
    clearTimeout(timer);
    return await searchOfficialSite(originalName, deadline);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
