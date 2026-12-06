import { createHash } from "node:crypto";
import { normalizeName } from "./lookup-format.js";

const TIMEOUT_MS = 5_000;
const MAX_AGE_MS = 24 * 60 * 60 * 1_000;
let skippedLogged = false;
const text = (value) => typeof value === "string" && value.trim() ? value : null;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function configuration() {
  try {
    const base = text(process.env.SUPABASE_URL);
    const key = text(process.env.SUPABASE_SECRET_KEY);
    if (!base || !key) {
      if (!skippedLogged) { console.log("cache skipped"); skippedLogged = true; }
      return null;
    }
    const url = new URL(base);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    return { base: url.href.replace(/\/+$/, "") + "/", key };
  } catch { return null; }
}

function headers(config) {
  return { apikey: config.key, "Content-Type": "application/json" };
}

function hasImageData(value, seen = new WeakSet()) {
  if (typeof value === "string") return /^\s*data:/i.test(value);
  if (value === null || typeof value !== "object" || seen.has(value)) return false;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return true;
  seen.add(value);
  return Object.entries(value).some(([key, item]) => key.toLowerCase() === "imagebase64" || hasImageData(item, seen));
}

/** 설정이 없으면 null. 제품명·브랜드·광고주 키·도메인 순서로 SHA-256을 만든다. */
export function makeCacheKey(productQuery, selectedAdvertiser) {
  try {
    if (!configuration()) return null;
    const parts = [normalizeName(productQuery?.productName), normalizeName(productQuery?.brand),
      text(selectedAdvertiser?.key) ?? "", text(productQuery?.advertiserDomain) ?? ""];
    return createHash("sha256").update(parts.join("|")).digest("hex");
  } catch { return null; }
}

/** 생성 후 24시간 미만인 카드만 돌려준다. 실패·만료·잘못된 데이터는 null. */
export async function getCachedCard(key) {
  try {
    const config = configuration();
    if (!config || !text(key)) return null;
    const url = new URL("rest/v1/product_cache", config.base);
    url.searchParams.set("key", `eq.${key}`);
    url.searchParams.set("select", "card,created_at");
    const response = await fetch(url, { headers: headers(config), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    if (!response.ok) return null;
    const rows = await response.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    const created = typeof row?.created_at === "string" ? Date.parse(row.created_at) : NaN;
    const age = Date.now() - created;
    if (!Number.isFinite(age) || age < 0 || age >= MAX_AGE_MS || !isObject(row?.card) || hasImageData(row.card)) return null;
    return row.card;
  } catch { return null; }
}

/** 원본·직렬화 결과 모두 검사한다. upsert할 때 생성 시각도 갱신한다. */
export async function saveCard(key, card) {
  try {
    const config = configuration();
    if (!config || !text(key) || !isObject(card) || hasImageData(card)) return false;
    const stored = JSON.parse(JSON.stringify(card));
    if (!isObject(stored) || hasImageData(stored)) return false;
    const response = await fetch(new URL("rest/v1/product_cache", config.base), {
      method: "POST", headers: { ...headers(config), Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ key, card: stored, created_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
    });
    return response.ok;
  } catch { return false; }
}

/** advertiser_matches의 실제 컬럼에 사용자 선택 정보만 저장한다. */
export async function saveAdvertiserMatch(input = {}) {
  try {
    const { brand, selectedAdvertiser } = input ?? {};
    const config = configuration();
    const brandNorm = normalizeName(brand);
    if (!config || !brandNorm || !isObject(selectedAdvertiser) || selectedAdvertiser.selectedBy !== "user") return false;
    const row = { brand_norm: brandNorm, advertiser_name: text(selectedAdvertiser.name),
      advertiser_domain: text(selectedAdvertiser.domain), grade: text(selectedAdvertiser.grade), selected_by: "user" };
    if (hasImageData(row)) return false;
    const response = await fetch(new URL("rest/v1/advertiser_matches", config.base), {
      method: "POST", headers: headers(config), body: JSON.stringify(row),
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
    });
    return response.ok;
  } catch { return false; }
}

/** 시험 스크립트의 해당 키 한 줄만 삭제한다. 인증키는 lib 밖으로 내보내지 않는다. */
export async function deleteCachedCard(key) {
  try {
    const config = configuration();
    if (!config || !text(key)) return false;
    const url = new URL("rest/v1/product_cache", config.base);
    url.searchParams.set("key", `eq.${key}`);
    const response = await fetch(url, { method: "DELETE", headers: headers(config),
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    return response.ok;
  } catch { return false; }
}
