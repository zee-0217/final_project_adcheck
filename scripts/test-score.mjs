import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { collectCandidates, scoreCandidates, decide } from "../lib/score.js";

const fixtureUrl = new URL("../tests/fixtures/score-cases.json", import.meta.url);
const cases = JSON.parse(await readFile(fixtureUrl, "utf8"));
let passed = 0;
for (const testCase of cases) {
  try {
    const before = JSON.stringify({ queries: testCase.queries, sources: testCase.sources });
    const collected = collectCandidates(testCase.queries, testCase.sources);
    const scored = scoreCandidates(collected, testCase.queries, testCase.sources);
    const result = decide(scored);
    assert.equal(result.status, testCase.expected.status, "status가 기대값과 달라요");
    assert.equal(scored[0]?.key ?? null, testCase.expected.topKey, "1위 key가 기대값과 달라요");
    assert.equal(scored[0]?.score ?? null, testCase.expected.topScore, "1위 점수가 기대값과 달라요");
    assert.equal(result.candidates.length, testCase.expected.candidateCount, "반환 후보 수가 기대값과 달라요");
    for (const candidate of scored) {
      assert.equal(new Set(candidate.evidence.map((item) => item.type)).size, candidate.evidence.length, "같은 근거가 중복됐어요");
      assert.equal(candidate.score, candidate.evidence.reduce((sum, item) => sum + item.points, 0), "합산 점수가 달라요");
      assert.equal(candidate.grade, candidate.evidence.some((item) => item.grade === "confirmed") ? "confirmed" : "estimated");
      assert.ok(candidate.evidence.every((item) => /[가-힣]/u.test(item.text) && !/[\r\n\u2028\u2029]/u.test(item.text)), "근거 문구는 한국어 한 줄이어야 해요");
    }
    assert.deepEqual(scoreCandidates(scored, testCase.queries, testCase.sources), scored, "재채점하면 결과가 달라져요");
    assert.equal(JSON.stringify({ queries: testCase.queries, sources: testCase.sources }), before, "입력이 변경됐어요");
    console.log(`통과: ${testCase.label} — ${result.status}, 1위 ${scored[0]?.key ?? "없음"}, ${scored[0]?.score ?? 0}점`);
    passed++;
  } catch (error) {
    console.error(`실패: ${testCase.label} — ${error.message}`);
    process.exitCode = 1;
  }
}
console.log(`총 ${cases.length}개 중 ${passed}개 통과`);
