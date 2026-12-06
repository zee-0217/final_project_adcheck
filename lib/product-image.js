import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { makeField } from "./product-format.js";
import { makeSourceResult, normalizeDomain, normalizeName } from "./lookup-format.js";

// site-footer.js의 읽기 도우미는 export되지 않아 같은 안전 규칙을 이 파일에 둔다.
// 상품 페이지를 읽으므로 입점 플랫폼은 허용하되 검색 페이지는 열지 않는다.
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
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
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

class PageError extends Error {}

function checkedUrl(raw, base) {
  if (typeof raw !== "string" || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) throw new PageError("페이지 주소 형식이 올바르지 않아요.");
  const authority = raw.match(/^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i)?.[1];
  if (authority && /[:@]/.test(authority)) throw new PageError("포트나 로그인 정보가 붙은 주소에는 요청하지 않아요.");
  let url;
  try { url = new URL(raw, base); } catch { throw new PageError("페이지 주소 형식이 올바르지 않아요."); }
  const domain = normalizeDomain(url.href);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port || !domain ||
      isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
      /(?:^|\.)(?:localhost|localdomain|local|internal|lan|home|test|invalid|example|onion)$|\.home\.arpa$/i.test(domain)) {
    throw new PageError("공개된 HTTP(S) 페이지 주소만 확인할 수 있어요.");
  }
  if (domain === "adstransparency.google.com" || domain.endsWith(".adstransparency.google.com") ||
      domain === "search.shopping.naver.com" ||
      ((domain === "coupang.com" || domain.endsWith(".coupang.com")) && /^\/np\/search(?:\/|$)/i.test(url.pathname))) {
    throw new PageError("검색 결과 페이지는 읽지 않아요. 직접 확인 링크를 이용해 주세요.");
  }
  url.hash = "";
  return url;
}

async function addressesFor(host, signal) {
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
          !GLOBAL_V6.check(address, "ipv6") || SPECIAL_V6.check(address, "ipv6")))) {
      throw new PageError("내부망이나 허용되지 않는 IP로 연결되는 주소는 확인하지 않아요.");
    }
    return addresses;
  } finally { signal.removeEventListener("abort", abort); }
}

function requestPage(url, addresses, signal) {
  return new Promise((resolve, reject) => {
    let response, stream, settled = false, size = 0, wireSize = 0;
    const chunks = [];
    const stop = () => { stream?.destroy(); response?.destroy(); request.destroy(); };
    const fail = (error) => { if (!settled) { settled = true; reject(error); stop(); } };
    const finish = (truncated = false) => {
      if (settled) return;
      settled = true;
      resolve({ bytes: Buffer.concat(chunks, size), contentType: String(response.headers["content-type"] ?? ""), truncated });
      stop();
    };
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET", agent: false, signal,
      headers: { "User-Agent": "AdCheck/0.1 (student project)", Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "identity" },
      // 확인한 IP로 연결해 DNS 재조회·쿠키·로그인 없이 읽는다.
      lookup: (_host, options, callback) => options?.all ? callback(null, addresses)
        : callback(null, addresses[0].address, addresses[0].family),
    }, (incoming) => {
      response = incoming;
      response.on("error", fail);
      response.on("aborted", () => fail(new PageError("구매처 페이지를 읽는 중 연결이 끊겼어요.")));
      if (REDIRECTS.has(response.statusCode)) {
        settled = true; resolve({ location: response.headers.location ?? null }); stop(); return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        fail(new PageError([403, 429].includes(response.statusCode)
          ? "구매처가 자동 확인을 막아 제품 사진을 읽지 못했어요." : "구매처 페이지를 열지 못했어요."));
        return;
      }
      const contentType = String(response.headers["content-type"] ?? "");
      if (contentType && !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(contentType)) {
        fail(new PageError("구매처 페이지가 HTML 문서가 아니에요.")); return;
      }
      const encoding = String(response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
      const decoders = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };
      if (encoding !== "identity" && !Object.hasOwn(decoders, encoding)) { fail(new PageError("페이지 압축 형식을 읽지 못했어요.")); return; }
      stream = encoding === "identity" ? response : decoders[encoding]();
      stream.on("error", fail);
      stream.on("data", (chunk) => {
        if (settled) return;
        const part = chunk.subarray(0, MAX_BYTES - size);
        chunks.push(part); size += part.length;
        if (size >= MAX_BYTES) finish(true);
      });
      stream.on("end", () => finish());
      if (stream !== response) {
        response.on("data", (chunk) => { wireSize += chunk.length; if (wireSize > MAX_BYTES) finish(true); });
        response.pipe(stream);
      }
    });
    request.on("error", fail);
    request.end();
  });
}

async function readPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new PageError("구매처 페이지 확인이 8초를 넘었어요.")), TIMEOUT_MS);
  try {
    for (let redirects = 0; ; redirects++) {
      const addresses = await addressesFor(url.hostname, controller.signal);
      const page = await requestPage(url, addresses, controller.signal);
      if (!Object.hasOwn(page, "location")) return { ...page, finalUrl: url.href };
      if (!page.location || redirects >= MAX_REDIRECTS) throw new PageError("페이지 이동이 최대 3회를 넘었거나 이동 주소가 없어요.");
      url = checkedUrl(page.location, url);
    }
  } finally { clearTimeout(timer); controller.abort(); }
}

function decodeEntities(value) {
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (original, entity) => {
    if (!entity.startsWith("#")) return entities[entity.toLowerCase()];
    const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : " ";
  });
}

function imageMetadata(page) {
  const head = page.bytes.subarray(0, 4096).toString("latin1");
  const charset = page.contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
    ?? head.match(/<meta\b[^<>]*charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8";
  let html;
  try { html = new TextDecoder(charset).decode(page.bytes); } catch { html = new TextDecoder().decode(page.bytes); }
  html = html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|template|noscript)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
  const images = [], twitter = [];
  let pageTitle = null;
  for (const match of html.matchAll(/<meta\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = {};
    for (const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"'=]+))/g)) {
      attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
    }
    const content = typeof attrs.content === "string" ? decodeEntities(attrs.content).trim() : "";
    if (!content) continue;
    if (attrs.property?.toLowerCase() === "og:image") images.push(content);
    if (attrs.name?.toLowerCase() === "twitter:image") twitter.push(content);
    if (!pageTitle && attrs.property?.toLowerCase() === "og:title") pageTitle = text(content.replace(/<[^>]*>/g, " ").replace(/\s+/gu, " "));
  }
  for (const value of [...images, ...twitter]) {
    try {
      const url = new URL(value, page.finalUrl);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return { imageUrl: url.href, pageTitle };
    } catch { /* 읽을 수 없는 이미지 주소는 건너뛴다. 이미지 파일을 요청하지 않는다. */ }
  }
  return null;
}

/**
 * 공식몰·판매 페이지 중 앞 2개를 순서대로 확인하고 이미지 메타 주소를 찾으면 멈춘다.
 * 이미지 파일·검색 링크는 요청하지 않는다. HTML은 저장하거나 로그·응답에 넣지 않는다.
 * @param {{purchases?: import("./product-format.js").Purchase[], productQuery?: Object|null}} [input]
 * @returns {Promise<{field: import("./product-format.js").ProductField,
 *   sourceResults: import("./lookup-format.js").SourceResult[]}>}
 */
export async function findProductImage({ purchases = [], productQuery } = {}) {
  const sourceResults = [];
  const isHome = (url) => !url.pathname || url.pathname === "/";
  const homeMessage = "첫 화면 이미지라 제품 사진으로 쓰지 않았어요";
  if (productQuery?.hasProduct === false) return { field: makeField({ key: "image", grade: "not_applicable" }), sourceResults };
  const targets = (Array.isArray(purchases) ? purchases : []).filter((item) => ["official", "sale_page"].includes(item?.kind)).slice(0, 2);
  for (const purchase of targets) {
    const started = performance.now();
    let result;
    // collectPurchases 밖에서 잘못된 출처를 넣어도 외부 요청이나 예외 전파 없이 건너뛴다.
    try { result = makeSourceResult({ source: purchase.source, status: "error", query: text(productQuery?.productName) }); } catch { continue; }
    let found = null, finalUrl = null, domain = normalizeDomain(purchase.url);
    try {
      const url = checkedUrl(purchase.url);
      result.url = url.href;
      const page = isHome(url) ? null : await readPage(url);
      finalUrl = page?.finalUrl ?? url.href;
      domain = normalizeDomain(finalUrl);
      result.url = finalUrl;
      const home = isHome(new URL(finalUrl));
      found = home ? null : imageMetadata(page);
      result.status = found ? "found" : "not_found";
      result.message = home ? homeMessage : found ? null : "페이지에서 제품 사진 주소를 찾지 못했어요.";
      if (page?.truncated && !home) result.message = [result.message, "페이지의 앞 1MB까지만 확인했어요."].filter(Boolean).join(" ");
    } catch (error) {
      result.message = error instanceof PageError ? error.message : "구매처 페이지에서 제품 사진을 읽지 못했어요.";
    }
    result.checkedAt = new Date().toISOString();
    sourceResults.push(result);
    console.log({ domain, status: result.status, elapsedMs: Math.round(performance.now() - started) });
    if (found) {
      const name = normalizeName(productQuery?.productName);
      const confirmed = purchase.kind === "official" && purchase.grade === "confirmed" &&
        Boolean(name && normalizeName(found.pageTitle).includes(name));
      return { field: makeField({ key: "image", value: found, grade: confirmed ? "confirmed" : "estimated",
        sources: [{ source: result.source, url: finalUrl, checkedAt: result.checkedAt }],
        note: null }), sourceResults };
    }
  }
  return { field: makeField({ key: "image", grade: "unavailable", note: "구매처 페이지에서 제품 사진을 찾지 못했어요" }), sourceResults };
}
