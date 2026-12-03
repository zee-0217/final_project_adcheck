import assert from "node:assert/strict";
import test from "node:test";
import { extractClues, ExtractionError } from "../public/js/api.js";

const clues = { is_ad: false, image_quality: "no_image" };
function input() {
  return { image: null, platform: "naver", text: { brand: " 원문 ", adCopy: "광고 문구", urlOrAccount: "@account" } };
}

test("텍스트 요청의 본문과 경로를 맞추고 원문 입력을 바꾸지 않는다", async (t) => {
  const values = input();
  const before = structuredClone(values);
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    request = { url, ...options };
    return Response.json({ ok: true, clues });
  });
  assert.deepEqual(await extractClues(values), clues);
  assert.equal(request.url, "/api/extract");
  assert.equal(request.method, "POST");
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.ok(request.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(request.body), {
    imageBase64: null, mimeType: null, platform: values.platform, text: values.text,
  });
  assert.deepEqual(values, before);
});

for (const status of [400, 413, 500, 502]) {
  test(`HTTP ${status} 응답의 한국어 오류를 그대로 전달한다`, async (t) => {
    const message = "서버가 보낸 한국어 오류예요.";
    t.mock.method(globalThis, "fetch", async () => Response.json({ ok: false, error: message }, { status }));
    const values = input();
    const before = structuredClone(values);
    await assert.rejects(extractClues(values), (error) => error instanceof ExtractionError && error.message === message);
    assert.deepEqual(values, before);
  });
}

test("30초 후 실제 요청 신호를 중단하고 재시도용 timeout 코드를 전달한다", async (t) => {
  let fireTimeout, delay, signal;
  const clear = t.mock.method(globalThis, "clearTimeout", () => {});
  t.mock.method(globalThis, "setTimeout", (callback, milliseconds) => {
    fireTimeout = callback;
    delay = milliseconds;
    return 123;
  });
  t.mock.method(globalThis, "fetch", (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  });
  const result = extractClues(input());
  assert.equal(delay, 30_000);
  assert.equal(signal.aborted, false);
  fireTimeout();
  await assert.rejects(result, (error) => error instanceof ExtractionError && error.code === "timeout");
  assert.equal(signal.aborted, true);
  assert.equal(clear.mock.callCount(), 1);
  assert.deepEqual(clear.mock.calls[0].arguments, [123]);
});

test("통신 오류와 JSON이 아닌 응답은 한국어 안내로 바꾼다", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("transport-secret"); });
  await assert.rejects(extractClues(input()), (error) => error instanceof ExtractionError && /[가-힣]/.test(error.message) && !error.message.includes("transport-secret"));
  fetch.mock.mockImplementation(async () => new Response("<html>proxy error</html>", { status: 502 }));
  await assert.rejects(extractClues(input()), (error) => error instanceof ExtractionError && /[가-힣]/.test(error.message) && !error.message.includes("<html>"));
});

test("정상 HTTP 응답도 clues 객체가 없으면 거부한다", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, clues: null }));
  await assert.rejects(extractClues(input()), ExtractionError);
});

test("전송 한도를 넘는 요청은 보내지 않는다", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("호출하면 안 됨"); });
  const values = input();
  values.text.adCopy = "a".repeat(4_500_001);
  await assert.rejects(extractClues(values), ExtractionError);
  assert.equal(fetch.mock.callCount(), 0);
});
