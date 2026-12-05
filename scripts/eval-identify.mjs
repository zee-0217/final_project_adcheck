import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { median } from "./eval-extract.mjs";

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));
const BASE_URL = "http://localhost:3000";
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4_500_000;
const SOURCE_NAMES = {
  meta_ad_library: "Meta 광고 라이브러리",
  vision_web: "Cloud Vision 웹 검출",
  site_footer: "쇼핑몰 하단 사업자 정보",
  ftc_mail_order: "공정위 통신판매사업자",
};
const COUNT_STATUSES = ["found", "not_found", "skipped", "error"];

class EvaluationError extends Error {}

export function parseArgs(args) {
  if (!args.length) return { limit: null };
  if (args.length !== 2 || args[0] !== "--limit" || !/^[1-9]\d*$/.test(args[1]) ||
      !Number.isSafeInteger(Number(args[1]))) {
    throw new EvaluationError("실행 방법: node scripts/eval-identify.mjs [--limit 양의 정수]");
  }
  return { limit: Number(args[1]) };
}

/** AI 값을 고치지 않고, 모든 단서의 출처를 ai로 확정한다. */
export function buildConfirmedClues(clues) {
  const strings = (values) => Array.isArray(values) && values.every((value) => typeof value === "string");
  const nullable = (value) => value === null || typeof value === "string";
  if (!clues || !Array.isArray(clues.brands) || !clues.brands.every((brand) => typeof brand?.text === "string") ||
      !strings(clues.ad_copy) || !strings(clues.urls) || !nullable(clues.account_name) ||
      !nullable(clues.product_name) || typeof clues.product_category !== "string" || typeof clues.platform_guess !== "string") {
    throw new EvaluationError("추출 응답의 단서 형식이 올바르지 않아요.");
  }
  const item = (value) => value === null ? null : { value, source: "ai" };
  return {
    brands: clues.brands.map((brand) => item(brand.text)),
    adCopy: clues.ad_copy.map(item),
    urls: clues.urls.map(item),
    accountName: item(clues.account_name),
    productName: item(clues.product_name),
    productCategory: item(clues.product_category),
    platform: item(clues.platform_guess),
    aiOriginal: structuredClone(clues),
  };
}

async function requestJson(path, payload, timeoutMs) {
  let body = JSON.stringify(payload);
  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) {
    throw new EvaluationError(`${path}: Base64 변환 후 요청 크기가 전송 한도를 넘어 보내지 않았어요.`);
  }
  try {
    const pending = fetch(`${BASE_URL}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = null;
    const response = await pending;
    let data;
    try { data = await response.json(); } catch (failure) {
      if (["TimeoutError", "AbortError"].includes(failure.name)) throw failure;
      throw new EvaluationError(`${path}: 서버가 JSON이 아닌 응답을 보냈어요 (HTTP ${response.status}).`);
    }
    if (!response.ok || data?.ok !== true) {
      throw new EvaluationError(`${path}: ${typeof data?.error === "string" && data.error
        ? data.error : `요청에 실패했어요 (HTTP ${response.status}).`}`);
    }
    return data;
  } catch (failure) {
    if (failure instanceof EvaluationError) throw failure;
    throw new EvaluationError(["TimeoutError", "AbortError"].includes(failure.name)
      ? `${path}: ${timeoutMs / 1000}초 안에 응답을 받지 못했어요.`
      : `${path}: 로컬 서버에 연결하지 못했어요. localhost:3000의 vercel dev 실행 상태를 확인해 주세요.`);
  } finally {
    body = null;
  }
}

/** 이미지 축소부터 추출·식별 응답 처리까지 측정한다. 이미지 사이의 대기는 제외한다. */
export async function evaluateImage(imagePath) {
  const started = performance.now();
  const record = {
    filename: basename(imagePath), status: "error", candidateCount: 0,
    candidates: [], sources: {}, durationMs: 0, completed: false, error: null,
  };
  let resized = null;
  let imageBase64 = null;
  let payload = null;
  try {
    try {
      // eval-extract.mjs와 동일: 자동 회전, 긴 변 1600px, 확대 없음, 흰 배경, JPEG 품질 85.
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
    imageBase64 = resized.toString("base64");
    resized = null;
    payload = { imageBase64, mimeType: "image/jpeg", platform: "unknown",
      text: { brand: "", adCopy: "", urlOrAccount: "" } };
    const extraction = await requestJson("/api/extract", payload, 30_000);
    payload.imageBase64 = null;
    const confirmedClues = buildConfirmedClues(extraction.clues);
    payload = { confirmedClues, imageBase64, mimeType: "image/jpeg" };
    const { result } = await requestJson("/api/identify", payload, 40_000);
    payload.imageBase64 = null;
    imageBase64 = null;
    if (!result || !["confirmed", "candidates", "none"].includes(result.status) ||
        !Array.isArray(result.candidates) || result.candidates.length > 3 ||
        (result.status === "confirmed" && result.candidates.length !== 1) ||
        (result.status === "candidates" && !result.candidates.length) ||
        (result.status === "none" && result.candidates.length) ||
        !result.candidates.every((candidate) => candidate &&
          (typeof candidate.name === "string" || candidate.name === null) &&
          (typeof candidate.domain === "string" || candidate.domain === null) && Array.isArray(candidate.evidence)) ||
        !Array.isArray(result.sources) || !result.sources.every((source) => source &&
          Object.hasOwn(SOURCE_NAMES, source.source) && COUNT_STATUSES.includes(source.status))) {
      throw new EvaluationError("광고주 식별 응답의 형식이 올바르지 않아요.");
    }
    record.status = result.status;
    record.candidateCount = result.candidates.length;
    record.candidates = result.candidates.map((candidate) => ({
      name: candidate.name, domain: candidate.domain, evidenceCount: candidate.evidence.length,
    }));
    record.sources = Object.fromEntries(result.sources.map((source) => [source.source, source.status]));
    record.completed = result.status === "confirmed" ||
      (result.status === "candidates" && record.candidates.every((candidate) => candidate.evidenceCount >= 1));
  } catch (failure) {
    record.error = failure instanceof EvaluationError ? failure.message : "평가 중 예상하지 못한 오류가 발생했어요.";
  } finally {
    record.durationMs = Math.round(performance.now() - started);
    if (payload) payload.imageBase64 = null;
    imageBase64 = null;
    resized = null;
  }
  return record;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildCsv(results) {
  const rows = [[
    "파일명", "status", "후보 수",
    ...[1, 2, 3].flatMap((rank) => [`${rank}위 이름`, `${rank}위 도메인`, `${rank}위 근거 개수`]),
    ...Object.values(SOURCE_NAMES).map((name) => `${name} status`),
    "걸린 시간(ms)", "실패 이유", "1위 맞음(O/X)", "3위 안에 있음(O/X)", "메모",
  ]];
  for (const result of results) {
    rows.push([
      result.filename, result.status, result.candidateCount,
      ...[0, 1, 2].flatMap((index) => {
        const candidate = result.candidates[index];
        return [candidate?.name, candidate?.domain, candidate?.evidenceCount];
      }),
      ...Object.keys(SOURCE_NAMES).map((source) => result.sources[source]),
      result.durationMs, result.error, "", "", "",
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function timeStamp(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}-${String(date.getUTCMilliseconds()).padStart(3, "0")}`;
}

export async function runEvaluation({
  limit = null,
  imagesDir = join(PROJECT_ROOT, "tests", "images"),
  resultsDir = join(PROJECT_ROOT, "tests", "results"),
  wait = delay, now = () => new Date(), log = console.log,
} = {}) {
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new EvaluationError("--limit에는 1 이상의 정수를 넣어 주세요.");
  }
  let entries;
  try { entries = await readdir(imagesDir, { withFileTypes: true }); } catch {
    throw new EvaluationError("tests/images 폴더를 만들고 PNG, JPG, WEBP 이미지를 넣어 주세요.");
  }
  const files = entries.filter((item) => item.isFile() && IMAGE_EXTENSIONS.has(extname(item.name).toLowerCase()))
    .map((item) => item.name).sort((a, b) => a.localeCompare(b, "ko", { numeric: true }))
    .slice(0, limit ?? undefined);
  if (!files.length) throw new EvaluationError("tests/images에 평가할 PNG, JPG, WEBP 이미지가 없어요.");
  await mkdir(resultsDir, { recursive: true });
  const csvPath = join(resultsDir, `identify-${timeStamp(now())}.csv`);
  const results = [];
  log(`평가 시작: ${files.length}장, 추출·식별을 순서대로 진행하며 이미지 사이에 2초 쉽니다.`);
  for (const [index, filename] of files.entries()) {
    if (index > 0) await wait(2000);
    const result = await evaluateImage(join(imagesDir, filename));
    results.push(result);
    log(`[${index + 1}/${files.length}] ${filename}: ${result.status}, 후보 ${result.candidateCount}개 (${result.durationMs}ms)`);
  }
  const sourceCounts = Object.fromEntries(Object.keys(SOURCE_NAMES)
    .map((source) => [source, Object.fromEntries(COUNT_STATUSES.map((status) => [status, 0]))]));
  for (const result of results) {
    for (const [source, status] of Object.entries(result.sources)) sourceCounts[source][status]++;
  }
  const summary = {
    total: results.length, completedCount: results.filter((result) => result.completed).length,
    sourceCounts, medianDurationMs: median(results.map((result) => result.durationMs)),
  };
  // 이미지·요청 본문·키는 저장하지 않는다. 같은 이름의 기존 평가 CSV도 덮어쓰지 않는다.
  await writeFile(csvPath, buildCsv(results), { encoding: "utf8", flag: "wx" });
  log(`\n완료 기준 충족 ${summary.completedCount}/${summary.total}`);
  for (const [source, counts] of Object.entries(sourceCounts)) {
    log(`${SOURCE_NAMES[source]}: ${COUNT_STATUSES.map((status) => `${status} ${counts[status]}`).join(" / ")}`);
  }
  log(`걸린 시간 중앙값: ${summary.medianDurationMs}ms (이미지 축소·추출·식별 포함, 이미지 사이의 2초 대기는 제외)`);
  for (const result of results.filter((item) => item.error)) log(`실패: ${result.filename} · ${result.error}`);
  log(`CSV: ${csvPath}`);
  return { results, summary, csvPath };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  Promise.resolve().then(() => runEvaluation(parseArgs(process.argv.slice(2)))).catch((failure) => {
    console.error(failure instanceof EvaluationError ? failure.message : "결과를 저장하지 못했어요. 폴더 권한과 저장 공간을 확인해 주세요.");
    process.exitCode = 1;
  });
}
