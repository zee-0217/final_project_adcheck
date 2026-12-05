import { makeRecord, makeSourceResult, normalizeDomain, normalizeName } from "./lookup-format.js";

// 요청변수와 응답 필드는 docs/ftc-api-spec.md의 표·실제 응답 예시만 사용한다.
const ENDPOINT = "https://apis.data.go.kr/1130000/MllBsDtl_4Service/getMllBsInfoDetail_4";
const SOURCE_URL = "https://www.data.go.kr/data/15126315/openapi.do";
const SOURCE = "ftc_mail_order";
const TIMEOUT_MS = 8_000;
const SHOP_PLATFORM_DOMAINS = [
  "cafe24.com", "imweb.me", "sixshop.com", "godo.co.kr", "makeshop.co.kr", "smartstore.naver.com",
];

// 공공데이터포털 공식 오류 안내: https://www.data.go.kr/tcs/dss/selectErrCodePopupView.do
// 숫자 코드는 JSON의 resultCode, 영문 코드는 resultMsg 또는 JSON이 아닌 오류 응답에서 확인한다.
const ERRORS = [
  ["01", "APPLICATION_ERROR", "공정위 API 서버에 문제가 생겼어요. 잠시 후 다시 시도해 주세요."],
  ["02", "DB_ERROR", "공정위 데이터베이스를 조회하지 못했어요. 잠시 후 다시 시도해 주세요."],
  ["03", "NODATA_ERROR", "조회할 사업자 정보가 없다는 오류를 받았어요."],
  ["04", "HTTP_ERROR", "공정위 API 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요."],
  ["05", "SERVICETIMEOUT_ERROR", "공정위 API 서버의 응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요."],
  ["10", "INVALID_REQUEST_PARAMETER_ERROR", "공정위 조회 요청의 사업자등록번호와 요청변수를 확인해 주세요."],
  ["11", "NO_MANDATORY_REQUEST_PARAMETERS_ERROR", "공정위 조회에 필요한 요청변수가 빠졌어요."],
  ["12", "NO_OPENAPI_SERVICE_ERROR", "공정위 API 주소 또는 서비스 제공 상태를 확인해 주세요."],
  ["20", "SERVICE_ACCESS_DENIED_ERROR", "공공데이터포털에서 해당 API의 활용신청과 승인 상태를 확인해 주세요."],
  ["21", "TEMPORARILY_DISABLE_THE_SERVICEKEY_ERROR", "인증키를 일시적으로 사용할 수 없어요. 공공데이터포털에서 상태를 확인해 주세요."],
  ["22", "LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR", "공공데이터포털의 일일 조회 허용량을 초과했어요. 한도 초기화 후 다시 시도해 주세요."],
  ["23", "LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR", "짧은 시간에 조회 요청이 많았어요. 잠시 후 다시 시도해 주세요."],
  ["29", "BLACKLIST_IP_ACCESS_ERROR", "조회 서버의 IP가 차단됐어요. 공공데이터포털에서 접근 상태를 확인해 주세요."],
  ["30", "SERVICE_KEY_IS_NOT_REGISTERED_ERROR", "공공데이터포털에 등록되지 않은 인증키예요. 인증키와 해당 API의 활용신청 상태를 확인해 주세요."],
  ["31", "DEADLINE_HAS_EXPIRED_ERROR", "공공데이터포털 인증키의 사용 기한이 만료됐어요. 이용 기간을 확인해 주세요."],
  ["32", "UNREGISTERED_IP_ERROR", "조회 서버의 IP가 등록되지 않았어요. 공공데이터포털에서 허용 IP를 확인해 주세요."],
  ["33", "UNSIGNED_CALL_ERROR", "공공데이터포털 요청의 인증 정보를 확인해 주세요."],
];

function text(value) {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string" || !value.trim() || /^N\/A$/i.test(value.trim())) return null;
  return value.trim();
}

function businessNumber(value) {
  const number = text(value);
  return number && /^(?:\d{10}|\d{3}-\d{2}-\d{5})$/.test(number) ? number.replaceAll("-", "") : null;
}

function resultCode(value) {
  const code = text(value);
  return code && /^\d{1,2}$/.test(code) ? code.padStart(2, "0") : code;
}

function knownError(code, message) {
  return ERRORS.find(([number, word]) => code === number || (typeof message === "string" && message.includes(word)));
}

function errorMessage(code, message, httpStatus, safeText) {
  const known = knownError(code, message);
  if (known) return `공공데이터포털 오류 ${known[0]}: ${known[2]}`;
  if (httpStatus === 429) return "공공데이터포털 조회 허용량을 초과했어요. 잠시 후 다시 시도해 주세요.";
  if ([401, 403].includes(httpStatus)) return "공공데이터포털 인증키와 해당 API의 활용신청·접근 권한을 확인해 주세요.";
  const visibleCode = safeText(code);
  let prefix;
  if (visibleCode && visibleCode !== "00" && /^[A-Z0-9_]{1,60}$/.test(visibleCode)) {
    prefix = `공공데이터포털 오류 ${visibleCode}: `;
  } else if (httpStatus >= 400) {
    prefix = `공공데이터포털 HTTP 오류 ${httpStatus}: `;
  } else {
    return "공정위 응답의 처리 코드를 확인할 수 없어요. 응답 형식이 명세와 같은지 확인해 주세요.";
  }
  return `${prefix}공정위 사업자 정보를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.`;
}

/**
 * 사업자등록번호로만 등록상세를 조회한다. name은 사용하지 않는다.
 * 상호 검색 요청 변수는 명세에 없으며, 사용자 지시에 따라 상호 검색을 지원하지 않는다.
 * 인증키는 환경변수에서만 읽고 요청 URL·원본 오류·응답 원문을 출력하거나 반환하지 않는다.
 * @param {{brno?: string|null, name?: string|null}} [input]
 * @returns {Promise<import("./lookup-format.js").SourceResult>}
 */
export async function lookupSeller(input = {}) {
  const suppliedBrno = text(input?.brno);
  const finish = (status, message = null, records = [], query = null) => makeSourceResult({
    source: SOURCE, status, query, url: SOURCE_URL, records, message,
  });
  if (!suppliedBrno) return finish("skipped", "사업자등록번호가 없어 공정위 조회를 건너뛰었어요");
  const brno = businessNumber(suppliedBrno);
  if (!brno) return finish("error", "사업자등록번호는 숫자 10자리로 입력해 주세요.");

  const configuredKey = process.env.DATA_GO_KR_KEY?.trim();
  if (!configuredKey) return finish("skipped", "공공데이터포털 인증키가 설정되지 않았어요.", [], brno);
  // 포털에서 제공하는 Encoding/Decoding 인증키 모두 URLSearchParams에서 한 번만 인코딩한다.
  let key = configuredKey;
  try { key = decodeURIComponent(configuredKey); } catch { /* 이미 디코딩된 키를 그대로 사용한다. */ }
  const secrets = [...new Set([configuredKey, key, encodeURIComponent(configuredKey), encodeURIComponent(key)])];
  const safeText = (value) => {
    const valueText = text(value);
    return valueText && !secrets.some((secret) => valueText.includes(secret)) ? valueText : null;
  };

  try {
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      serviceKey: key,
      pageNo: "1",
      numOfRows: "10",
      resultType: "json",
      brno,
    }).toString();
    const response = await fetch(url, {
      method: "GET", headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
    });
    const raw = await response.text();
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      // 게이트웨이가 XML/텍스트로 돌려주는 오류는 알려진 코드 값만 판별한다.
      // 명세에 없는 XML 응답 항목 이름을 추측해 추가하지 않는다.
      const known = knownError(null, raw);
      return finish("error", known
        ? errorMessage(known[0], null, response.status, safeText)
        : response.ok ? "공정위가 JSON이 아닌 응답을 보냈어요. 인증키와 API 활용신청 상태를 확인해 주세요."
          : errorMessage(null, null, response.status, safeText), [], safeText(brno));
    }
    const code = resultCode(body?.resultCode);
    if (!response.ok || code !== "00") {
      return finish("error", errorMessage(code, body?.resultMsg, response.status, safeText), [], safeText(brno));
    }
    if (!Array.isArray(body.items) || body.items.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
      return finish("error", "공정위 응답의 항목 구조가 명세와 달라 사업자 정보를 읽지 못했어요.", [], safeText(brno));
    }
    const records = body.items.map((item) => {
      const registeredDomain = safeText(item.domnCn);
      const domain = normalizeDomain(registeredDomain);
      const isPlatformDomain = domain !== null && SHOP_PLATFORM_DOMAINS.some((platform) =>
        domain === platform || domain.endsWith(`.${platform}`));
      return makeRecord({
        name: safeText(item.bzmnNm),
        domain: isPlatformDomain ? null : domain,
        sourceUrl: SOURCE_URL,
        detail: {
          brno: businessNumber(safeText(item.brno)),
          mailOrderNo: safeText(item.prmmiMnno),
          ceo: safeText(item.rprsvNm),
          status: safeText(item.operSttusCdNm),
          reportedAt: safeText(item.dclrDate),
          searchedBy: "brno",
          ...(isPlatformDomain ? { registeredDomain } : {}),
        },
      });
    });
    return finish(records.length ? "found" : "not_found", records.length ? null : "해당 사업자등록번호의 통신판매사업자 등록 정보를 찾지 못했어요.", records, safeText(brno));
  } catch (error) {
    return finish("error", ["TimeoutError", "AbortError"].includes(error?.name)
      ? "공정위 조회가 8초 안에 끝나지 않았어요. 잠시 후 다시 시도해 주세요."
      : "공정위 API에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.", [], safeText(brno));
  }
}

/** 빈 값끼리는 일치로 보지 않는다. 이름과 도메인은 공통 정규화 함수를 사용한다. */
export function compareSeller(footerRecord, ftcRecord) {
  const footerBrno = businessNumber(footerRecord?.detail?.brno);
  const ftcBrno = businessNumber(ftcRecord?.detail?.brno);
  const footerName = normalizeName(footerRecord?.name);
  const ftcName = normalizeName(ftcRecord?.name);
  const footerDomain = normalizeDomain(footerRecord?.domain);
  const ftcDomain = normalizeDomain(ftcRecord?.domain);
  return {
    brnoMatch: Boolean(footerBrno && ftcBrno && footerBrno === ftcBrno),
    nameMatch: Boolean(footerName && ftcName && footerName === ftcName),
    domainMatch: Boolean(footerDomain && ftcDomain && footerDomain === ftcDomain),
  };
}
