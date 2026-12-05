import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildQueries } from "../lib/queries.js";
import { findOfficialSite } from "../lib/official-site.js";

async function main() {
  for (const name of ["육육걸즈", "여기어때", "가나다라상사"]) {
    const confirmedClues = {
      brands: [{ value: name, source: "user" }], adCopy: [], urls: [],
      accountName: null, productName: null, productCategory: null, platform: null,
    };
    const queries = await buildQueries(confirmedClues);
    const domainGuesses = queries.domains.filter((domain) => domain.from === "ai").map((domain) => domain.value);
    const officialSiteGuess = await findOfficialSite({ name, domainGuesses });
    console.log(JSON.stringify({ name, domains: queries.domains, domainGuesses, officialSiteGuess,
      method: officialSiteGuess?.method ?? null, siteTitle: officialSiteGuess?.siteTitle ?? null,
      sources: officialSiteGuess?.sources ?? [],
    }, null, 2));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => {
    console.error("공식 사이트 확인 예시를 실행하지 못했어요.");
    process.exitCode = 1;
  });
}
