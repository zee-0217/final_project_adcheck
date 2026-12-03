import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

async function main() {
  const imagePath = process.argv[2];
  if (!imagePath || process.argv.length !== 3) {
    throw new Error('사용법: node scripts/try-extract.mjs "이미지경로"');
  }
  const mimeType = MIME_TYPES[extname(imagePath).toLowerCase()];
  if (!mimeType) throw new Error("PNG, JPG, WEBP 이미지 경로를 지정해 주세요.");

  const info = await stat(imagePath);
  if (!info.isFile()) throw new Error("이미지 파일 경로를 지정해 주세요.");
  if (info.size > MAX_IMAGE_BYTES) throw new Error("이미지를 4MB 이하로 줄여 주세요.");
  const image = await readFile(imagePath);
  if (!image.length) throw new Error("비어 있는 파일이에요. 이미지 파일을 지정해 주세요.");
  if (image.length > MAX_IMAGE_BYTES) throw new Error("이미지를 4MB 이하로 줄여 주세요.");

  let response;
  try {
    response = await fetch("http://localhost:3000/api/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: image.toString("base64"),
        mimeType,
        platform: "unknown",
        text: { brand: "", adCopy: "", urlOrAccount: "" },
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error("로컬 서버에 연결하지 못했거나 응답 시간이 초과됐어요. vercel dev 실행 상태를 확인해 주세요.");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(`서버가 JSON 응답을 보내지 않았어요 (HTTP ${response.status}). 서버 상태와 요청 크기를 확인해 주세요.`);
  }
  console.log(JSON.stringify(result, null, 2));
  if (!response.ok || result?.ok !== true) process.exitCode = 1;
}

main().catch((error) => {
  // 파일 내용, Base64, API 키는 출력하지 않는다.
  console.error(error.code === "ENOENT" ? "이미지 파일을 찾을 수 없어요. 경로를 확인해 주세요." : error.message);
  process.exitCode = 1;
});
