import { SOURCE_LABELS, STATUS_LABELS, PRODUCT_SOURCE_LABELS } from "../public/js/labels.js";

const SOURCE_RESULT_LABELS = { ...SOURCE_LABELS, ...PRODUCT_SOURCE_LABELS };

/**
 * @typedef {keyof typeof SOURCE_LABELS} Source
 * @typedef {keyof typeof STATUS_LABELS} SourceStatus
 * @typedef {"confirmed"|"estimated"} EvidenceGrade
 *
 * @typedef {Object} LookupRecord
 * @property {string|null} name 외부 기록에 적힌 사업자·광고주 이름.
 * @property {string|null} domain 외부 기록의 도메인. 없으면 null.
 * @property {string|null} sourceUrl 기록을 직접 확인할 수 있는 출처 URL.
 * @property {Object<string, unknown>} detail 출처별 추가 정보. 없으면 {}.
 *
 * @typedef {Object} SourceResult
 * @property {keyof typeof SOURCE_RESULT_LABELS} source 광고주·제품 출처 라벨의 키.
 * @property {SourceStatus} status STATUS_LABELS의 키. 조회 실패는 error.
 * @property {string|null} query 실제 조회에 사용한 검색어. 없으면 null.
 * @property {string|null} url 조회·검색 링크. 없으면 null.
 * @property {LookupRecord[]} records 찾은 기록. 없으면 [].
 * @property {string|null} message 사용자에게 보여 줄 한국어 안내. 없으면 null.
 * @property {string} checkedAt 현재 ISO 8601 시각.
 *
 * @typedef {Object} Evidence
 * @property {string} type 일치 근거의 종류를 나타내는 코드.
 * @property {Source} source 근거 출처.
 * @property {string} text 화면에 보여 줄 한국어 한 줄. 호출자가 한국어로 작성한다.
 * @property {string|null} url 근거의 출처 URL. 없으면 null.
 * @property {EvidenceGrade} grade confirmed 또는 estimated.
 * @property {number} points 정렬에 사용할 유한한 점수. 기본 0.
 *
 * @typedef {Object} Candidate
 * @property {string} key 후보의 식별 키.
 * @property {string|null} name 후보 이름.
 * @property {string|null} domain 후보 도메인.
 * @property {Evidence[]} evidence 일치 근거 목록. 초기값 [].
 * @property {number} score 초기값 0.
 * @property {EvidenceGrade} grade 초기값 estimated. AI 추론만으로 confirmed가 될 수 없다.
 *
 * 최종 응답 모양 (이번 단계에서는 주석으로만 정의):
 * {
 *   status: "confirmed" | "candidates" | "none",
 *   candidates: Candidate[], // 최대 3개
 *   links: [{ source: Source, label: string, url: string }],
 *   sources: SourceResult[], // makeSourceResult 결과들
 *   checkedAt: string        // ISO 8601 시각
 * }
 *
 * confirmed에는 외부 기록과의 일치가 필요하다. 이 파일은 입력 형식만 검사하며,
 * 외부 기록의 진위·일치 여부를 판정하거나 조회 실패를 발생시키는 코드를 포함하지 않는다.
 * 잘못된 생성 인수는 개발 중 호출 오류이므로 Error를 던진다.
 */

function requireKey(labels, value, field) {
  if (typeof value !== "string" || !Object.hasOwn(labels, value)) {
    throw new Error(`${field}: 허용된 키가 아닙니다.`);
  }
}

function nullableString(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error(`${field}: 문자열 또는 null이어야 합니다.`);
  return value.trim() ? value : null;
}

function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field}: 비어 있지 않은 문자열이어야 합니다.`);
}

/** @param {Partial<SourceResult> & {source: keyof typeof SOURCE_RESULT_LABELS, status: SourceStatus}} input @returns {SourceResult} */
export function makeSourceResult({ source, status, query = null, url = null, records = [], message = null }) {
  requireKey(SOURCE_RESULT_LABELS, source, "source");
  requireKey(STATUS_LABELS, status, "status");
  if (!Array.isArray(records)) throw new Error("records: 배열이어야 합니다.");
  return {
    source,
    status,
    query: nullableString(query, "query"),
    url: nullableString(url, "url"),
    records: [...records],
    message: nullableString(message, "message"),
    checkedAt: new Date().toISOString(),
  };
}

/** @param {Partial<LookupRecord>} [input] @returns {LookupRecord} */
export function makeRecord({ name = null, domain = null, sourceUrl = null, detail = {} } = {}) {
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) {
    throw new Error("detail: 객체여야 합니다.");
  }
  return {
    name: nullableString(name, "name"),
    domain: nullableString(domain, "domain"),
    sourceUrl: nullableString(sourceUrl, "sourceUrl"),
    detail: { ...detail },
  };
}

/** @param {Omit<Evidence, "url"|"grade"|"points"> & Partial<Pick<Evidence, "url"|"grade"|"points">>} input @returns {Evidence} */
export function makeEvidence({ type, source, text, url = null, grade = "estimated", points = 0 }) {
  requireText(type, "type");
  requireKey(SOURCE_LABELS, source, "source");
  requireText(text, "text");
  if (/[\r\n\u2028\u2029]/u.test(text)) throw new Error("text: 한국어 한 줄로 작성해야 합니다.");
  if (!["confirmed", "estimated"].includes(grade)) throw new Error("grade: confirmed 또는 estimated여야 합니다.");
  if (!Number.isFinite(points)) throw new Error("points: 유한한 숫자여야 합니다.");
  return { type, source, text, url: nullableString(url, "url"), grade, points };
}

/** @param {{key: string, name?: string|null, domain?: string|null}} input @returns {Candidate} */
export function makeCandidate({ key, name = null, domain = null }) {
  requireText(key, "key");
  return {
    key,
    name: nullableString(name, "name"),
    domain: nullableString(domain, "domain"),
    evidence: [],
    score: 0,
    grade: "estimated",
  };
}

/**
 * HTTP(S) URL 또는 도메인 표기에서 호스트만 소문자로 반환한다.
 * www.·경로·포트·쿼리는 제거한다. 다른 하위 도메인은 유지한다.
 * 이메일·IP·단일 단어·잘못된 도메인은 null. DNS 조회는 하지 않는다.
 * 국제화 도메인은 URL의 표준 ASCII(punycode) 표기를 사용한다.
 * @param {string} text
 * @returns {string|null}
 */
export function normalizeDomain(text) {
  if (typeof text !== "string") return null;
  const value = text.trim();
  if (!value || /\s/u.test(value)) return null;
  if (value.includes("://") && !/^https?:\/\//i.test(value)) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (parsed.username || parsed.password) return null;
    const domain = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    const labels = domain.split(".");
    if (domain.length > 253 || labels.length < 2) return null;
    if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
    if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(labels.at(-1))) return null;
    return domain;
  } catch {
    return null;
  }
}

/**
 * 비교용 이름: 소문자, 공백·문장부호·기호와 지정된 법인 표기를 제거한다.
 * 영문 단어 중간은 유지하고(예: Prince, Scorpio), 끝에 붙은 법인 표기도 제거한다.
 * 표시용 원문을 바꾸는 함수가 아니며, 빈 값·문자열 아닌 값은 빈 문자열이다.
 * @param {string} text
 * @returns {string}
 */
export function normalizeName(text) {
  if (typeof text !== "string") return "";
  return text.normalize("NFKC").toLowerCase()
    .replace(/주식회사|\(\s*주\s*\)/gu, "")
    .replace(/(?:co[\s.,-]*ltd|inc|corp)(?=$|[^a-z0-9])/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}
