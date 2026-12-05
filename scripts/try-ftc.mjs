import { lookupSeller, compareSeller } from "../lib/ftc.js";
import { readSiteFooter } from "../lib/site-footer.js";

const args = process.argv.slice(2);
let brno = null;
let domain = null;
let valid = true;
for (let index = 0; index < args.length; index++) {
  const argument = args[index];
  if (argument === "--domain" && !domain && args[index + 1] && !args[index + 1].startsWith("-")) {
    domain = args[++index].trim();
  } else if (!argument.startsWith("-") && brno === null) {
    brno = argument.trim();
  } else {
    valid = false;
  }
}

if (!valid || (!brno && !domain)) {
  console.error("사용법: node --env-file=.env scripts/try-ftc.mjs 사업자등록번호");
  console.error("또는: node --env-file=.env scripts/try-ftc.mjs --domain 쇼핑몰도메인");
  process.exitCode = 1;
} else {
  try {
    if (domain) {
      // --domain이 있으면 인자로 준 번호 대신 첫 화면에서 실제 읽은 사업자번호만 사용한다.
      const footer = await readSiteFooter({ domains: [{ value: domain, from: "clue" }] });
      const footerRecord = footer.records.find((record) => /^\d{10}$/.test(record.detail.brno ?? "")) ?? null;
      const ftc = await lookupSeller({ brno: footerRecord?.detail.brno ?? null });
      const comparisons = ftc.records.map((record) => ({
        brno: record.detail.brno,
        ...compareSeller(footerRecord, record),
      }));
      console.log(JSON.stringify({ footer, ftc, comparisons }, null, 2));
      if (footer.status === "error" || ftc.status === "error") process.exitCode = 1;
    } else {
      const result = await lookupSeller({ brno });
      console.log(JSON.stringify(result, null, 2));
      if (result.status === "error") process.exitCode = 1;
    }
  } catch {
    console.error("조회 도구를 실행하지 못했어요. 입력값과 실행 환경을 확인해 주세요.");
    process.exitCode = 1;
  }
}
