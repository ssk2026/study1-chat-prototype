import test from "node:test";
import assert from "node:assert/strict";
import { call, createBackend, userMessages } from "./helpers/fake-backend.js";
import { POST as adminPOST } from "../api/admin.js";
import { POST as chatPOST } from "../api/chat.js";
import { POST as clientErrorPOST } from "../api/client-error.js";
import { POST as participantPOST } from "../api/participant.js";
import { POST as resultPOST } from "../api/result.js";
import { POST as webhookPOST } from "../api/survey-webhook.js";

function withBackend(seed, fn) {
  return async () => {
    const backend = createBackend(seed);
    const restore = backend.install();
    try { await fn(backend); } finally { restore(); }
  };
}
const SID = "11111111-2222-4333-8444-555555555555";
const code = (c, extra = {}) => ({ code: c, status: "issued", task_code: "TASK_1_DESERT", condition_code: "B_AI_COLLABORATIVE_PREDICTION", task_plan: "1-2", session_id: null, task2_session_id: null, task2_status: "not_started", consented_at: null, ...extra });
const session = (id, task, status = "active") => ({ id, client_session_id: `c-${id}`, task_code: task, status, current_stage: "collaboration", started_at: "2026-11-20T00:00:00Z" });
async function auth() {
  const res = await call(adminPOST, { action: "login", password: "test-admin-password" });
  return { Authorization: `Bearer ${res.body.token}` };
}

/* ---------------- 서버 오류 기록 ---------------- */
test("오류 기록: AI 응답 실패를 세션·턴과 함께 남기되 대화 내용은 저장하지 않는다", withBackend(
  { sessions: [session(SID, "TASK_2_CONFLICT")], task2_opinions: [{ session_id: SID, initial_choice: "agree" }], participant_codes: [code("90000001", { task2_session_id: SID })] },
  async (backend) => {
    backend.setOpenAIReply(() => ({ status: 500 }));
    const res = await call(chatPOST, { sessionId: SID, clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "아주 개인적인 대화 내용", turnIndex: 3 });
    assert.equal(res.status, 502);
    const [log] = backend.db.error_logs;
    assert.equal(log.source, "server");
    assert.equal(log.level, "error");
    assert.equal(log.endpoint, "chat");
    assert.equal(log.status, 502);
    assert.equal(log.session_id, SID);
    assert.equal(log.detail.turnIndex, 3);
    assert.equal(log.detail.details.status, 500, "OpenAI 상태 코드를 남긴다");
    assert.equal(JSON.stringify(log).includes("아주 개인적인 대화 내용"), false);
  },
));

// 추론 모델이 출력 토큰 한도를 생각하는 데 다 쓴 응답 (글 없음)
const exhausted = { id: "resp_x", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [{ type: "reasoning", summary: [] }], usage: { output_tokens: 600, output_tokens_details: { reasoning_tokens: 600 } } };

test("AI 응답: 빈 응답이면 토큰 한도를 늘리고 추론을 짧게 해서 한 번 더 요청한다", withBackend(
  { sessions: [session(SID, "TASK_2_CONFLICT")], task2_opinions: [{ session_id: SID, initial_choice: "agree" }], participant_codes: [code("90000001", { task2_session_id: SID })] },
  async (backend) => {
    let calls = 0;
    backend.setOpenAIReply(() => (++calls === 1 ? { raw: exhausted } : { text: "다시 만든 응답" }));
    const res = await call(chatPOST, { sessionId: SID, clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "안녕하세요", turnIndex: 7 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(backend.openaiCalls.length, 2);
    assert.equal(backend.openaiCalls[0].reasoning, undefined, "처음 요청은 설정 그대로");
    assert.equal(backend.openaiCalls[1].max_output_tokens, 4000);
    assert.deepEqual(backend.openaiCalls[1].reasoning, { effort: "low" });
    assert.equal((backend.db.error_logs ?? []).length, 0);
  },
));

test("AI 응답: 다시 요청해도 비어 있으면 원인(토큰 한도 등)을 오류 기록에 남긴다", withBackend(
  { sessions: [session(SID, "TASK_2_CONFLICT")], task2_opinions: [{ session_id: SID, initial_choice: "agree" }], participant_codes: [code("90000001", { task2_session_id: SID })] },
  async (backend) => {
    backend.setOpenAIReply(() => ({ raw: exhausted }));
    const res = await call(chatPOST, { sessionId: SID, clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "안녕하세요", turnIndex: 7 });
    assert.equal(res.status, 502);
    const [log] = backend.db.error_logs;
    assert.equal(log.message, "OpenAI가 빈 응답을 반환했습니다.");
    assert.equal(log.detail.details.first.incompleteReason, "max_output_tokens");
    assert.equal(log.detail.details.first.reasoningTokens, 600);
    assert.ok(log.detail.details.retry);
  },
));

test("AI 응답: OPENAI_REASONING_EFFORT를 정하면 처음부터 그 값으로 요청한다", withBackend(
  { sessions: [session(SID, "TASK_2_CONFLICT")], task2_opinions: [{ session_id: SID, initial_choice: "agree" }], participant_codes: [code("90000001", { task2_session_id: SID })] },
  async (backend) => {
    process.env.OPENAI_REASONING_EFFORT = "minimal";
    try {
      const res = await call(chatPOST, { sessionId: SID, clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "안녕하세요", turnIndex: 1 });
      assert.equal(res.status, 200);
      assert.deepEqual(backend.openaiCalls[0].reasoning, { effort: "minimal" });
    } finally {
      delete process.env.OPENAI_REASONING_EFFORT;
    }
  },
));

test("오류 기록: 예상하지 못한 예외는 참가자에게 일반 문구만 보이고 원래 메시지는 기록에 남는다", withBackend(
  { participant_codes: [code("90000001")] },
  async (backend) => {
    const original = backend.db.participant_codes;
    Object.defineProperty(backend.db, "participant_codes", { get() { throw new Error("DB 연결 끊김"); }, configurable: true });
    const res = await call(participantPOST, { action: "validate", code: "90000001" });
    Object.defineProperty(backend.db, "participant_codes", { value: original, writable: true, configurable: true });
    assert.equal(res.status, 500);
    assert.equal(res.body.error, "서버에서 요청을 처리하지 못했습니다.");
    const [log] = backend.db.error_logs;
    assert.equal(log.participant_code, "90000001");
    assert.match(log.detail.internal, /DB 연결 끊김/);
  },
));

test("오류 기록: 참가자가 겪은 제출 거부(경고)도 남는다", withBackend(
  { sessions: [session(SID, "TASK_2_CONFLICT")], task2_opinions: [{ session_id: SID, initial_choice: "agree" }], messages: userMessages(SID, 3) },
  async (backend) => {
    const res = await call(resultPOST, { sessionId: SID, taskCode: "TASK_2_CONFLICT", finalChoice: "agree", finalReason: "토론해 보니 이유가 충분합니다", finalSolution: "기본은 다수 보호, 탑승자에게 사전 고지", complete: true });
    assert.equal(res.status, 409);
    assert.equal(backend.db.error_logs[0].level, "warning");
    assert.match(backend.db.error_logs[0].message, /최소 10턴/);
  },
));

test("오류 기록: 참가자 화면 오류를 받되 종류와 길이를 제한한다", withBackend({}, async (backend) => {
  assert.equal((await call(clientErrorPOST, { kind: "anything" })).status, 400);
  const res = await call(clientErrorPOST, { kind: "network_error", endpoint: "/api/chat", message: "Failed to fetch", code: "90000001", sessionId: SID, taskCode: "TASK_1_DESERT", page: "/", stage: "chat" });
  assert.equal(res.status, 200);
  const [log] = backend.db.error_logs;
  assert.equal(log.source, "client");
  assert.equal(log.endpoint, "chat");
  assert.equal(log.participant_code, "90000001");
  assert.equal(log.detail.kind, "network_error");
  await call(clientErrorPOST, { kind: "script_error", message: "x".repeat(5000), code: "not-a-code", sessionId: "not-a-uuid" });
  const second = backend.db.error_logs[1];
  assert.equal(second.message.length, 1000);
  assert.equal(second.participant_code, null);
  assert.equal(second.session_id, null);
}));

test("관리자: 참가자별 오류 수와 상세 오류, 전체 오류 목록(코드 없는 오류 포함)을 보여 준다", withBackend(
  {
    participant_codes: [code("90000001", { session_id: SID, status: "started" }), code("90000002")],
    sessions: [session(SID, "TASK_1_DESERT")],
    error_logs: [
      { id: 1, created_at: "2026-11-20T01:00:00Z", source: "server", level: "error", endpoint: "chat", status: 502, message: "AI 실패", detail: {}, participant_code: null, session_id: SID },
      { id: 2, created_at: "2026-11-20T01:05:00Z", source: "client", level: "warning", endpoint: "result", status: 504, message: "시간 초과", detail: {}, participant_code: "90000001", session_id: null },
      { id: 3, created_at: "2026-11-20T01:06:00Z", source: "client", level: "error", endpoint: null, status: null, message: "코드 입력 전 오류", detail: {}, participant_code: null, session_id: null },
    ],
  },
  async () => {
    const headers = await auth();
    const list = await call(adminPOST, { action: "list" }, headers);
    const p1 = list.body.participants.find((p) => p.code === "90000001");
    assert.deepEqual([p1.errors.count, p1.errors.errorCount], [2, 1], "세션으로 연결된 오류도 그 참가자 것으로 센다");
    assert.equal(list.body.participants.find((p) => p.code === "90000002").errors.count, 0);
    const detail = await call(adminPOST, { action: "detail", code: "90000001" }, headers);
    assert.deepEqual(detail.body.record.errors.map((e) => e.id), [1, 2]);
    const all = await call(adminPOST, { action: "errors" }, headers);
    assert.deepEqual(all.body.errors.map((e) => [e.id, e.participant_code]), [[3, null], [2, "90000001"], [1, "90000001"]]);
  },
));

/* ---------------- 사후 설문 ---------------- */
test("사후 설문: 링크를 처음 누른 시각만 기록한다", withBackend({ participant_codes: [code("90000001")] }, async (backend) => {
  await call(participantPOST, { action: "surveyClicked", code: "90000001" });
  const first = backend.db.participant_codes[0].survey_clicked_at;
  assert.ok(first);
  await call(participantPOST, { action: "surveyClicked", code: "90000001" });
  assert.equal(backend.db.participant_codes[0].survey_clicked_at, first);
}));

test("사후 설문: 구글 폼 알림으로 완료를 반영하고, 인증 값이 틀리면 거부한다", withBackend(
  { participant_codes: [code("90000001", { task_plan: "1", status: "task_completed", session_id: SID })], sessions: [{ ...session(SID, "TASK_1_DESERT", "complete"), completed_at: "2026-11-20T00:30:00Z" }] },
  async (backend) => {
    assert.equal((await call(webhookPOST, { secret: "wrong", code: "90000001" })).status, 401);
    assert.equal(backend.db.participant_codes[0].survey_completed_at, undefined);
    const ok = await call(webhookPOST, { secret: "test-webhook-secret-123", code: "90000001", responseId: "resp-1", submittedAt: "2026-11-20T00:40:00Z" });
    assert.equal(ok.status, 200);
    const row = backend.db.participant_codes[0];
    assert.equal(row.survey_completed_at, "2026-11-20T00:40:00.000Z");
    assert.equal(row.survey_completion_source, "google_form");
    // 같은 응답을 다시 보내도 처음 완료 시각을 유지한다
    await call(webhookPOST, { secret: "test-webhook-secret-123", code: "90000001", submittedAt: "2026-11-21T00:00:00Z" });
    assert.equal(backend.db.participant_codes[0].survey_completed_at, "2026-11-20T00:40:00.000Z");

    const list = await call(adminPOST, { action: "list" }, await auth());
    assert.equal(list.body.participants[0].overall, "사후 설문 완료");
  },
));

test("사후 설문: 코드를 찾을 수 없는 응답은 오류 기록에 남긴다", withBackend({}, async (backend) => {
  const res = await call(webhookPOST, { secret: "test-webhook-secret-123", code: "1234", responseId: "r9" });
  assert.equal(res.status, 404);
  assert.match(backend.db.error_logs[0].message, /참가자 코드를 찾을 수 없습니다/);
}));

test("사후 설문: 관리자가 완료로 표시하거나 취소할 수 있고, 과제를 마친 참가자는 '과제 완료 · 설문 전'으로 보인다", withBackend(
  { participant_codes: [code("90000001", { task_plan: "1", status: "task_completed", session_id: SID })], sessions: [session(SID, "TASK_1_DESERT", "complete")] },
  async (backend) => {
    const headers = await auth();
    let list = await call(adminPOST, { action: "list" }, headers);
    assert.equal(list.body.participants[0].overall, "과제 완료 · 설문 전");
    await call(adminPOST, { action: "setSurvey", code: "90000001", completed: true }, headers);
    assert.equal(backend.db.participant_codes[0].survey_completion_source, "admin");
    list = await call(adminPOST, { action: "list" }, headers);
    assert.equal(list.body.participants[0].overall, "사후 설문 완료");
    await call(adminPOST, { action: "setSurvey", code: "90000001", completed: false }, headers);
    assert.equal(backend.db.participant_codes[0].survey_completed_at, null);
  },
));
