import { resizeImage, ResizeError } from "./resize.js";

const MAX_REQUEST_BYTES = 4_500_000;
const REQUEST_TIMEOUT_MS = 30_000;

export class ExtractionError extends Error {
  constructor(message, code = "request") {
    super(message);
    this.name = "ExtractionError";
    this.code = code;
  }
}

function readBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = reader.onabort = () => reject(new ExtractionError("이미지를 읽지 못했어요. 다시 골라 주세요."));
    reader.readAsDataURL(blob);
  });
}

/** upload.js의 getInput() 결과를 추출 API의 요청 본문으로 변환해 보낸다. */
export async function extractClues(input) {
  let resized;
  if (input.image) {
    try {
      resized = await resizeImage(input.image);
    } catch (failure) {
      throw new ExtractionError(failure instanceof ResizeError
        ? failure.message : "이미지를 줄이지 못했어요. 다시 골라 주세요.");
    }
  }
  const payload = {
    imageBase64: resized ? await readBase64(resized) : null,
    mimeType: resized ? "image/jpeg" : null,
    platform: input.platform,
    text: input.text,
  };
  const controller = new AbortController();
  let timer;
  try {
    const body = JSON.stringify(payload);
    if (new Blob([body]).size > MAX_REQUEST_BYTES) {
      throw new ExtractionError("입력 내용이 커서 전송할 수 없어요. 이미지나 문구의 크기를 줄여 주세요.");
    }
    timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const response = await fetch("/api/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: controller.signal,
    });
    let result;
    try {
      result = await response.json();
    } catch {
      if (controller.signal.aborted) throw new Error();
      throw new ExtractionError(response.status === 413
        ? "이미지가 커서 전송할 수 없어요. 광고 부분을 더 잘라 다시 올려 주세요."
        : "분석 서비스의 응답을 읽지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
    if (!response.ok || result?.ok !== true) {
      throw new ExtractionError(typeof result?.error === "string" && result.error
        ? result.error : "광고 단서를 읽지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
    if (!result.clues || typeof result.clues !== "object" || Array.isArray(result.clues)) {
      throw new ExtractionError("분석 결과의 형식이 올바르지 않아요. 다시 시도해 주세요.");
    }
    return result.clues;
  } catch (failure) {
    if (controller.signal.aborted) {
      throw new ExtractionError("30초 안에 응답을 받지 못했어요. 다시 시도해 주세요.", "timeout");
    }
    if (failure instanceof ExtractionError) throw failure;
    throw new ExtractionError("분석 서비스에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  } finally {
    clearTimeout(timer);
    payload.imageBase64 = null;
    resized = null;
  }
}
