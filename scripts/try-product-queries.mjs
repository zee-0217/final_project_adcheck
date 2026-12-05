import { readFile } from "node:fs/promises";
import { buildProductQuery, buildProductLinks } from "../lib/product-queries.js";

async function main() {
  const fixtureUrl = new URL("../tests/fixtures/product-queries.json", import.meta.url);
  const cases = JSON.parse(await readFile(fixtureUrl, "utf8"));
  for (const testCase of cases) {
    const productQuery = buildProductQuery(testCase);
    const links = buildProductLinks(productQuery);
    console.log(JSON.stringify({ name: testCase.name, productQuery, links }, null, 2));
  }
}

main().catch(() => {
  console.error("제품 검색어 예시를 실행하지 못했어요. 예시 파일의 경로와 JSON 형식을 확인해 주세요.");
  process.exitCode = 1;
});
