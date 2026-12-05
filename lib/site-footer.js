import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { makeRecord, makeSourceResult, normalizeDomain } from "./lookup-format.js";

const SOURCE = "site_footer";
const MARKETPLACE_DOMAINS = [
  "coupang.com", "oliveyoung.co.kr", "smartstore.naver.com", "brand.naver.com",
  "musinsa.com", "11st.co.kr", "gmarket.co.kr", "auction.co.kr", "kurly.com",
  "zigzag.kr", "ably.co.kr",
];
const MARKETPLACE_MESSAGE = "입점형 쇼핑몰이라 판매자 정보는 상품 페이지의 판매자 정보에서 확인해 주세요";
const AUTOMATION_BLOCKED_MESSAGE = "쇼핑몰이 자동 확인을 막아 판매자 정보를 읽지 못했어요";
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

class FooterError extends Error {
  constructor(message, blocked = false) {
    super(message);
    this.blocked = blocked;
  }
}

class MarketplaceError extends FooterError {
  constructor() {
    super(MARKETPLACE_MESSAGE, true);
  }
}

class AutomationBlockedError extends FooterError {
  constructor() {
    super(AUTOMATION_BLOCKED_MESSAGE, true);
  }
}

function publicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !PRIVATE_V4.check(address, "ipv4");
  // IPv4 매핑·전환 주소, loopback, link-local, ULA와 예약 주소도 허용하지 않는다.
  return family === 6 && GLOBAL_V6.check(address, "ipv6") && !SPECIAL_V6.check(address, "ipv6");
}

function checkHost(host) {
  host = host.replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, "")) || !normalizeDomain(host) ||
      /(?:^|\.)(?:localhost|localdomain|local|internal|lan|home|test|invalid|example|onion)$|\.home\.arpa$/i.test(host)) {
    throw new FooterError("IP·localhost·내부망 주소에는 요청하지 않아요.", true);
  }
}

function checkedUrl(raw, base) {
  if (typeof raw !== "string" || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) {
    throw new FooterError("안전한 웹 주소가 아니에요.", true);
  }
  // URL 파서가 :443 같은 기본 포트를 지우기 전에 명시된 포트와 사용자 정보를 거절한다.
  const authority = raw.match(/^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i)?.[1];
  if (authority && /[:@]/.test(authority)) throw new FooterError("포트나 로그인 정보가 붙은 주소에는 요청하지 않아요.", true);
  let url;
  try { url = new URL(raw, base); } catch { throw new FooterError("웹 주소 형식이 올바르지 않아요.", true); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) {
    throw new FooterError("포트·로그인 정보가 없는 HTTP(S) 주소만 열 수 있어요.", true);
  }
  checkHost(url.hostname);
  const host = url.hostname.replace(/\.$/, "");
  if (MARKETPLACE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    throw new MarketplaceError();
  }
  url.hash = "";
  return url;
}

function inputDomain(value) {
  if (typeof value !== "string" || !value || /[\s:/?#@%\\\[\]]/u.test(value)) {
    throw new FooterError("포트나 경로가 없는 도메인만 입력해 주세요.", true);
  }
  return checkedUrl(`https://${value}/`).hostname;
}

function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

async function addressesFor(host, signal) {
  const addresses = await abortable(dns.lookup(host, { all: true, verbatim: true }), signal);
  if (!addresses.length || addresses.some(({ address, family }) => !publicAddress(address) || isIP(address) !== family)) {
    throw new FooterError("도메인이 내부망 또는 허용되지 않는 IP로 연결돼 요청하지 않았어요.", true);
  }
  return addresses;
}

function requestPage(url, addresses, signal) {
  return new Promise((resolve, reject) => {
    let response;
    let stream;
    let settled = false;
    const chunks = [];
    let size = 0;
    let wireSize = 0;
    const stop = () => { stream?.destroy(); response?.destroy(); request.destroy(); };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
      stop();
    };
    const finish = (truncated = false) => {
      if (settled) return;
      settled = true;
      resolve({ bytes: Buffer.concat(chunks, size), contentType: String(response.headers["content-type"] ?? ""), truncated });
      stop();
    };
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET",
      agent: false,
      signal,
      headers: {
        "User-Agent": "AdCheck/0.1 (student project)",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Encoding": "identity",
      },
      // DNS 검사와 실제 연결 사이에 재조회하지 않는다. 연결 풀·쿠키 저장소도 사용하지 않는다.
      lookup: (_host, options, callback) => options?.all
        ? callback(null, addresses)
        : callback(null, addresses[0].address, addresses[0].family),
    }, (incoming) => {
      response = incoming;
      response.on("error", fail);
      response.on("aborted", () => fail(new FooterError("첫 화면을 읽는 중 연결이 끊겼어요.")));
      if (REDIRECTS.has(response.statusCode)) {
        settled = true;
        resolve({ location: response.headers.location ?? null });
        stop();
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        fail([403, 429].includes(response.statusCode)
          ? new AutomationBlockedError()
          : new FooterError(`첫 화면을 열지 못했어요. HTTP 상태 ${response.statusCode}예요.`));
        return;
      }
      const contentType = String(response.headers["content-type"] ?? "");
      if (contentType && !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(contentType)) {
        fail(new FooterError("첫 화면이 HTML 문서가 아니에요."));
        return;
      }
      const encoding = String(response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
      const decoders = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };
      if (encoding !== "identity" && !Object.hasOwn(decoders, encoding)) {
        fail(new FooterError("첫 화면의 압축 형식을 읽지 못했어요."));
        return;
      }
      stream = encoding === "identity" ? response : decoders[encoding]();
      stream.on("error", fail);
      stream.on("data", (chunk) => {
        if (settled) return;
        const part = chunk.subarray(0, MAX_BYTES - size);
        chunks.push(part);
        size += part.length;
        if (size >= MAX_BYTES) finish(true);
      });
      stream.on("end", () => finish());
      if (stream !== response) {
        // 압축을 무시한 서버도 원본 수신량과 압축 해제된 HTML 각각 1MB까지만 처리한다.
        response.on("data", (chunk) => {
          wireSize += chunk.length;
          if (wireSize > MAX_BYTES) finish(true);
        });
        response.pipe(stream);
      }
    });
    request.on("error", fail);
    request.end();
  });
}

async function homepage(domain) {
  let redirects = 0;
  for (const protocol of ["https:", "http:"]) {
    const controller = new AbortController();
    // 각 HTTPS/HTTP 시도는 DNS·리다이렉트·본문 읽기를 합쳐 최대 8초다.
    const timer = setTimeout(() => controller.abort(new FooterError("첫 화면 조회가 8초를 넘었어요.")), TIMEOUT_MS);
    try {
      let url = checkedUrl(`${protocol}//${domain}/`);
      while (true) {
        const addresses = await addressesFor(url.hostname, controller.signal);
        const page = await requestPage(url, addresses, controller.signal);
        if (!Object.hasOwn(page, "location")) return { ...page, finalUrl: url.href };
        if (!page.location || redirects >= MAX_REDIRECTS) {
          throw new FooterError("리다이렉트 주소가 없거나 최대 3회를 넘었어요.", true);
        }
        redirects++;
        url = checkedUrl(page.location, url);
      }
    } catch (error) {
      if (error?.blocked || protocol === "http:") {
        if (error instanceof FooterError) throw error;
        if (controller.signal.aborted) throw controller.signal.reason;
        throw new FooterError("첫 화면에 연결하지 못했어요.");
      }
      // HTTPS 연결·응답 실패에만 HTTP 첫 화면을 한 번 더 시도한다. 안전 규칙은 완화하지 않는다.
    } finally {
      clearTimeout(timer);
    }
  }
}

function htmlText(bytes, contentType) {
  const head = bytes.subarray(0, 4096).toString("latin1");
  const charset = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
    ?? head.match(/<meta\b[^<>]*charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8";
  let html;
  try { html = new TextDecoder(charset).decode(bytes); } catch { html = new TextDecoder().decode(bytes); }
  const entities = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", colon: ":", hyphen: "-", ndash: "-", mdash: "-", middot: "·", ensp: " ", emsp: " " };
  return html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|template|noscript)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?(?:br|p|div|li|ul|ol|dl|dt|dd|tr|td|th|section|footer|header|h[1-6])\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]*(?:>|$)/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, entity) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? original;
      const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : " ";
    })
    .replace(/[\t\f\v\r\u00a0 ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n+/g, "\n");
}

const NEXT_LABEL = /(?:상호명|상호|회사명|대표이사|대표자명|대표자|대표|사업자\s*(?:등록\s*)?번호|통신\s*판매업?\s*(?:신고\s*)?(?:번호)?|개인정보\s*(?:보호|관리|처리)(?:책임자|담당자|관리자)?|주소|소재지|전화(?:번호)?|팩스|이메일|전자우편|고객센터|고객상담|고객지원|이용약관|사업자\s*정보\s*확인|Copyright|All rights)(?=[\s:：=(\[]|$)/iu;

function shortValue(text, label, maxLength) {
  const pattern = new RegExp(`(?:^|[\\s|·ㆍ,;()[\\]])(?:${label})(?=[\\s:：=(\\[])[\\s:：=|]*([^\\n|;<>]{1,160})`, "gmu");
  for (const match of text.matchAll(pattern)) {
    let value = match[1];
    const next = value.search(NEXT_LABEL);
    if (next >= 0) value = value.slice(0, next);
    value = value.replace(/^[\s:：=|\[\]]+|[\s:：=|·ㆍ,;\[\]]+$/gu, "").trim();
    if (value && value.length <= maxLength && /[\p{L}]/u.test(value) && !/https?:\/\/|@/.test(value)) return value;
  }
  return null;
}

function businessInfo(bytes, contentType) {
  const text = htmlText(bytes, contentType);
  const brno = text.match(/사업자\s*(?:등록\s*)?번호[\s:：()[\]\-]{0,24}(\d{3}\s*-?\s*\d{2}\s*-?\s*\d{5})(?!\d)/u)?.[1];
  const mailOrderNo = text.match(/(?:제\s*)?(?:19|20)\d{2}\s*[-－–]\s*[가-힣]{2,20}\s*[-－–]\s*\d{1,10}(?:\s*호)?(?!\d)/u)?.[0];
  return {
    name: shortValue(text, "상호명|회사명|상호", 60),
    brno: brno ? brno.replace(/\D/g, "") : null,
    mailOrderNo: mailOrderNo ? mailOrderNo.replace(/\s+/g, "") : null,
    ceo: shortValue(text, "대표이사|대표자명|대표자|대표", 30),
  };
}

/**
 * 확인한 단서의 도메인 앞 2개만 순서대로 조회한다. AI·인증·쿠키·추가 페이지 요청은 사용하지 않는다.
 * 최초 요청은 HTTPS 루트이며 실패하면 HTTP 루트를 한 번 시도한다. 리다이렉트는 도메인당 총 3회다.
 * URL과 모든 DNS 주소를 검사하고 검증한 IP로 연결한다. HTML은 메모리에서만 최대 1MB 처리한다.
 * @param {{domains?: Array<{value: string, from: "clue"|"ai"}>}} queries
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 */
export async function readSiteFooter(queries) {
  const targets = Array.isArray(queries?.domains) ? queries.domains.filter((item) => item?.from === "clue").slice(0, 2) : [];
  if (!targets.length) return makeSourceResult({ source: SOURCE, status: "skipped", message: "직접 확인한 도메인이 없어 첫 화면 조회를 건너뛰었어요." });
  const records = [];
  const messages = [];
  const domains = [];
  let skipped = 0;
  for (const target of targets) {
    let domain;
    try {
      domain = inputDomain(target.value);
      if (domains.includes(domain)) continue;
      domains.push(domain);
      const page = await homepage(domain);
      const { name, brno, mailOrderNo, ceo } = businessInfo(page.bytes, page.contentType);
      records.push(makeRecord({
        name, domain, sourceUrl: page.finalUrl,
        detail: { brno, mailOrderNo, ceo, finalUrl: page.finalUrl },
      }));
      if (page.truncated) messages.push(`${domain}: 첫 1MB까지만 확인했어요.`);
    } catch (error) {
      // 외부 오류 객체·HTML 원문을 출력하거나 반환하지 않는다.
      if (error instanceof MarketplaceError) skipped++;
      if (error instanceof MarketplaceError || error instanceof AutomationBlockedError) {
        if (!messages.includes(error.message)) messages.push(error.message);
      } else {
        messages.push(`${domain ?? "입력 도메인"}: ${error instanceof FooterError ? error.message : "첫 화면 정보를 읽지 못했어요."}`);
      }
    }
  }
  const status = records.some((record) => record.detail.brno) ? "found" : records.length ? "not_found"
    : skipped === targets.length ? "skipped" : "error";
  if (status === "not_found") messages.push("첫 화면에서 사업자등록번호를 찾지 못했어요.");
  return makeSourceResult({ source: SOURCE, status, query: domains.join(" | ") || null,
    url: records[0]?.sourceUrl ?? null, records, message: messages.join(" ") || null });
}
