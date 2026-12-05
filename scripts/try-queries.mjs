import { buildQueries } from "../lib/queries.js";

const empty = {
  brands: [], adCopy: [], urls: [], accountName: null,
  productName: null, productCategory: null, platform: null, aiOriginal: {},
};
const examples = [
  { label: "브랜드만", clues: { ...empty, brands: [{ value: "나이키", source: "user" }] } },
  { label: "URL만", clues: { ...empty, urls: [{ value: "https://www.shop.example.com/products/1?ref=ad", source: "user" }] } },
  { label: "인스타그램 계정만", clues: { ...empty, accountName: { value: "@nike", source: "user" } } },
];

// 실행: node --env-file=.env scripts/try-queries.mjs
// 세 예시는 순서대로 실행하며 키·이미지·AI 추출 원본은 출력하지 않는다.
for (const example of examples) {
  const result = await buildQueries(example.clues);
  console.log(`\n[${example.label}]`);
  console.log(JSON.stringify(result, null, 2));
}
