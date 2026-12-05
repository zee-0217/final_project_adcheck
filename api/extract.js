import { GoogleGenAI } from "@google/genai";
import { EXTRACTION_SCHEMA, SYSTEM_PROMPT, validateExtraction } from "../lib/extract-schema.js";
import { PLATFORM_LABELS } from "../public/js/labels.js";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const BUSY_RETRY_DELAYS_MS = [2000, 4000];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export default async function handler(req, res) {
  let attempts = 0;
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
        // 재시도 횟수와 대기는 아래에서만 관리한다.
        retryOptions: { attempts: 1 },
      },
    });

    async function tryModel(modelName) {
      attempts++;
      let response;
      try {
        response = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: SYSTEM_PROMPT,
            responseMimeType: "application/json",
            responseSchema: EXTRACTION_SCHEMA,
            temperature: 0,
          },
        });
      } catch (error) {
        const code = Number(error?.status);
        console.log({ status: Number.isInteger(code) && code >= 100 && code <= 599 ? code : null, attempts, model: modelName });
        throw error;
      }
      console.log({ status: 200, attempts, model: modelName });
      try {
        const clues = JSON.parse(response.text);
        if (validateExtraction(clues).ok) return clues;
      } catch {
        // JSON·형식 오류는 null로 구분하며, 응답 원문은 기록하지 않는다.
      }
      return null;
    }

    let busyRetries = 0;
    let regularRetries = 0;
    while (true) {
      try {
        const clues = await tryModel(model);
        if (clues) return res.status(200).json({ ok: true, clues });
      } catch (error) {
        const code = Number(error?.status);
        if (code === 503 || code === 429) {
          if (busyRetries >= BUSY_RETRY_DELAYS_MS.length) break;
          await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_DELAYS_MS[busyRetries++]));
          continue;
        }
      }
      // 형식 검사 실패와 기타 오류에 대한 기존 1회 재시도는 별도로 유지한다.
      if (regularRetries >= 1) break;
      regularRetries++;
    }

    const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim();
    if (fallbackModel) {
      try {
        const clues = await tryModel(fallbackModel);
        if (clues) return res.status(200).json({ ok: true, clues });
      } catch {
        // 보조 모델은 오류 종류와 관계없이 한 번만 호출한다.
      }
    }
    return res.status(503).json({ ok: false, error: "지금 AI 서버가 붐벼요. 잠시 후 다시 시도해 주세요." });
  } catch {
    return res.status(500).json({ ok: false, error: "분석 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요." });
  } finally {
    // 원본은 파일·DB·캐시에 저장하지 않고 요청 처리가 끝나면 참조를 해제한다.
    parts.length = 0;
    req.body = undefined;
    if (attempts === 0) console.log({ status: res.statusCode, attempts, model: null });
  }
}
