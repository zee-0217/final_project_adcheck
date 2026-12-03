import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { validateExtraction } from "../lib/extract-schema.js";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const ENDPOINT = "http://localhost:3000/api/extract";
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4_500_000;
const TARGET_COUNT = 20;

class EvaluationError extends Error {}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function kstTime(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return {
    stamp: `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}-${ms}`,
    iso: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${ms}+09:00`,
  };
}

function csvCell(value) {
  let text = String(value ?? "");
  // 추출값을 스프레드시트 수식으로 실행하지 않도록 텍스트로 취급한다. JSON에는 원문을 보존한다.
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildCsv(results) {
  const rows = [[
    "파일명", "성공", "형식 검사 통과", "걸린 시간(ms)", "브랜드", "URL", "계정명", "제품명", "실패 이유",
    "브랜드 맞음(O/X)", "없는 값 지어냄(O/X)", "메모",
  ]];
  for (const result of results) {
    rows.push([
      result.filename, result.success ? "O" : "X", result.validationPassed ? "O" : "X", result.durationMs,
      result.brands.join(" | "), result.urls.join(" | "), result.accountName, result.productName, result.error,
      "", "", "",
    ]);
  }
  // Excel에서 한국어를 읽을 수 있도록 UTF-8 BOM과 CRLF를 사용한다.
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** durationMs는 이미지 축소 시작부터 HTTP 응답의 형식 검사까지 걸린 시간이다. */
export async function evaluateImage(imagePath) {
  const started = performance.now();
  const record = {
    filename: basename(imagePath),
    success: false,
    validationPassed: false,
    durationMs: 0,
    brands: [],
    urls: [],
    accountName: null,
    productName: null,
    httpStatus: null,
    error: null,
    validationErrors: [],
  };
  let resized;
  let payload;
  try {
    try {
      // 브라우저와 같은 치수·품질 기준: 확대하지 않고, 투명 배경은 흰색으로 처리한다.
      // https://sharp.pixelplumbing.com/api-resize/
      resized = await sharp(imagePath)
        .autoOrient()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      throw new EvaluationError("이미지를 읽거나 줄이지 못했어요. 파일 형식과 손상 여부를 확인해 주세요.");
    }
    if (resized.length > MAX_IMAGE_BYTES) {
      throw new EvaluationError("이미지를 줄인 뒤에도 4MB를 넘어서 보내지 않았어요.");
    }
    payload = {
      imageBase64: resized.toString("base64"),
      mimeType: "image/jpeg",
      platform: "unknown",
      text: { brand: "", adCopy: "", urlOrAccount: "" },
    };
    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) {
      throw new EvaluationError("Base64 변환 후 요청 크기가 전송 한도를 넘어 보내지 않았어요.");
    }

    let response;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (failure) {
      throw new EvaluationError(failure.name === "TimeoutError" || failure.name === "AbortError"
        ? "30초 안에 응답을 받지 못했어요."
        : "로컬 서버에 연결하지 못했어요. localhost:3000의 vercel dev 실행 상태를 확인해 주세요.");
    }
    record.httpStatus = response.status;
    let result;
    try {
      result = await response.json();
    } catch (failure) {
      throw new EvaluationError(failure.name === "TimeoutError" || failure.name === "AbortError"
        ? "30초 안에 응답을 받지 못했어요."
        : `서버가 JSON이 아닌 응답을 보냈어요 (HTTP ${response.status}).`);
    }

    record.success = response.ok && result?.ok === true;
    if (result && Object.hasOwn(result, "clues")) {
      const validation = validateExtraction(result.clues);
      record.validationPassed = validation.ok;
      record.validationErrors = validation.ok ? [] : validation.errors;
      const clues = result.clues;
      record.brands = Array.isArray(clues?.brands)
        ? clues.brands.filter((brand) => typeof brand?.text === "string").map((brand) => brand.text) : [];
      record.urls = Array.isArray(clues?.urls) ? clues.urls.filter((url) => typeof url === "string") : [];
      record.accountName = typeof clues?.account_name === "string" ? clues.account_name : null;
      record.productName = typeof clues?.product_name === "string" ? clues.product_name : null;
    }
    if (!record.success) {
      record.error = typeof result?.error === "string" && result.error
        ? result.error : `추출 요청에 실패했어요 (HTTP ${response.status}).`;
    } else if (!record.validationPassed) {
      record.error = record.validationErrors.length
        ? `응답 형식 오류: ${record.validationErrors.join("; ")}` : "응답에 clues가 없어요.";
    }
  } catch (failure) {
    record.error = failure instanceof EvaluationError ? failure.message : "평가 중 예상하지 못한 오류가 발생했어요.";
  } finally {
    record.durationMs = Math.round(performance.now() - started);
    if (payload) payload.imageBase64 = null;
    resized = null;
  }
  return record;
}

export async function runEvaluation({
  imagesDir = join(PROJECT_ROOT, "tests", "images"),
  resultsDir = join(PROJECT_ROOT, "tests", "results"),
  wait = delay,
  now = () => new Date(),
  log = console.log,
} = {}) {
  let entries;
  try {
    entries = await readdir(imagesDir, { withFileTypes: true });
  } catch {
    throw new EvaluationError("tests/images 폴더를 만들고 PNG, JPG, WEBP 이미지를 넣어 주세요.");
  }
  const files = entries.filter((item) => item.isFile() && IMAGE_EXTENSIONS.has(extname(item.name).toLowerCase()))
    .map((item) => item.name).sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
  if (!files.length) throw new EvaluationError("tests/images에 평가할 PNG, JPG, WEBP 이미지가 없어요.");
  await mkdir(resultsDir, { recursive: true });
  const started = kstTime(now());
  log(`평가 시작: ${files.length}장, 순서대로 전송하며 각 평가 사이에 1초 쉽니다.`);
  const results = [];
  for (const [index, filename] of files.entries()) {
    if (index > 0) await wait(1000);
    const result = await evaluateImage(join(imagesDir, filename));
    results.push(result);
    log(`[${index + 1}/${files.length}] ${filename}: ${result.success && result.validationPassed ? "통과" : "실패"} (${result.durationMs}ms)`);
  }

  const failures = results.filter((item) => !item.success || !item.validationPassed)
    .map(({ filename, error }) => ({ filename, reason: error ?? "형식 검사를 통과하지 못했어요." }));
  const summary = {
    targetCount: TARGET_COUNT,
    total: results.length,
    successCount: results.filter((item) => item.success).length,
    validationPassedCount: results.filter((item) => item.validationPassed).length,
    medianDurationMs: median(results.map((item) => item.durationMs)),
    failures,
  };
  const report = {
    startedAt: started.iso,
    finishedAt: kstTime(now()).iso,
    timezone: "Asia/Seoul",
    durationIncludes: "이미지 축소, HTTP 요청, 응답 형식 검사 (요청 사이의 1초 대기는 제외)",
    summary,
    results,
  };
  const jsonPath = join(resultsDir, `${started.stamp}.json`);
  const csvPath = join(resultsDir, `${started.stamp}.csv`);
  // 원본과 축소본은 저장하지 않으며 기존 평가 파일도 덮어쓰지 않는다.
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  await writeFile(csvPath, buildCsv(results), { encoding: "utf8", flag: "wx" });

  log(`\n형식 통과 ${summary.validationPassedCount}/${TARGET_COUNT}`);
  if (results.length !== TARGET_COUNT) {
    log(`실제 평가: ${results.length}장 중 ${summary.validationPassedCount}장 형식 통과 (기준 ${TARGET_COUNT}장과 수가 다릅니다).`);
  }
  log(`걸린 시간 중앙값: ${summary.medianDurationMs}ms`);
  if (failures.length) {
    log("실패한 파일과 이유:");
    for (const failure of failures) log(`- ${failure.filename}: ${failure.reason}`);
  } else {
    log("실패한 파일: 없음");
  }
  log(`JSON: ${jsonPath}`);
  log(`CSV: ${csvPath}`);
  return { report, jsonPath, csvPath };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runEvaluation().catch((failure) => {
    console.error(failure instanceof EvaluationError ? failure.message : "결과를 저장하지 못했어요. 폴더 권한과 저장 공간을 확인해 주세요.");
    process.exitCode = 1;
  });
}
