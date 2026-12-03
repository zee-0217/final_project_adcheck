import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { buildCsv, evaluateImage, median, runEvaluation } from "../scripts/eval-extract.mjs";
import { CATEGORY_LABELS, PLATFORM_LABELS } from "../public/js/labels.js";

const clues = {
  is_ad: true, image_quality: "good", brands: [{ text: "테스트 브랜드", evidence: "text" }],
  ad_copy: [], urls: ["example.com"], account_name: "@account", product_name: "테스트 제품",
  product_category: CATEGORY_LABELS.unknown, platform_guess: PLATFORM_LABELS.unknown, notes: null,
};

async function temporaryDirectory(t) {
  const dir = await mkdtemp(join(tmpdir(), "adcheck-eval-test-"));
  t.after(async () => {
    const target = resolve(dir);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("adcheck-eval-test-")) {
      throw new Error("임시 테스트 폴더의 경계를 확인하지 못했습니다.");
    }
    await rm(target, { recursive: true, force: true });
  });
  return dir;
}

async function createImage(file, width = 200, height = 100) {
  await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(file);
}

test("큰 이미지를 1600px 이하 JPEG로 줄여 보내고 요청·결과 필드를 맞춘다", async (t) => {
  const dir = await temporaryDirectory(t);
  const image = join(dir, "큰 캡처.png");
  await createImage(image, 3200, 1800);
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    request = { url, options, body: JSON.parse(options.body) };
    return Response.json({ ok: true, clues });
  });
  const record = await evaluateImage(image);
  assert.equal(request.url, "http://localhost:3000/api/extract");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers["Content-Type"], "application/json");
  assert.equal(request.body.mimeType, "image/jpeg");
  assert.equal(request.body.platform, "unknown");
  assert.deepEqual(request.body.text, { brand: "", adCopy: "", urlOrAccount: "" });
  const buffer = Buffer.from(request.body.imageBase64, "base64");
  const metadata = await sharp(buffer).metadata();
  assert.equal(metadata.format, "jpeg");
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 900);
  assert.ok(buffer.length <= 4 * 1024 * 1024);
  assert.equal(record.filename, "큰 캡처.png");
  assert.equal(record.success, true);
  assert.equal(record.validationPassed, true);
  assert.deepEqual(record.brands, ["테스트 브랜드"]);
  assert.deepEqual(record.urls, ["example.com"]);
  assert.equal(record.accountName, "@account");
  assert.equal(record.productName, "테스트 제품");
  assert.equal(record.httpStatus, 200);
  assert.equal(record.error, null);
  assert.ok(Number.isInteger(record.durationMs) && record.durationMs >= 0);
  assert.ok(!JSON.stringify(record).includes(request.body.imageBase64));
});

test("작은 이미지는 확대하지 않으며 투명 배경을 흰색으로 만든다", async (t) => {
  const dir = await temporaryDirectory(t);
  const image = join(dir, "small.png");
  await createImage(image);
  let buffer;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    buffer = Buffer.from(JSON.parse(options.body).imageBase64, "base64");
    return Response.json({ ok: true, clues });
  });
  await evaluateImage(image);
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 200);
  assert.equal(info.height, 100);
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255]);
});

test("EXIF 방향을 적용한 뒤 긴 변 기준으로 줄인다", async (t) => {
  const dir = await temporaryDirectory(t);
  const image = join(dir, "rotated.jpg");
  await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "white" } })
    .withMetadata({ orientation: 6 }).jpeg().toFile(image);
  let metadata;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    metadata = await sharp(Buffer.from(JSON.parse(options.body).imageBase64, "base64")).metadata();
    return Response.json({ ok: true, clues });
  });
  await evaluateImage(image);
  assert.equal(metadata.width, 800);
  assert.equal(metadata.height, 1600);
  assert.equal(metadata.orientation, undefined);
});

test("API 성공 여부와 스키마 통과 여부를 별도로 기록한다", async (t) => {
  const dir = await temporaryDirectory(t);
  const image = join(dir, "sample.png");
  await createImage(image);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, clues: { brands: [], account_name: 123 } }));
  const record = await evaluateImage(image);
  assert.equal(record.success, true);
  assert.equal(record.validationPassed, false);
  assert.ok(record.validationErrors.length > 0);
  assert.match(record.error, /응답 형식 오류/);
  assert.equal(record.accountName, null);
});

test("손상된 이미지와 타임아웃도 실패 이유를 기록하며 원본을 출력하지 않는다", async (t) => {
  const dir = await temporaryDirectory(t);
  const broken = join(dir, "broken.png");
  const valid = join(dir, "valid.png");
  await writeFile(broken, "not-image");
  await createImage(valid);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new DOMException("timeout", "TimeoutError"); });
  const brokenResult = await evaluateImage(broken);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(brokenResult.success, false);
  assert.match(brokenResult.error, /이미지/);
  const timedOut = await evaluateImage(valid);
  assert.equal(timedOut.success, false);
  assert.equal(timedOut.validationPassed, false);
  assert.match(timedOut.error, /30초/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("순차 전송·1초 간격·실패 후 계속 진행·KST JSON/CSV 저장·요약을 확인한다", async (t) => {
  const dir = await temporaryDirectory(t);
  const imagesDir = join(dir, "images");
  const resultsDir = join(dir, "results");
  await mkdir(imagesDir);
  for (const name of ["10.png", "2.png", "1.PNG"]) await createImage(join(imagesDir, name));
  await writeFile(join(imagesDir, "ignored.txt"), "not an image");
  const events = [];
  let active = 0, maxActive = 0, calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    const index = calls;
    events.push(`post:${index}`);
    maxActive = Math.max(maxActive, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    if (index === 2) return Response.json({ ok: false, error: "잠시 후 다시 시도해 주세요." }, { status: 502 });
    return Response.json({ ok: true, clues: index === 3 ? {} : clues });
  });
  const logs = [];
  const { report, jsonPath, csvPath } = await runEvaluation({
    imagesDir, resultsDir,
    wait: async (ms) => { events.push(`wait:${ms}`); },
    now: () => new Date("2026-12-01T12:34:56.789Z"),
    log: (line) => logs.push(line),
  });
  assert.equal(maxActive, 1);
  assert.deepEqual(events, ["post:1", "wait:1000", "post:2", "wait:1000", "post:3"]);
  assert.deepEqual(report.results.map((item) => item.filename), ["1.PNG", "2.png", "10.png"]);
  assert.equal(report.summary.total, 3);
  assert.equal(report.summary.targetCount, 20);
  assert.equal(report.summary.successCount, 2);
  assert.equal(report.summary.validationPassedCount, 1);
  assert.equal(report.summary.failures.length, 2);
  assert.equal(report.summary.medianDurationMs, median(report.results.map((item) => item.durationMs)));
  assert.equal(report.startedAt, "2026-12-01T21:34:56.789+09:00");
  assert.equal(basename(jsonPath), "20261201-213456-789.json");
  assert.equal(basename(csvPath), "20261201-213456-789.csv");
  assert.deepEqual(JSON.parse(await readFile(jsonPath, "utf8")), report);
  const csv = await readFile(csvPath, "utf8");
  assert.equal(csv[0], "\uFEFF");
  assert.ok(csv.endsWith(',"","",""\r\n'));
  assert.ok(logs.some((line) => line.includes("형식 통과 1/20")));
  assert.ok(logs.some((line) => line.includes("실제 평가: 3장 중 1장")));
  assert.ok(logs.some((line) => line.includes("2.png") && line.includes("잠시 후")));
});

test("CSV는 인용·줄바꿈·한국어를 보존하고 마지막 세 열은 비워 둔다", () => {
  const csv = buildCsv([{
    filename: '캡처, "인용".png', success: true, validationPassed: true, durationMs: 123,
    brands: ["=SUM(1,2)"], urls: ["example.com"], accountName: "@account", productName: '첫 줄\n"둘째 줄"', error: null,
  }]);
  assert.ok(csv.includes('"브랜드 맞음(O/X)","없는 값 지어냄(O/X)","메모"'));
  assert.ok(csv.includes('"캡처, ""인용"".png"'));
  assert.ok(csv.includes('"첫 줄\n""둘째 줄"""'));
  assert.ok(csv.includes('"\'=SUM(1,2)"'));
  assert.ok(csv.includes('"\'@account"'));
  assert.ok(csv.endsWith(',"","",""\r\n'));
});

test("이미지가 없으면 외부 요청 없이 안내한다", async (t) => {
  const dir = await temporaryDirectory(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("호출하면 안 됨"); });
  await assert.rejects(runEvaluation({ imagesDir: dir, resultsDir: join(dir, "results") }), /이미지가 없어요/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("중앙값은 홀수·짝수 개수에서 정확하며 입력 배열을 바꾸지 않는다", () => {
  const values = [9, 1, 5];
  assert.equal(median(values), 5);
  assert.deepEqual(values, [9, 1, 5]);
  assert.equal(median([1, 5]), 3);
  assert.equal(median([]), null);
});
