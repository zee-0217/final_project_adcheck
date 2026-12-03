import { GoogleGenAI } from "@google/genai";
import { EXTRACTION_SCHEMA, SYSTEM_PROMPT, validateExtraction } from "../lib/extract-schema.js";
import { PLATFORM_LABELS } from "../public/js/labels.js";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export default async function handler(req, res) {
  const started = Date.now();
  let success = false;
  const parts = [];
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ ok: false, error: "POST 요청만 사용할 수 있어요." });
    }

    let body = req.body;
    if (typeof body === "string" || Buffer.isBuffer(body)) {
      try {
        body = JSON.parse(body.toString());
      } catch {
        return res.status(400).json({ ok: false, error: "요청을 JSON 형식으로 보내 주세요." });
      }
    }

    if (!isObject(body) || !isObject(body.text) || typeof body.platform !== "string" ||
        !(body.imageBase64 === null || typeof body.imageBase64 === "string") ||
        !(body.mimeType === null || typeof body.mimeType === "string")) {
      return res.status(400).json({ ok: false, error: "이미지와 입력 문구의 요청 형식을 확인해 주세요." });
    }

    const text = {};
    for (const key of ["brand", "adCopy", "urlOrAccount"]) {
      const value = body.text[key];
      if (value !== undefined && value !== null && typeof value !== "string") {
        return res.status(400).json({ ok: false, error: "브랜드, 광고 문구, URL·계정명은 글자로 입력해 주세요." });
      }
      text[key] = value ?? "";
    }

    const imageBase64 = body.imageBase64?.trim() ?? "";
    if (!imageBase64 && !Object.values(text).some((value) => value.trim())) {
      return res.status(400).json({ ok: false, error: "광고 이미지나 기억나는 내용을 하나 이상 입력해 주세요." });
    }

    if (imageBase64) {
      // 디코딩 전 길이도 확인해 불필요한 대용량 처리를 피한다.
      if (imageBase64.length > MAX_BASE64_LENGTH) {
        return res.status(413).json({ ok: false, error: "이미지는 4MB 이하로 줄여서 보내 주세요." });
      }
      if (imageBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
        return res.status(400).json({ ok: false, error: "이미지 데이터의 Base64 형식이 올바르지 않아요." });
      }
      if (Buffer.byteLength(imageBase64, "base64") > MAX_IMAGE_BYTES) {
        return res.status(413).json({ ok: false, error: "이미지는 4MB 이하로 줄여서 보내 주세요." });
      }
      if (!IMAGE_TYPES.has(body.mimeType)) {
        return res.status(400).json({ ok: false, error: "PNG, JPG, WEBP 이미지만 사용할 수 있어요." });
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL;
    if (!apiKey?.trim() || !model?.trim()) {
      return res.status(500).json({ ok: false, error: "분석 서비스 설정이 완료되지 않았어요. 관리자에게 문의해 주세요." });
    }

    if (imageBase64) {
      parts.push({ inlineData: { data: imageBase64, mimeType: body.mimeType } });
    }
    const platform = Object.hasOwn(PLATFORM_LABELS, body.platform)
      ? PLATFORM_LABELS[body.platform]
      : body.platform;
    parts.push({ text: JSON.stringify({ platform, text }) });

    const ai = new GoogleGenAI({
      vertexai: false,
      apiKey,
      httpOptions: {
        timeout: 20_000,
        // 재시도는 아래에서만 관리한다. SDK 자체 재시도로 2회를 넘기지 않는다.
        retryOptions: { attempts: 1 },
      },
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: SYSTEM_PROMPT,
            responseMimeType: "application/json",
            responseSchema: EXTRACTION_SCHEMA,
            temperature: 0,
          },
        });
        const clues = JSON.parse(response.text);
        if (validateExtraction(clues).ok) {
          success = true;
          return res.status(200).json({ ok: true, clues });
        }
      } catch {
        // 응답 파싱·통신 오류도 한 번만 재시도한다. 원문과 오류 객체는 로그에 남기지 않는다.
      }
    }

    return res.status(502).json({ ok: false, error: "광고 단서를 읽지 못했어요. 잠시 후 다시 시도해 주세요." });
  } catch {
    return res.status(500).json({ ok: false, error: "분석 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요." });
  } finally {
    // 원본은 파일·DB·캐시에 저장하지 않고 요청 처리가 끝나면 참조를 해제한다.
    parts.length = 0;
    req.body = undefined;
    console.log({ elapsedMs: Date.now() - started, success });
  }
}
