import { readFile } from "node:fs/promises";
import { FIELD_LABELS, GRADE_LABELS, PRODUCT_SOURCE_LABELS, STATUS_LABELS } from "../public/js/labels.js";

const summarize = (value) => {
  if (value === null || value === undefined) return "값 없음";
  const summary = typeof value === "string" ? value : JSON.stringify(value);
  return Array.from(summary).slice(0, 180).join("") + (Array.from(summary).length > 180 ? "…" : "");
};

async function main() {
  const [filePath, ...extra] = process.argv.slice(2);
  if (!filePath || extra.length) {
    console.error('사용법: node scripts/try-product.mjs "요청JSON경로"');
    process.exitCode = 1;
    return;
  }
  const input = JSON.parse(await readFile(filePath, "utf8"));
  const started = performance.now();
  const response = await fetch("http://localhost:3000/api/product", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmedClues: input.confirmedClues, selectedAdvertiser: input.selectedAdvertiser, visionPages: input.visionPages }),
    signal: AbortSignal.timeout(30_000) });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) {
    console.error(typeof data?.error === "string" ? data.error : "제품·구매처 요청을 완료하지 못했어요.");
    process.exitCode = 1;
    return;
  }
  const card = data.card;
  console.log(`제품: ${card.product.name ?? "제품명 없음"}`);
  console.log("\n필드별 결과:");
  for (const [key, field] of Object.entries(card.fields)) {
    console.log(`  ${FIELD_LABELS[key] ?? key}: ${GRADE_LABELS[field.grade] ?? field.grade} (${field.grade}) · ${summarize(field.value)}`);
    if (field.note) console.log(`    ${field.note}`);
  }
  console.log("\n구매처:");
  if (!card.purchases.length) console.log("  구매처 없음");
  for (const purchase of card.purchases) console.log(`  ${purchase.kind} · ${purchase.grade} · ${purchase.url ?? "주소 없음"}`);
  console.log("\n출처별 상태:");
  for (const source of card.sources) {
    console.log(`  ${PRODUCT_SOURCE_LABELS[source.source] ?? source.source}: ${STATUS_LABELS[source.status] ?? source.status} (${source.status})`);
    if (source.message) console.log(`    ${source.message}`);
  }
  console.log(`\n걸린 시간: ${Math.round(performance.now() - started)}ms`);
}

main().catch((error) => {
  console.error(error?.code === "ENOENT" ? "요청 JSON 파일을 찾을 수 없어요. 경로를 확인해 주세요."
    : ["TimeoutError", "AbortError"].includes(error?.name) ? "30초 안에 응답을 받지 못했어요. 다시 시도해 주세요."
      : "요청을 완료하지 못했어요. JSON 파일과 localhost:3000 서버 실행 상태를 확인해 주세요.");
  process.exitCode = 1;
});
