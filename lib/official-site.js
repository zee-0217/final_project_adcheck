import { GoogleGenAI } from "@google/genai";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { readSiteFooter } from "./site-footer.js";
import { normalizeDomain, normalizeName } from "./lookup-format.js";

const TIMEOUT_MS = 10_000;
const FOOTER_TIMEOUT_MS = 4_000;
const TITLE_TIMEOUT_MS = 8_000;
const SEARCH_RESERVE_MS = 2_000;
const MAX_HTML_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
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
  "adstransparency.google.com", // 이 서비스는 검색 링크만 만들고 페이지를 가져오지 않는다.
];

const blockedDomain = (domain) => excluded(domain) || SEARCH_EXCLUDED_DOMAINS
  .some((base) => domain === base || domain.endsWith(`.${base}`));
const PRIVATE_V4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) PRIVATE_V4.addSubnet(address, prefix, "ipv4");
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
const SPECIAL_V6 = new BlockList();
for (const [address, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
  SPECIAL_V6.addSubnet(address, prefix, "ipv6");
}

class PageError extends Error {
  constructor(blocked = false) { super("공식 사이트 첫 화면을 읽지 못했어요."); this.blocked = blocked; }
}

function titleUrl(raw, base) {
  if (typeof raw !== "string" || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) throw new PageError(true);
  const authority = raw.match(/^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i)?.[1];
  if (authority && /[:@]/.test(authority)) throw new PageError(true);
  const url = new URL(raw, base);
  const domain = normalizeDomain(url.href);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
      !domain || isIP(url.hostname.replace(/^\[|\]$/g, "")) || blockedDomain(domain) ||
      /(?:^|\.)(?:localhost|localdomain|local|internal|lan|home|test|invalid|example|onion)$|\.home\.arpa$/i.test(domain)) {
    throw new PageError(true);
  }
  url.hash = "";
  return url;
}

async function titleAddresses(host, signal) {
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const addresses = await Promise.race([dns.lookup(host, { all: true, verbatim: true }), cancelled]);
    if (!addresses.length || addresses.some(({ address, family }) => isIP(address) !== family ||
        (family === 4 ? PRIVATE_V4.check(address, "ipv4") : family !== 6 ||
          !GLOBAL_V6.check(address, "ipv6") || SPECIAL_V6.check(address, "ipv6")))) throw new PageError(true);
    return addresses;
  } finally { signal.removeEventListener("abort", abort); }
}

function titlePage(url, addresses, signal) {
  return new Promise((resolve, reject) => {
    let response, stream, settled = false, size = 0, wireSize = 0;
    const chunks = [];
    const stop = () => { stream?.destroy(); response?.destroy(); request.destroy(); };
    const fail = (error) => { if (!settled) { settled = true; reject(error); stop(); } };
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({ bytes: Buffer.concat(chunks, size), contentType: String(response.headers["content-type"] ?? "") });
      stop();
    };
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET", agent: false, signal,
      headers: { "User-Agent": "AdCheck/0.1 (student project)", Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "identity" },
      // 검사한 IP로 직접 연결해 DNS 재조회와 쿠키·로그인 없이 첫 화면만 읽는다.
      lookup: (_host, options, callback) => options?.all ? callback(null, addresses)
        : callback(null, addresses[0].address, addresses[0].family),
    }, (incoming) => {
      response = incoming;
      response.on("error", fail);
      response.on("aborted", () => fail(new PageError()));
      if (REDIRECTS.has(response.statusCode)) {
        settled = true; resolve({ location: response.headers.location ?? null }); stop(); return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        fail(new PageError([403, 429].includes(response.statusCode))); return;
      }
      const contentType = String(response.headers["content-type"] ?? "");
      if (contentType && !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(contentType)) {
        fail(new PageError(true)); return;
      }
      const encoding = String(response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
      const decoders = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };
      if (encoding !== "identity" && !Object.hasOwn(decoders, encoding)) { fail(new PageError(true)); return; }
      stream = encoding === "identity" ? response : decoders[encoding]();
      stream.on("error", fail);
      stream.on("data", (chunk) => {
        if (settled) return;
        const part = chunk.subarray(0, MAX_HTML_BYTES - size);
        chunks.push(part); size += part.length;
        if (size >= MAX_HTML_BYTES) finish();
      });
      stream.on("end", finish);
      if (stream !== response) {
        response.on("data", (chunk) => { wireSize += chunk.length; if (wireSize > MAX_HTML_BYTES) finish(); });
        response.pipe(stream);
      }
    });
    request.on("error", fail);
    request.end();
  });
}

async function readSiteTitles(domain, deadline) {
  const controller = new AbortController();
  const remaining = Math.min(TITLE_TIMEOUT_MS, deadline - performance.now());
  if (remaining <= 0) return null;
  const timer = setTimeout(() => controller.abort(), remaining);
  let redirects = 0;
  try {
    for (const protocol of ["https:", "http:"]) {
      try {
        let url = titleUrl(`${protocol}//${domain}/`);
        while (true) {
          const addresses = await titleAddresses(url.hostname, controller.signal);
          const page = await titlePage(url, addresses, controller.signal);
          if (!Object.hasOwn(page, "location")) {
            const head = page.bytes.subarray(0, 4096).toString("latin1");
            const charset = page.contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
              ?? head.match(/<meta\b[^<>]*charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8";
            let html;
            try { html = new TextDecoder(charset).decode(page.bytes); } catch { html = new TextDecoder().decode(page.bytes); }
            html = html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
              .replace(/<(script|style|template|noscript)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
            const titles = [html.match(/<title\b[^<>]*>([\s\S]*?)<\/title\s*>/i)?.[1]];
            for (const match of html.matchAll(/<meta\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
              const attrs = {};
              for (const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"'=]+))/g)) {
                attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
              }
              if (attrs.property?.toLowerCase() === "og:site_name") titles.push(attrs.content);
            }
            const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
            const cleaned = titles.filter((title) => typeof title === "string").map((title) => title.replace(/<[^>]*>/g, " ")
              .replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (original, entity) => {
                if (!entity.startsWith("#")) return entities[entity.toLowerCase()];
                const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
                return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : " ";
              }).replace(/\s+/gu, " ").trim()).filter(Boolean);
            return { domain: normalizeDomain(url.href), url: url.href, titles: cleaned };
          }
          if (!page.location || redirects >= MAX_REDIRECTS) throw new PageError(true);
          redirects++;
          url = titleUrl(page.location, url);
        }
      } catch (error) {
        // 403·429, 차단된 주소, 시간 초과에는 HTTP 재시도로 우회하지 않는다.
        if (error?.blocked || controller.signal.aborted || protocol === "http:") return null;
      }
    }
    return null;
  } finally { clearTimeout(timer); controller.abort(); }
}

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

async function searchOfficialSite(name, deadline = performance.now() + TIMEOUT_MS, onReason = () => {}) {
  let timer;
  const controller = new AbortController();
  const warn = (status) => console.warn("공식 사이트 검색 실패", { status });
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL;
    if (!apiKey?.trim() || !model?.trim()) { onReason("ai_limit"); warn("not_configured"); return null; }
    const remaining = deadline - performance.now();
    if (remaining <= 0) { onReason("ai_limit"); warn("timeout"); return null; }
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => { controller.abort(); onReason("ai_limit"); warn("timeout"); resolve(null); }, remaining);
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
      const response = await ai.models.generateContent(request);
      if (controller.signal.aborted || performance.now() >= deadline) return null;
      const domain = searchDomain(response.text);
      if (!domain) { warn("not_found"); return null; }
      if (blockedDomain(domain)) {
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
        onReason("ai_limit");
        warn(Number.isInteger(status) && status >= 100 && status <= 599 ? status : "unknown");
      }
      return null;
    }), timeout]);
  } catch {
    onReason("ai_limit");
    warn("unknown");
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * AI가 추정한 앞의 두 도메인만 조회하고, 실제 하단 상호가 이름과 일치·포함 관계일 때 반환한다.
 * 하단 확인 → 실패한 도메인의 title·og:site_name 확인 → Google 검색 한 번 순서로 진행한다.
 * 전체 10초 중 하단은 최대 4초, 제목 요청은 최대 8초이며 검색에 최소 2초를 남긴다.
 * 키·HTML·이미지는 저장하거나 출력하지 않는다. 제목은 최대 1MB만 읽는다.
 * readSiteFooter는 취소 신호를 받지 않아, 하단 대기 제한 뒤 반환된 조회 결과는 무시한다.
 * @param {{name: string, domainGuesses: string[], onReason?: (reason: "found"|"not_found"|"ai_limit") => void}|null} input
 * @returns {Promise<{domain: string, footerName: string|null, url: string, method: "footer"|"title"|"search", siteTitle?: string, sources?: Array<{title: string|null, uri: string|null}>}|null>}
 */
export async function findOfficialSite(input = {}) {
  const deadline = performance.now() + TIMEOUT_MS;
  let timer;
  const report = (reason) => {
    try { if (typeof input?.onReason === "function") input.onReason(reason); } catch { /* 기존 반환 동작을 유지한다. */ }
  };
  report("not_found");
  try {
    const originalName = typeof input?.name === "string" ? input.name.trim() : "";
    const name = normalizeName(originalName);
    if (!name) return null;
    const domains = [...new Set((Array.isArray(input?.domainGuesses) ? input.domainGuesses : []).slice(0, 2).map(normalizeDomain)
      .filter((domain) => domain && !blockedDomain(domain)))];
    const blockedTitles = new Set();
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
      if (footer.status === "error" && footer.message?.includes("쇼핑몰이 자동 확인을 막아")) blockedTitles.add(domain);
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
        if (!finalDomain || blockedDomain(finalDomain)) continue;
        report("found");
        return { domain: finalDomain, footerName: record.name, url: url.href, method: "footer" };
      }
    }
    clearTimeout(timer);
    const titleDeadline = Math.min(deadline - SEARCH_RESERVE_MS, performance.now() + TITLE_TIMEOUT_MS);
    for (const domain of domains) {
      if (performance.now() >= titleDeadline) break;
      if (blockedTitles.has(domain)) continue;
      const page = await readSiteTitles(domain, titleDeadline);
      const siteTitle = page?.titles.find((title) => normalizeName(title).includes(name));
      if (!siteTitle) continue;
      report("found");
      return { domain: page.domain, footerName: null, url: page.url, method: "title", siteTitle };
    }
    const result = await searchOfficialSite(originalName, deadline, report);
    if (result) report("found");
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
