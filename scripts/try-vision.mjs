import fs from "node:fs/promises";
import sharp from "sharp";
import { detectWeb } from "../lib/vision.js";

const filePath = process.argv[2];
if (!filePath || process.argv.length !== 3) {
  console.error('사용법: node --env-file=.env scripts/try-vision.mjs "이미지경로"');
  process.exitCode = 1;
} else {
  let original = null;
  let image = null;
  let imageBase64 = null;
  try {
    original = await fs.readFile(filePath);
    const metadata = await sharp(original).metadata();
    if (!metadata.width || !metadata.height) throw new Error("invalid image");
    image = Math.max(metadata.width, metadata.height) > 1600
      ? await sharp(original).rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer()
      : original;
    imageBase64 = image.toString("base64");
    const result = await detectWeb({ imageBase64 });
    console.log(JSON.stringify(result, null, 2));
    if (result.status === "error") process.exitCode = 1;
  } catch (error) {
    console.error(error?.code === "ENOENT" ? "이미지 파일을 찾을 수 없어요. 경로를 확인해 주세요."
      : "이미지를 읽거나 웹 검출을 실행하지 못했어요. 이미지 파일과 실행 환경을 확인해 주세요.");
    process.exitCode = 1;
  } finally {
    original = null;
    image = null;
    imageBase64 = null;
  }
}
