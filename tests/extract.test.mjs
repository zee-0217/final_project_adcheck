import assert from "node:assert/strict";
import test from "node:test";
import handler from "../api/extract.js";
import { EXTRACTION_SCHEMA, SYSTEM_PROMPT } from "../lib/extract-schema.js";
import { CATEGORY_LABELS, PLATFORM_LABELS } from "../public/js/labels.js";

const clues = {
  is_ad: false,
  image_quality: "no_image",
  brands: [],
  ad_copy: [],
  urls: [],
  account_name: null,
  product_name: null,
  product_category: CATEGORY_LABELS.unknown,
  platform_guess: PLATFORM_LABELS.unknown,
  notes: null,
};

function requestBody(changes = {}) {
  return {
    imageBase64: null,
    mimeType: null,
    platform: "unknown",
    text: { brand: "테스트 브랜드", adCopy: "", urlOrAccount: "" },
    ...changes,
  };
}

function setup(t, replies = [JSON.stringify(clues)]) {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = "test-only-key";
  process.env.GEMINI_MODEL = "test-only-model";
  t.after(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  });

  const logs = t.mock.method(console, "log", () => {});
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    const reply = replies[requests.length - 1];
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    if (reply === undefined) throw new Error("예상하지 않은 추가 요청");
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: reply }] }, finishReason: "STOP" }],
    });
  });

  async function invoke(body, method = "POST") {
    const req = { method, body };
    const res = {
      headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; },
    };
    const previousLogs = logs.mock.callCount();
    await handler(req, res);
    assert.equal(req.body, undefined);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.equal(logs.mock.callCount(), previousLogs + 1);
    const [log] = logs.mock.calls.at(-1).arguments;
    assert.deepEqual(Object.keys(log).sort(), ["elapsedMs", "success"]);
    assert.ok(Number.isInteger(log.elapsedMs) && log.elapsedMs >= 0);
    assert.equal(log.success, res.body.ok);
    if (!res.body.ok) assert.match(res.body.error, /[가-힣]/);
    return res;
  }

  return { invoke, requests };
}

test("POST 외 요청은 405이며 Gemini를 호출하지 않는다", async (t) => {
  const { invoke, requests } = setup(t);
  const res = await invoke(undefined, "GET");
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST");
  assert.equal(requests.length, 0);
});

test("잘못된 JSON·본문 자료형·빈 입력은 400이다", async (t) => {
  const { invoke, requests } = setup(t);
  const invalidBodies = [
    "{broken", null, [], {},
    requestBody({ platform: 3 }),
    requestBody({ text: null }),
    requestBody({ text: { brand: {} } }),
    requestBody({ imageBase64: 3 }),
    requestBody({ mimeType: false }),
    requestBody({ text: { brand: " ", adCopy: "\n", urlOrAccount: "\t" } }),
    requestBody({ platform: "google", text: {} }),
    requestBody({ imageBase64: "   ", text: {} }),
  ];
  for (const body of invalidBodies) assert.equal((await invoke(body)).statusCode, 400);
  assert.equal(requests.length, 0);
});

test("잘못된 Base64와 이미지 MIME 형식을 거부한다", async (t) => {
  const { invoke, requests } = setup(t);
  for (const imageBase64 of ["invalid!", "data:image/png;base64,YQ==", "===A", "YQ="]) {
    assert.equal((await invoke(requestBody({ imageBase64, mimeType: "image/png" }))).statusCode, 400);
  }
  for (const mimeType of [null, "image/gif", "text/plain"]) {
    assert.equal((await invoke(requestBody({ imageBase64: "YQ==", mimeType }))).statusCode, 400);
  }
  assert.equal(requests.length, 0);
});

test("4MB 초과는 디코딩 크기로 검사한다 (인코딩 길이가 같은 경계 포함)", async (t) => {
  const { invoke, requests } = setup(t);
  const max = 4 * 1024 * 1024;
  const exact = Buffer.alloc(max).toString("base64");
  const justOver = Buffer.alloc(max + 1).toString("base64");
  assert.equal(exact.length, justOver.length);
  for (const imageBase64 of [justOver, Buffer.alloc(max + 3).toString("base64")]) {
    assert.equal((await invoke(requestBody({ imageBase64, mimeType: "image/png" }))).statusCode, 413);
  }
  assert.equal(requests.length, 0);
  assert.equal((await invoke(requestBody({ imageBase64: exact, mimeType: "image/png" }))).statusCode, 200);
  assert.equal(requests.length, 1);
});

test("텍스트 요청에 스키마·지시문·temperature 0을 적용하고 이미지는 보내지 않는다", async (t) => {
  const { invoke, requests } = setup(t);
  const text = { brand: "  원문 브랜드  ", adCopy: "원문 문구", urlOrAccount: "@original" };
  const res = await invoke(JSON.stringify(requestBody({ platform: "google", text })));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, clues });
  assert.equal(requests.length, 1);
  const payload = requests[0].body;
  assert.ok(requests[0].url.includes("test-only-model"));
  assert.equal(payload.generationConfig.temperature, 0);
  assert.equal(payload.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(payload.generationConfig.responseSchema, EXTRACTION_SCHEMA);
  assert.equal(payload.systemInstruction.parts[0].text, SYSTEM_PROMPT);
  assert.equal(payload.contents[0].parts.length, 1);
  assert.deepEqual(JSON.parse(payload.contents[0].parts[0].text), { platform: PLATFORM_LABELS.google, text });
});

test("이미지와 사용자 텍스트를 함께 전달한다", async (t) => {
  const { invoke, requests } = setup(t);
  const body = requestBody({ imageBase64: "YQ==", mimeType: "image/webp", platform: "naver" });
  assert.equal((await invoke(body)).statusCode, 200);
  const parts = requests[0].body.contents[0].parts;
  assert.deepEqual(parts[0].inlineData, { data: "YQ==", mimeType: "image/webp" });
  assert.deepEqual(JSON.parse(parts[1].text), { platform: PLATFORM_LABELS.naver, text: body.text });
});

for (const [name, first] of [
  ["잘못된 JSON", "not-json"],
  ["스키마 불일치", JSON.stringify({ ...clues, ad_copy: Array(6).fill("문구") })],
  ["통신 오류", new Error("test-only failure")],
]) {
  test(`${name} 다음 한 번의 재시도로 성공한다`, async (t) => {
    const { invoke, requests } = setup(t, [first, JSON.stringify(clues)]);
    assert.equal((await invoke(requestBody())).statusCode, 200);
    assert.equal(requests.length, 2);
  });
}

test("응답이 계속 잘못되면 총 두 번만 호출하고 502를 반환한다", async (t) => {
  const { invoke, requests } = setup(t, ["{}", "not-json"]);
  const res = await invoke(requestBody());
  assert.equal(res.statusCode, 502);
  assert.deepEqual(Object.keys(res.body).sort(), ["error", "ok"]);
  assert.equal(requests.length, 2);
});

test("SDK 자동 재시도가 더해지지 않고 외부 오류 내용도 노출하지 않는다", async (t) => {
  const upstreamError = () => Response.json({ error: { code: 503, message: "test-only-secret" } }, { status: 503 });
  const { invoke, requests } = setup(t, [upstreamError(), upstreamError()]);
  const res = await invoke(requestBody());
  assert.equal(res.statusCode, 502);
  assert.equal(requests.length, 2);
  assert.ok(!res.body.error.includes("test-only-secret"));
});

test("환경변수 누락은 500이며 외부 요청을 보내지 않는다", async (t) => {
  const { invoke, requests } = setup(t);
  delete process.env.GEMINI_API_KEY;
  assert.equal((await invoke(requestBody())).statusCode, 500);
  process.env.GEMINI_API_KEY = "test-only-key";
  delete process.env.GEMINI_MODEL;
  assert.equal((await invoke(requestBody())).statusCode, 500);
  assert.equal(requests.length, 0);
});
