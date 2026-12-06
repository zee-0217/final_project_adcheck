import { makeField } from "./product-format.js";
import { normalizeName } from "./lookup-format.js";
import { BLOCK_FOUND_TEXT, BLOCK_NOT_FOUND_TEXT } from "./mfds.js";

export const FOOD_HINTS = [
  "식품", "건강", "다이어트", "영양제", "젤리", "음료",
  "과자", "간식", "비타민", "유산균", "보충제", "general_food", "health_functional_food",
];
const JUDGMENT_WORDS = /안전|위험|효과|가짜|정품/u;
const SIMILAR_NOTE = "이름이 비슷한 제품이라 같은 제품이 아닐 수 있어요";
const MISSING_SOURCE_NOTE = "출처 주소나 조회 시각이 없어 확인하지 못했어요";
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const noteText = (value) => {
  const valueText = text(value);
  return valueText && !JUDGMENT_WORDS.test(valueText) ? valueText : null;
};
const firstRecord = (result) => result?.status === "found" && Array.isArray(result.records)
  ? result.records[0] ?? null : null;

function references(result, record) {
  const url = text(record ? record.sourceUrl : result?.url);
  const checkedAt = text(result?.checkedAt);
  if (!url || !checkedAt || !Number.isFinite(Date.parse(checkedAt))) return [];
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return [];
  } catch { return []; }
  return [{ source: result.source, url, checkedAt }];
}

function foodFields(productQuery, result, record, healthFood) {
  const sources = references(result, record);
  if (!sources.length) return {
    category: makeField({ key: "category", grade: "unavailable", note: MISSING_SOURCE_NOTE }),
    ingredients: makeField({ key: "ingredients", grade: "unavailable", note: MISSING_SOURCE_NOTE }),
  };
  const name = normalizeName(productQuery?.productName);
  const confirmed = Boolean(name && name === normalizeName(record.name) && record.detail?.companyMatch === true);
  const grade = confirmed ? "confirmed" : "estimated";
  const detail = record.detail ?? {};
  const ingredients = detail.ingredients ?? null;
  const functionality = detail.functionality ?? null;
  const foodType = detail.foodType ?? null;
  const note = confirmed ? null : SIMILAR_NOTE;
  return {
    category: makeField({ key: "category", value: healthFood ? "건강기능식품" : `일반식품${foodType ? ` (${foodType})` : ""}`,
      grade, sources, note }),
    ingredients: makeField({ key: "ingredients", value: healthFood ? { ingredients, functionality } : { ingredients },
      grade, sources, note }),
  };
}

function hazardField(isFood, block) {
  if (!isFood) return makeField({ key: "hazard", grade: "not_applicable" });
  const record = firstRecord(block);
  if (record) {
    const sources = references(block, record);
    if (!sources.length) return makeField({ key: "hazard", grade: "unavailable", note: MISSING_SOURCE_NOTE });
    const reason = record.detail?.reason ?? null;
    return makeField({ key: "hazard", value: BLOCK_FOUND_TEXT + (reason ? ` · 차단 사유: ${reason}` : ""),
      grade: record.detail?.brandMatch === true ? "confirmed" : "estimated", sources });
  }
  if (block?.status === "not_found") return makeField({ key: "hazard", value: BLOCK_NOT_FOUND_TEXT,
    grade: "manual", sources: references(block), note: "이름이 달라 못 찾았을 수도 있어요. 원문에서 직접 확인해 보세요" });
  // 기관명은 판단 단어가 없는 명칭으로 표시하고, 응답의 다른 문장은 그대로 통과시키지 않는다.
  const reason = noteText(text(block?.message)?.replaceAll("식품안전나라", "식약처"));
  return makeField({ key: "hazard", grade: "unavailable", note: reason ?? (block?.status === "skipped"
    ? "해외직구 차단정보 조회를 건너뛰었어요" : "해외직구 차단정보 조회 결과를 확인하지 못했어요") });
}

/**
 * 식약처 조회 결과만으로 분류·원재료·차단 목록 필드를 만든다. 외부 조회는 하지 않는다.
 * found 결과는 첫 record를 쓰며, 분류·원재료에는 건강기능식품 결과를 우선한다.
 * 식약처 원문은 value에 그대로 보존하고, 판단 단어 제한은 note에만 적용한다. 원본 입력은 보존한다.
 * @param {{productQuery?: Object|null, hff?: import("./lookup-format.js").SourceResult|null,
 *   food?: import("./lookup-format.js").SourceResult|null, block?: import("./lookup-format.js").SourceResult|null}} [input]
 * @returns {{category: import("./product-format.js").ProductField,
 *   ingredients: import("./product-format.js").ProductField, hazard: import("./product-format.js").ProductField}}
 */
export function classifyProduct({ productQuery, hff = null, food = null, block = null } = {}) {
  if (productQuery?.hasProduct === false) return Object.fromEntries(["category", "ingredients", "hazard"]
    .map((key) => [key, makeField({ key, grade: "not_applicable", note: "제품이 없는 광고예요" })]));
  const hffRecord = firstRecord(hff);
  const foodRecord = firstRecord(food);
  const hint = text(productQuery?.categoryHint);
  const shownHint = noteText(hint);
  const fields = hffRecord ? foodFields(productQuery, hff, hffRecord, true)
    : foodRecord ? foodFields(productQuery, food, foodRecord, false) : {
      category: makeField({ key: "category", grade: "unavailable", note: shownHint
        ? `AI가 캡처에서 '${shownHint}'(으)로 추정했지만 공공 기록에서 확인하지 못했어요`
        : "공공 기록에서 제품 분류를 확인하지 못했어요" }),
      ingredients: makeField({ key: "ingredients", grade: "unavailable", note: hint?.includes("화장품")
        ? "화장품 전성분은 이번 버전에서 제공하지 않아요" : "공공 기록에서 원재료를 확인하지 못했어요" }),
    };
  const normalizedHint = normalizeName(hint);
  const isFood = Boolean(hffRecord || foodRecord) || FOOD_HINTS.some((word) => normalizedHint.includes(normalizeName(word)));
  return { ...fields, hazard: hazardField(isFood, block) };
}
