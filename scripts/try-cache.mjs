import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { makeCacheKey, saveCard, getCachedCard, deleteCachedCard } from "../lib/cache.js";
import { makeField } from "../lib/product-format.js";

async function main() {
  const key = makeCacheKey({ productName: `cache-test-${randomUUID()}`, brand: "AdCheck 캐시 시험", advertiserDomain: null },
    { key: "cache-test" });
  if (!key) { console.log("캐시 설정을 확인해 주세요. 시험을 건너뛰었어요."); return; }
  const card = {
    advertiser: { key: "cache-test", name: "캐시 시험용", domain: null, grade: "estimated", selectedBy: "user" },
    product: { name: "캐시 시험용 제품", nameSource: "ai_clue" },
    fields: Object.fromEntries(["image", "category", "ingredients", "hazard"].map((key) =>
      [key, makeField({ key, grade: "not_applicable", note: "캐시 시험용 데이터예요" })])),
    purchases: [], sources: [], checkedAt: new Date().toISOString(),
  };
  console.log(`시험 키: ${key}`);
  try {
    const saved = await saveCard(key, card);
    console.log(`저장: ${saved ? "성공" : "실패"}`);
    const cached = await getCachedCard(key);
    const matched = cached !== null && isDeepStrictEqual(cached, card);
    console.log(`조회·내용 일치: ${matched ? "성공" : "실패"}`);
    if (!saved || !matched) process.exitCode = 1;
  } finally {
    const deleted = await deleteCachedCard(key);
    console.log(`시험 행 삭제: ${deleted ? "성공" : "실패"}`);
    if (!deleted) process.exitCode = 1;
  }
}

main().catch(() => { console.error("캐시 시험을 완료하지 못했어요."); process.exitCode = 1; });
