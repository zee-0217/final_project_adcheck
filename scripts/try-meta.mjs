import { searchMetaAds } from "../lib/meta-ads.js";

const term = process.argv.slice(2).join(" ").trim();
if (!term) {
  console.error('사용법: node --env-file=.env scripts/try-meta.mjs "검색어"');
  process.exitCode = 1;
} else {
  // Gemini를 호출하지 않고 명령줄 검색어로 Meta API만 직접 확인한다.
  const queries = {
    brandTerms: [{ value: term, from: "clue" }],
    domains: [],
    accountNames: [],
    adCopy: [],
  };
  const result = await searchMetaAds(queries);
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "error") process.exitCode = 1;
}
