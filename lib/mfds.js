import { makeRecord, makeSourceResult, normalizeName } from "./lookup-format.js";

// docs/mfds-api-spec.md의 C003 요청·응답 예시만 사용한다.
const API_BASE = "http://openapi.foodsafetykorea.go.kr/api/";
const SOURCE_URL = "https://www.foodsafetykorea.go.kr/api/newDatasetDetail.do";
const TIMEOUT_MS = 8_000;
const MAX_ROWS = 20;
const MAX_RECORDS = 3;
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** 오류 응답만 기록한다. 키·요청 주소를 가린 다음 앞 120자를 자른다. */
function logErrorResponse(source, httpStatus, responseBody) {
  const secrets = [process.env.FOODSAFETY_KEY_HFF, process.env.FOODSAFETY_KEY_FOOD, process.env.FOODSAFETY_KEY_BLOCK]
    .map(text).filter(Boolean).flatMap((key) => [key, encodeURIComponent(key),
      encodeURIComponent(encodeURIComponent(key)), JSON.stringify(key).slice(1, -1)])
    .sort((a, b) => b.length - a.length);
  let body = responseBody.replace(/\\\//g, "/");
  for (const secret of secrets) body = body.split(secret).join("***");
  body = body.replace(/https?:\/\/[^\s"'<>\\]+/gi, "***")
    .replace(/https?%3A%2F%2F[^\s"'<>\\]+/gi, "***");
  // product API가 일반 조회 로그를 가려도 오류 진단은 서버에 남긴다.
  console.warn({ source, httpStatus, bodyPreview: Array.from(body).slice(0, 120).join("") });
}

/** 건강기능식품·일반식품 결과에서 함께 쓸 이름 일치 → 회사 일치 → 글자 수 차이 정렬. */
function sortProductRecords(records, productName) {
  const name = normalizeName(productName);
  const length = Array.from(text(productName) ?? "").length;
  const difference = (record) => Math.abs(Array.from(text(record?.name) ?? "").length - length);
  return [...records].sort((a, b) =>
    Number(normalizeName(b.name) === name) - Number(normalizeName(a.name) === name) ||
    Number(b.detail?.companyMatch === true) - Number(a.detail?.companyMatch === true) ||
    difference(a) - difference(b));
}

/** 자료가 없을 때만 뒤 단어를 줄여 최대 두 번 더 조회한다. 원래 query는 보존한다. */
async function lookupWithShorterNames(input, lookup) {
  let result = await lookup(input, 1);
  const originalQuery = result.query;
  const words = (text(input?.productName) ?? "").split(/\s+/u);
  for (let attempt = 2; result.status === "not_found" && words.length > 1 && attempt <= 3; attempt++) {
    words.pop();
    const query = words.join(" ");
    if (Array.from(query.replace(/\s/gu, "")).length <= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
    result = await lookup({ ...input, productName: query }, attempt);
    result.query = originalQuery;
  }
  return result;
}

/**
 * C003의 앞 20건 중 이름이 서로 포함되는 결과를 정렬한 뒤 상위 3건을 반환한다.
 * companyHint는 응답 업소명의 일치 표시만 하며 별도 검색 조건으로 보내지 않는다.
 * 요청 URL·인증키·응답 원문은 남기지 않는다. 로그는 시도 횟수·상태·건수·시간만 포함한다.
 * @param {{productName?: string|null, companyHint?: string|null}|null} [input]
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 */
export async function lookupHealthFood(input = {}) {
  return lookupWithShorterNames(input, lookupHealthFoodOnce);
}

async function lookupHealthFoodOnce(input, attempt) {
  const started = performance.now();
  let attempted = false;
  const productName = text(input?.productName);
  const key = text(process.env.FOODSAFETY_KEY_HFF);
  const secrets = key ? [key, encodeURIComponent(key)] : [];
  const safeText = (value) => {
    const result = text(value);
    return result && !secrets.some((secret) => result.includes(secret)) &&
      !/https?:\/\/openapi\.foodsafetykorea\.go\.kr\/api\//i.test(result) ? result : null;
  };
  const finish = (status, message = null, records = []) => {
    const result = makeSourceResult({ source: "mfds_hff", status, query: safeText(productName),
      url: SOURCE_URL, records, message });
    console.log({ attempts: attempted ? attempt : 0, status, count: records.length, elapsedMs: Math.round(performance.now() - started) });
    return result;
  };
  if (!key) return finish("skipped", "식품안전나라 키가 없어요");
  const name = normalizeName(productName);
  if (!productName || !name) return finish("skipped", "제품명이 없어 식약처 조회를 건너뛰었어요");

  try {
    const requestUrl = `${API_BASE}${encodeURIComponent(key)}/C003/json/1/${MAX_ROWS}/PRDLST_NM=${encodeURIComponent(productName)}`;
    attempted = true;
    const response = await fetch(requestUrl, { method: "GET", headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    const responseBody = await response.text();
    if (!response.ok) {
      return finish("error", response.status === 429 ? "식품안전나라 조회 요청이 많아요. 잠시 후 다시 시도해 주세요."
        : [401, 403].includes(response.status) ? "식품안전나라 인증키와 API 이용 권한을 확인해 주세요."
          : "식약처 정보를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
    const body = JSON.parse(responseBody);
    const data = body?.C003;
    const code = data?.RESULT?.CODE;
    if (code === "INFO-200") return finish("not_found", "목록에서 찾지 못했어요");
    if (code === "INFO-100") return finish("error", "식품안전나라 인증키가 유효하지 않아요. 키와 API 이용 권한을 확인해 주세요.");
    if (code !== "INFO-000") return finish("error", "식약처 응답의 처리 코드를 확인할 수 없어요.");
    if (!Array.isArray(data.row) || data.row.some((item) => !isObject(item))) {
      return finish("error", "식약처 응답의 제품 목록 구조가 명세와 달라 읽지 못했어요.");
    }

    const companyHint = normalizeName(input?.companyHint);
    const records = [];
    for (const item of data.row.slice(0, MAX_ROWS)) {
      const product = safeText(item.PRDLST_NM);
      const normalized = normalizeName(product);
      if (!normalized || !(normalized.includes(name) || name.includes(normalized))) continue;
      const company = safeText(item.BSSH_NM);
      const normalizedCompany = normalizeName(company);
      const detail = { company, ingredients: safeText(item.RAWMTRL_NM), queryUsed: safeText(productName),
        functionality: safeText(item.PRIMARY_FNCLTY), reportNo: safeText(item.PRDLST_REPORT_NO) };
      if (companyHint && normalizedCompany &&
          (companyHint.includes(normalizedCompany) || normalizedCompany.includes(companyHint))) detail.companyMatch = true;
      records.push(makeRecord({ name: product, domain: null, sourceUrl: SOURCE_URL, detail }));
    }
    const selected = sortProductRecords(records, productName).slice(0, MAX_RECORDS);
    return finish(selected.length ? "found" : "not_found", selected.length ? null : "목록에서 찾지 못했어요", selected);
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "식약처 조회가 8초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : error instanceof SyntaxError ? "식약처 응답이 JSON 형식이 아니어서 읽지 못했어요."
        : "식약처 API에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

/**
 * docs/mfds-api-spec.md의 C002 요청·응답 예시로 식품 원재료를 조회한다.
 * 기존 건강기능식품 함수는 유지하고 동일한 내부 정렬 함수를 사용한다.
 * 요청 URL·인증키·응답 원문은 남기지 않는다. 로그는 시도 횟수·상태·건수·시간만 포함한다.
 * @param {{productName?: string|null, companyHint?: string|null}|null} [input]
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 */
export async function lookupFood(input = {}) {
  return lookupWithShorterNames(input, lookupFoodOnce);
}

async function lookupFoodOnce(input, attempt) {
  const started = performance.now();
  let attempted = false;
  const productName = text(input?.productName);
  const key = text(process.env.FOODSAFETY_KEY_FOOD);
  const secrets = key ? [key, encodeURIComponent(key)] : [];
  const safeText = (value) => {
    const result = text(value);
    return result && !secrets.some((secret) => result.includes(secret)) &&
      !/https?:\/\/openapi\.foodsafetykorea\.go\.kr\/api\//i.test(result) ? result : null;
  };
  const finish = (status, message = null, records = []) => {
    const result = makeSourceResult({ source: "mfds_food", status, query: safeText(productName),
      url: SOURCE_URL, records, message });
    console.log({ attempts: attempted ? attempt : 0, status, count: records.length, elapsedMs: Math.round(performance.now() - started) });
    return result;
  };
  if (!key) return finish("skipped", "식품안전나라 키가 없어요");
  const name = normalizeName(productName);
  if (!productName || !name) return finish("skipped", "제품명이 없어 식약처 조회를 건너뛰었어요");

  try {
    const requestUrl = `${API_BASE}${encodeURIComponent(key)}/C002/json/1/${MAX_ROWS}/PRDLST_NM=${encodeURIComponent(productName)}`;
    attempted = true;
    const response = await fetch(requestUrl, { method: "GET", headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    const responseBody = await response.text();
    if (!response.ok) {
      return finish("error", response.status === 429 ? "식품안전나라 조회 요청이 많아요. 잠시 후 다시 시도해 주세요."
        : [401, 403].includes(response.status) ? "식품안전나라 인증키와 API 이용 권한을 확인해 주세요."
          : "식약처 정보를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
    const body = JSON.parse(responseBody);
    const data = body?.C002;
    const code = data?.RESULT?.CODE;
    if (code === "INFO-200") return finish("not_found", "목록에서 찾지 못했어요");
    if (code === "INFO-100") return finish("error", "식품안전나라 인증키가 유효하지 않아요. 키와 API 이용 권한을 확인해 주세요.");
    if (code !== "INFO-000") return finish("error", "식약처 응답의 처리 코드를 확인할 수 없어요.");
    if (!Array.isArray(data.row) || data.row.some((item) => !isObject(item))) {
      return finish("error", "식약처 응답의 제품 목록 구조가 명세와 달라 읽지 못했어요.");
    }

    const companyHint = normalizeName(input?.companyHint);
    const records = [];
    for (const item of data.row.slice(0, MAX_ROWS)) {
      const product = safeText(item.PRDLST_NM);
      const normalized = normalizeName(product);
      if (!normalized || !(normalized.includes(name) || name.includes(normalized))) continue;
      const company = safeText(item.BSSH_NM);
      const normalizedCompany = normalizeName(company);
      const detail = { company, ingredients: safeText(item.RAWMTRL_NM), queryUsed: safeText(productName),
        foodType: safeText(item.PRDLST_DCNM), reportNo: safeText(item.PRDLST_REPORT_NO) };
      if (companyHint && normalizedCompany &&
          (companyHint.includes(normalizedCompany) || normalizedCompany.includes(companyHint))) detail.companyMatch = true;
      records.push(makeRecord({ name: product, domain: null, sourceUrl: SOURCE_URL, detail }));
    }
    const selected = sortProductRecords(records, productName).slice(0, MAX_RECORDS);
    return finish(selected.length ? "found" : "not_found", selected.length ? null : "목록에서 찾지 못했어요", selected);
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "식약처 조회가 8초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : error instanceof SyntaxError ? "식약처 응답이 JSON 형식이 아니어서 읽지 못했어요."
        : "식약처 API에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}

export const BLOCK_FOUND_TEXT = "식약처 해외직구 위해식품 차단 목록에 이름이 같은 제품이 있어요";
export const BLOCK_NOT_FOUND_TEXT = "식약처 해외직구 위해식품 차단 목록에서 찾지 못했어요";

/**
 * docs/mfds-api-spec.md의 I2715 제품명 검색·응답 예시로 차단 목록을 조회한다.
 * 앞 20건 중 정규화한 이름이 서로 포함되는 기록만 반환한다.
 * 브랜드 힌트는 명세에 있는 제조사명과 비교하며, 목록 일치 이상의 판단은 하지 않는다.
 * @param {{productName?: string|null, brand?: string|null}|null} [input]
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 */
export async function lookupOverseasBlock(input = {}) {
  const started = performance.now();
  let httpStatus = null, responseBody = "";
  const productName = text(input?.productName);
  const key = text(process.env.FOODSAFETY_KEY_BLOCK);
  const secrets = key ? [key, encodeURIComponent(key)] : [];
  const safeText = (value) => {
    const result = text(value);
    return result && !secrets.some((secret) => result.includes(secret)) &&
      !/https?:\/\/openapi\.foodsafetykorea\.go\.kr\/api\//i.test(result) ? result : null;
  };
  const finish = (status, message = null, records = []) => {
    const result = makeSourceResult({ source: "mfds_overseas_block", status, query: safeText(productName),
      url: SOURCE_URL, records, message });
    if (status === "error") logErrorResponse("mfds_overseas_block", httpStatus, responseBody);
    console.log({ status, count: records.length, elapsedMs: Math.round(performance.now() - started) });
    return result;
  };
  if (!key) return finish("skipped", "식품안전나라 키가 없어요");
  const name = normalizeName(productName);
  if (!productName || !name) return finish("skipped", "제품명이 없어 해외직구 차단정보 조회를 건너뛰었어요");

  try {
    const requestUrl = `${API_BASE}${encodeURIComponent(key)}/I2715/json/1/${MAX_ROWS}/PRDT_NM=${encodeURIComponent(productName)}`;
    const response = await fetch(requestUrl, { method: "GET", headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    httpStatus = response.status;
    responseBody = await response.text();
    if (!response.ok) {
      return finish("error", response.status === 429 ? "식품안전나라 조회 요청이 많아요. 잠시 후 다시 시도해 주세요."
        : [401, 403].includes(response.status) ? "식품안전나라 인증키와 API 이용 권한을 확인해 주세요."
          : "해외직구 차단정보를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
    const body = JSON.parse(responseBody);
    const data = body?.I2715;
    const code = data?.RESULT?.CODE;
    if (code === "INFO-200") return finish("not_found", BLOCK_NOT_FOUND_TEXT);
    if (code === "INFO-100") return finish("error", "식품안전나라 인증키가 유효하지 않아요. 키와 API 이용 권한을 확인해 주세요.");
    if (code !== "INFO-000") return finish("error", "차단정보 응답의 처리 코드를 확인할 수 없어요.");
    if (!Array.isArray(data.row) || data.row.some((item) => !isObject(item))) {
      return finish("error", "차단정보 응답의 제품 목록 구조가 명세와 달라 읽지 못했어요.");
    }

    const brand = normalizeName(input?.brand);
    const records = [];
    for (const item of data.row.slice(0, MAX_ROWS)) {
      const product = safeText(item.PRDT_NM);
      const normalized = normalizeName(product);
      if (!normalized || !(normalized.includes(name) || name.includes(normalized))) continue;
      const maker = safeText(item.MUFC_NM);
      const normalizedMaker = normalizeName(maker);
      const detail = { maker, reason: safeText(item.INGR_NM_LST), blockedAt: safeText(item.STT_YMD) };
      if (brand && normalizedMaker &&
          (brand.includes(normalizedMaker) || normalizedMaker.includes(brand))) detail.brandMatch = true;
      records.push(makeRecord({ name: product, domain: null, sourceUrl: SOURCE_URL, detail }));
    }
    return finish(records.length ? "found" : "not_found", records.length ? BLOCK_FOUND_TEXT : BLOCK_NOT_FOUND_TEXT, records);
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "해외직구 차단정보 조회가 8초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : error instanceof SyntaxError ? "차단정보 응답이 JSON 형식이 아니어서 읽지 못했어요."
        : "해외직구 차단정보 API에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
}
