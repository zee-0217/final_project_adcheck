import assert from "node:assert/strict";
import test from "node:test";
import { buildConfirmedClues, createCluesState, hasSearchClue, updateClueValue } from "../public/js/clues.js";
import { CATEGORY_LABELS, PLATFORM_LABELS } from "../public/js/labels.js";

function original(changes = {}) {
  return {
    is_ad: true,
    image_quality: "good",
    brands: [{ text: "AI 브랜드", evidence: "logo" }, { text: "입력 브랜드", evidence: "user_text" }],
    ad_copy: ["AI 광고 문구"],
    urls: ["example.com"],
    account_name: "@advertiser",
    product_name: "AI 제품",
    product_category: CATEGORY_LABELS.cosmetics,
    platform_guess: PLATFORM_LABELS.instagram,
    notes: null,
    ...changes,
  };
}

test("브랜드의 근거와 입력한 원문으로 초기 출처를 표시한다", () => {
  const state = createCluesState(original(), { adCopy: "AI 광고 문구", urlOrAccount: "example.com" });
  assert.equal(state.brands[0].source, "ai");
  assert.equal(state.brands[1].source, "user");
  assert.equal(state.adCopy[0].source, "user");
  assert.equal(state.urls[0].source, "user");
  assert.equal(state.accountName.source, "ai");
  assert.equal(state.productCategory.source, "ai");
});

test("기존 값을 고치면 edited, 원래 값으로 되돌리면 원래 출처가 된다", () => {
  const state = createCluesState(original());
  updateClueValue(state.brands[0], "고친 브랜드");
  assert.equal(state.brands[0].source, "edited");
  updateClueValue(state.brands[0], "AI 브랜드");
  assert.equal(state.brands[0].source, "ai");
  updateClueValue(state.brands[1], "고친 입력 브랜드");
  assert.equal(state.brands[1].source, "edited");
});

test("업로드 화면에서 직접 선택한 플랫폼과 일치하면 직접 입력으로 표시한다", () => {
  const clues = original({ platform_guess: PLATFORM_LABELS.naver });
  const state = createCluesState(clues, {}, "naver");
  assert.equal(state.platform.source, "user");
  updateClueValue(state.platform, PLATFORM_LABELS.google);
  assert.equal(state.platform.source, "edited");
  assert.equal(createCluesState(clues, {}, "unknown").platform.source, "ai");
});

test("빈 항목과 알 수 없는 분류는 추측하지 않고 null 또는 빈 배열로 저장한다", () => {
  const state = createCluesState(original({ brands: [], ad_copy: [], urls: [], account_name: null, product_name: null, product_category: CATEGORY_LABELS.unknown, platform_guess: PLATFORM_LABELS.unknown }));
  const result = buildConfirmedClues(state);
  assert.deepEqual(result.brands, []);
  assert.deepEqual(result.adCopy, []);
  assert.deepEqual(result.urls, []);
  for (const key of ["accountName", "productName", "productCategory", "platform"]) assert.equal(result[key], null);
  assert.equal(hasSearchClue(state), false);
  updateClueValue(state.accountName, "@user");
  updateClueValue(state.productCategory, CATEGORY_LABELS.fashion);
  assert.equal(state.accountName.source, "user");
  assert.equal(state.productCategory.source, "user");
  assert.equal(hasSearchClue(state), true);
});

test("브랜드·URL·계정명 중 하나라도 있어야 진행할 수 있다", () => {
  const state = createCluesState(original({ brands: [], urls: [], account_name: null }));
  assert.equal(hasSearchClue(state), false);
  state.brands.push({ value: "   ", source: "user" });
  assert.equal(hasSearchClue(state), false);
  state.urls.push({ value: "example.org", source: "user" });
  assert.equal(hasSearchClue(state), true);
  state.urls.length = 0;
  state.brands[0].value = "브랜드";
  assert.equal(hasSearchClue(state), true);
  state.brands.length = 0;
  updateClueValue(state.accountName, "@account");
  assert.equal(hasSearchClue(state), true);
});

test("확정 데이터는 수정값과 출처만 가지며 AI 원본은 독립적으로 보존한다", () => {
  const clues = original();
  const before = structuredClone(clues);
  const state = createCluesState(clues);
  updateClueValue(state.brands[0], "수정한 브랜드");
  state.brands.splice(1, 1);
  updateClueValue(state.accountName, "");
  updateClueValue(state.platform, PLATFORM_LABELS.naver);
  const result = buildConfirmedClues(state);
  assert.deepEqual(result.brands, [{ value: "수정한 브랜드", source: "edited" }]);
  assert.equal(result.accountName, null);
  assert.deepEqual(result.platform, { value: PLATFORM_LABELS.naver, source: "edited" });
  assert.deepEqual(result.aiOriginal, before);
  assert.deepEqual(clues, before);
  assert.deepEqual(Object.keys(result).sort(), ["accountName", "adCopy", "aiOriginal", "brands", "platform", "productCategory", "productName", "urls"]);
  result.aiOriginal.brands[0].text = "다른 값";
  assert.deepEqual(state.aiOriginal, before);
  assert.deepEqual(clues, before);
});

test("직접 추가한 항목은 다시 고쳐도 user이며 공백 항목은 저장하지 않는다", () => {
  const state = createCluesState(original({ brands: [], ad_copy: [], urls: [] }));
  const added = { value: "", source: "user", initialValue: "", initialSource: "user", isNew: true };
  state.brands.push(added);
  updateClueValue(added, "새 브랜드");
  updateClueValue(added, "바꾼 새 브랜드");
  assert.equal(added.source, "user");
  assert.deepEqual(buildConfirmedClues(state).brands, [{ value: "바꾼 새 브랜드", source: "user" }]);
  updateClueValue(added, "\n  ");
  assert.deepEqual(buildConfirmedClues(state).brands, []);
});
