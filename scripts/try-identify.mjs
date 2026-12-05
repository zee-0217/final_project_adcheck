import fs from "node:fs/promises";
import { extname } from "node:path";

const args = process.argv.slice(2);
const MIME_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const RESULT_LABELS = { confirmed: "확인됨", candidates: "후보", none: "찾지 못함" };
const GRADE_LABELS = { confirmed: "확인됨", estimated: "추정" };
const STATUS_LABELS = { found: "찾음", not_found: "없음", skipped: "건너뜀", error: "오류", link_only: "링크만" };
const SOURCE_LABELS = { ftc_mail_order: "공정위", site_footer: "쇼핑몰 하단", meta_ad_library: "Meta 광고 라이브러리", vision_web: "Cloud Vision" };

if (args.length < 1 || args.length > 2) {
  console.error('사용법: node scripts/try-identify.mjs "단서JSON경로" ["이미지경로"]');
  process.exitCode = 1;
} else {
  let imageBase64 = null;
  let payload = null;
  try {
    const input = JSON.parse(await fs.readFile(args[0], "utf8"));
    const confirmedClues = input?.confirmedClues ?? input;
    let mimeType = null;
    if (args[1]) {
      mimeType = MIME_TYPES[extname(args[1]).toLowerCase()];
      if (!mimeType) throw new Error("unsupported image");
      const bytes = await fs.readFile(args[1]);
      if (bytes.length > 4 * 1024 * 1024) throw new Error("image too large");
      imageBase64 = bytes.toString("base64");
    }
    payload = { confirmedClues, imageBase64, mimeType };
    const response = await fetch("http://localhost:3000/api/identify", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json();
    if (!response.ok || data?.ok !== true) {
      console.error(typeof data?.error === "string" ? data.error : `광고주 식별 요청에 실패했어요. HTTP 상태 ${response.status}예요.`);
      process.exitCode = 1;
    } else {
      const result = data.result;
      console.log(`식별 결과: ${RESULT_LABELS[result.status] ?? result.status} (${result.status})`);
      for (const [index, candidate] of result.candidates.entries()) {
        console.log(`\n후보 ${index + 1}: ${candidate.name ?? candidate.domain ?? candidate.key}`);
        console.log(`  점수: ${candidate.score}점 · ${GRADE_LABELS[candidate.grade] ?? candidate.grade}`);
        if (candidate.domain) console.log(`  도메인: ${candidate.domain}`);
        for (const evidence of candidate.evidence) {
          console.log(`  - ${evidence.text} (+${evidence.points}점)`);
          if (evidence.url) console.log(`    출처: ${evidence.url}`);
        }
      }
      console.log("\n출처별 상태:");
      for (const source of result.sources) {
        console.log(`  ${SOURCE_LABELS[source.source] ?? source.source}: ${STATUS_LABELS[source.status] ?? source.status} (${source.status})`);
        if (source.message) console.log(`    ${source.message}`);
      }
      console.log("\n직접 확인 링크:");
      for (const link of result.links) console.log(`  ${link.label}: ${link.url}`);
    }
  } catch (error) {
    console.error(error?.code === "ENOENT" ? "입력 파일을 찾을 수 없어요. 경로를 확인해 주세요."
      : error?.message === "image too large" ? "이미지는 4MB 이하로 줄여 주세요."
        : error?.message === "unsupported image" ? "PNG, JPG, WEBP 이미지를 선택해 주세요."
          : ["TimeoutError", "AbortError"].includes(error?.name) ? "60초 안에 응답을 받지 못했어요. 다시 시도해 주세요."
            : "요청을 완료하지 못했어요. JSON 파일과 localhost:3000 서버 실행 상태를 확인해 주세요.");
    process.exitCode = 1;
  } finally {
    if (payload) payload.imageBase64 = null;
    payload = null;
    imageBase64 = null;
  }
}
