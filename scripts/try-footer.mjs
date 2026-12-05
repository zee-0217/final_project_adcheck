import { readSiteFooter } from "../lib/site-footer.js";

const domain = process.argv[2]?.trim();
if (!domain || process.argv.length !== 3) {
  console.error("사용법: node scripts/try-footer.mjs 쇼핑몰도메인");
  process.exitCode = 1;
} else {
  const result = await readSiteFooter({ domains: [{ value: domain, from: "clue" }] });
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "error") process.exitCode = 1;
}
