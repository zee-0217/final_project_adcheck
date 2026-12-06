import { lookupHealthFood, lookupFood, lookupOverseasBlock } from "../lib/mfds.js";

async function main() {
  const [mode, productName, companyHint] = process.argv.slice(2);
  const lookup = mode === "hff" ? lookupHealthFood : mode === "food" ? lookupFood
    : mode === "block" ? lookupOverseasBlock : null;
  if (!lookup || !productName?.trim()) {
    console.error('사용법: node --env-file=.env scripts/try-mfds.mjs (hff|food|block) "제품명" "회사 이름 또는 브랜드(선택)"');
    process.exitCode = 1;
    return;
  }
  const result = await lookup(mode === "block" ? { productName, brand: companyHint } : { productName, companyHint });
  console.log(`status: ${result.status}, 건수: ${result.records.length}`);
  for (const record of result.records) {
    if (mode === "block") {
      console.log(JSON.stringify({ 제품명: record.name, 제조사: record.detail.maker,
        brandMatch: record.detail.brandMatch === true, 검출성분: record.detail.reason,
        차단시작일: record.detail.blockedAt }, null, 2));
      continue;
    }
    console.log(JSON.stringify({ 제품명: record.name, 업소명: record.detail.company,
      queryUsed: record.detail.queryUsed,
      companyMatch: record.detail.companyMatch === true,
      원재료: record.detail.ingredients === null ? null : Array.from(record.detail.ingredients).slice(0, 60).join("") }, null, 2));
  }
  if (result.message) console.log(result.message);
}

main().catch(() => {
  console.error("식약처 조회 예시를 실행하지 못했어요. 입력한 제품명을 확인해 주세요.");
  process.exitCode = 1;
});
