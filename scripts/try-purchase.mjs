import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { collectPurchases } from "../lib/purchase.js";

async function main() {
  const cases = JSON.parse(await readFile(new URL("../tests/fixtures/purchase-cases.json", import.meta.url), "utf8"));
  let passed = 0;
  for (const testCase of cases) {
    try {
      const input = { productQuery: testCase.productQuery, selectedAdvertiser: testCase.selectedAdvertiser,
        visionPages: testCase.visionPages };
      const before = JSON.stringify(input);
      const purchases = collectPurchases(input);
      const counts = { official: 0, sale_page: 0, search_link: 0 };
      for (const purchase of purchases) counts[purchase.kind]++;
      assert.deepEqual(counts, testCase.expected);
      const order = { official: 0, sale_page: 1, search_link: 2 };
      assert.deepEqual(purchases.map((item) => order[item.kind]), purchases.map((item) => order[item.kind]).sort());
      assert.equal(new Set(purchases.map((item) => new URL(item.url).href)).size, purchases.length, "URL이 중복됐어요");
      assert.equal(JSON.stringify(input), before, "입력이 변경됐어요");
      console.log(`통과: ${testCase.name} — official ${counts.official}, sale_page ${counts.sale_page}, search_link ${counts.search_link}`);
      console.log(JSON.stringify(purchases, null, 2));
      passed++;
    } catch (error) {
      console.error(`실패: ${testCase.name} — ${error.message}`);
      process.exitCode = 1;
    }
  }
  console.log(`총 ${cases.length}개 중 ${passed}개 통과`);
}

main().catch(() => {
  console.error("구매처 예시를 실행하지 못했어요. 예시 파일의 경로와 JSON 형식을 확인해 주세요.");
  process.exitCode = 1;
});
