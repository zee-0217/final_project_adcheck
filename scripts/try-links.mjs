import { buildLinks } from "../lib/links.js";

// 9단계의 동일한 세 예시에서 코드로 얻는 queries를 사용한다.
// 네트워크 요청을 막기 위해 Gemini를 호출하는 buildQueries는 실행하지 않는다.
const empty = { brandTerms: [], domains: [], accountNames: [], adCopy: [] };
const examples = [
  { label: "브랜드만", queries: { ...empty, brandTerms: [{ value: "나이키", from: "clue" }] } },
  { label: "URL만", queries: { ...empty, domains: [{ value: "shop.example.com", from: "clue" }] } },
  { label: "인스타그램 계정만", queries: { ...empty, brandTerms: [{ value: "@nike", from: "clue" }], accountNames: ["@nike"] } },
];

// 실행: node scripts/try-links.mjs
for (const example of examples) {
  console.log(`\n[${example.label}]`);
  console.log(JSON.stringify(buildLinks(example.queries), null, 2));
}
