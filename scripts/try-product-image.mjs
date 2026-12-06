import { makePurchase } from "../lib/product-format.js";
import { normalizeDomain } from "../lib/lookup-format.js";
import { findProductImage } from "../lib/product-image.js";

async function main() {
  const [pageUrl, ...parts] = process.argv.slice(2);
  const productName = parts.join(" ").trim();
  if (!pageUrl || !productName) {
    console.error('사용법: node scripts/try-product-image.mjs "https://쇼핑몰/상품주소" "제품명"');
    process.exitCode = 1;
    return;
  }
  const purchase = makePurchase({ url: pageUrl, domain: normalizeDomain(pageUrl), kind: "official",
    grade: "confirmed", source: "official_mall" });
  const result = await findProductImage({ purchases: [purchase], productQuery: { productName, hasProduct: true } });
  console.log(JSON.stringify(result, null, 2));
}

main().catch(() => {
  console.error("제품 사진 확인 예시를 실행하지 못했어요. 페이지 주소와 제품명을 확인해 주세요.");
  process.exitCode = 1;
});
