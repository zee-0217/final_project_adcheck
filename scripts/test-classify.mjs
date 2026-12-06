import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyProduct } from "../lib/classify.js";
import { makeField, findUnsourcedFacts } from "../lib/product-format.js";

const FORBIDDEN_WORDS = ["안전", "위험", "효과", "가짜", "정품"];

async function main() {
  const cases = JSON.parse(await readFile(new URL("../tests/fixtures/classify-cases.json", import.meta.url), "utf8"));
  let passed = 0, requests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { requests++; throw new Error("분류 검사 중 외부 요청을 호출했어요"); };
  try {
    for (const testCase of cases) {
      try {
        const input = { productQuery: testCase.productQuery, hff: testCase.hff, food: testCase.food, block: testCase.block };
        const before = JSON.stringify(input);
        const result = classifyProduct(input);
        assert.deepEqual(Object.keys(result), ["category", "ingredients", "hazard"]);
        for (const [key, field] of Object.entries(result)) {
          assert.equal(field.key, key);
          assert.equal(field.grade, testCase.expected[key], `${key} 등급이 기대값과 달라요`);
          assert.deepEqual(makeField(field), field, `${key} 필드 형식이 달라요`);
          if (["unavailable", "not_applicable"].includes(field.grade)) assert.equal(field.value, null);
          assert.ok(!FORBIDDEN_WORDS.some((word) => field.note?.includes(word)), `${key} note 문장에 금지 단어가 있어요`);
        }
        for (const [key, expected] of Object.entries(testCase.expectedValues ?? {})) assert.deepEqual(result[key].value, expected);
        for (const [key, expected] of Object.entries(testCase.expectedNotes ?? {})) assert.equal(result[key].note, expected);
        if (testCase.expectedSource) {
          const source = input[testCase.expectedSource];
          for (const key of ["category", "ingredients"]) assert.deepEqual(result[key].sources,
            [{ source: source.source, url: source.records[0].sourceUrl, checkedAt: source.checkedAt }]);
          const original = source.records[0].detail ?? {};
          assert.deepEqual(result.ingredients.value.ingredients, original.ingredients ?? null, "원재료 원문이 변경됐어요");
          if (testCase.expectedSource === "hff") assert.deepEqual(result.ingredients.value.functionality,
            original.functionality ?? null, "주된 기능성 원문이 변경됐어요");
        }
        if (result.hazard.sources.length) {
          const source = input.block;
          assert.deepEqual(result.hazard.sources, [{ source: source.source,
            url: source.status === "found" ? source.records[0].sourceUrl : source.url, checkedAt: source.checkedAt }]);
        }
        assert.deepEqual(findUnsourcedFacts({ fields: result, purchases: [] }), [], "출처 없는 사실 항목이 있어요");
        assert.equal(JSON.stringify(input), before, "입력이 변경됐어요");
        console.log(`통과: ${testCase.name} — ${Object.entries(result).map(([key, field]) => `${key}=${field.grade}`).join(", ")}`);
        passed++;
      } catch (error) {
        console.error(`실패: ${testCase.name} — ${error.message}`);
        process.exitCode = 1;
      }
    }
    assert.equal(requests, 0, "외부 요청이 발생했어요");
  } finally { globalThis.fetch = originalFetch; }
  console.log(`총 ${cases.length}개 중 ${passed}개 통과 · note 문구·원문·출처·입력 보존 검사 포함`);
}

main().catch(() => {
  console.error("분류 검사를 실행하지 못했어요. 사례 파일과 입력 형식을 확인해 주세요.");
  process.exitCode = 1;
});
