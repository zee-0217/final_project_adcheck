import { FIELD_LABELS, GRADE_LABELS, SOURCE_LABELS, PRODUCT_SOURCE_LABELS } from "../public/js/labels.js";

const SOURCES = { ...SOURCE_LABELS, ...PRODUCT_SOURCE_LABELS };
const FACT_GRADES = new Set(["confirmed", "estimated"]);
const EMPTY_GRADES = new Set(["unavailable", "not_applicable"]);
const PURCHASE_KINDS = new Set(["official", "sale_page", "search_link"]);

/**
 * @typedef {"confirmed"|"estimated"|"unavailable"|"manual"|"not_applicable"} ProductGrade
 * @typedef {keyof typeof SOURCES} ProductSource
 * @typedef {{source: ProductSource, url: string|null, checkedAt: string}} FieldSource
 * @typedef {Object} ProductField
 * @property {keyof typeof FIELD_LABELS} key
 * @property {unknown|null} value unavailable·not_applicable이면 항상 null.
 * @property {ProductGrade} grade
 * @property {FieldSource[]} sources 외부 응답의 출처 URL·조회 시각.
 * @property {string|null} note
 *
 * @typedef {Object} Purchase
 * @property {string|null} name
 * @property {string|null} url
 * @property {string|null} domain
 * @property {"official"|"sale_page"|"search_link"} kind
 * @property {ProductGrade} grade search_link는 항상 manual.
 * @property {ProductSource|null} source
 * @property {string|null} note
 *
 * 최종 카드 모양 (이번 단계에서는 주석으로만 정의):
 * {
 *   advertiser: { key, name, domain, grade, selectedBy }, // selectedAdvertiser의 해당 값
 *   product: { name, nameSource }, // nameSource는 confirmedClues.productName의 source
 *   fields: { image, category, ingredients, hazard }, // 각각 makeField 결과
 *   purchases: [makePurchase 결과], // kind가 official인 구매처 먼저
 *   sources: [makeSourceResult 결과들],
 *   checkedAt: string // ISO 8601 시각
 * }
 *
 * 사실 값은 외부 응답에서만 가져온다. 이 파일은 조회·추론·저장을 하지 않는다.
 * unavailable은 "확인 불가", not_applicable은 "해당 없음"으로 표시한다.
 */

function requireKey(labels, value, field) {
  if (typeof value !== "string" || !Object.hasOwn(labels, value)) throw new Error(`${field}: 허용된 키가 아닙니다.`);
}

function nullableString(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new Error(`${field}: 문자열 또는 null이어야 합니다.`);
  return value.trim() ? value : null;
}

const hasUrl = (value) => typeof value === "string" && Boolean(value.trim());
const hasSourceUrl = (sources) => Array.isArray(sources) && sources.some((item) => hasUrl(item?.url));

/**
 * @param {{key: keyof typeof FIELD_LABELS, value?: unknown, grade?: ProductGrade, sources?: FieldSource[], note?: string|null}} input
 * @returns {ProductField}
 */
export function makeField({ key, value = null, grade = "unavailable", sources = [], note = null }) {
  requireKey(FIELD_LABELS, key, "key");
  requireKey(GRADE_LABELS, grade, "grade");
  if (!Array.isArray(sources)) throw new Error("sources: 배열이어야 합니다.");
  const fieldSources = sources.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("sources: 출처 객체여야 합니다.");
    requireKey(SOURCES, item.source, "source");
    const url = nullableString(item.url, "url");
    const checkedAt = nullableString(item.checkedAt, "checkedAt");
    if (!checkedAt || !Number.isFinite(Date.parse(checkedAt))) throw new Error("checkedAt: 유효한 조회 시각이어야 합니다.");
    return { source: item.source, url, checkedAt };
  });
  if (FACT_GRADES.has(grade) && !hasSourceUrl(fieldSources)) {
    throw new Error("확인됨·추정 항목에는 출처 URL이 하나 이상 필요합니다.");
  }
  return { key, value: EMPTY_GRADES.has(grade) ? null : value, grade, sources: fieldSources,
    note: nullableString(note, "note") };
}

/**
 * @param {{name?: string|null, url?: string|null, domain?: string|null, kind: Purchase["kind"], grade?: ProductGrade, source?: ProductSource|null, note?: string|null}} input
 * @returns {Purchase}
 */
export function makePurchase({ name = null, url = null, domain = null, kind, grade = "unavailable", source = null, note = null }) {
  if (!PURCHASE_KINDS.has(kind)) throw new Error("kind: official, sale_page, search_link만 허용합니다.");
  const purchaseGrade = kind === "search_link" ? "manual" : grade;
  requireKey(GRADE_LABELS, purchaseGrade, "grade");
  if (source !== null) requireKey(SOURCES, source, "source");
  return { name: nullableString(name, "name"), url: nullableString(url, "url"),
    domain: nullableString(domain, "domain"), kind, grade: purchaseGrade, source,
    note: nullableString(note, "note") };
}

/**
 * 출처 URL이 없는 confirmed·estimated 필드와 URL이 없는 구매처를 찾는다.
 * 필드는 fields의 키, 별도 key가 없는 구매처는 "purchases[0]" 같은 위치를 반환한다.
 * 생성 함수를 거치지 않았거나 저장 후 바뀐 카드도 검사하며 입력을 수정하지 않는다.
 * @param {{fields?: Partial<Record<keyof typeof FIELD_LABELS, ProductField>>, purchases?: Purchase[]}|null} card
 * @returns {string[]}
 */
export function findUnsourcedFacts(card) {
  const keys = [];
  for (const [key, field] of Object.entries(card?.fields ?? {})) {
    if (FACT_GRADES.has(field?.grade) && !hasSourceUrl(field.sources)) keys.push(key);
  }
  if (Array.isArray(card?.purchases)) {
    card.purchases.forEach((purchase, index) => { if (!hasUrl(purchase?.url)) keys.push(`purchases[${index}]`); });
  }
  return keys;
}
