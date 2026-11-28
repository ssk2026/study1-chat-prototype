import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { call, createBackend, userMessages } from "./helpers/fake-backend.js";
import { POST as sessionPOST } from "../api/session.js";
import { POST as resultPOST } from "../api/result.js";
import { POST as chatPOST } from "../api/chat.js";
import { POST as participantPOST } from "../api/participant.js";
import { buildHistory } from "../lib/history.js";
import { task1GreetingText } from "../lib/task1.js";
import { aiReason, task2OpeningText, TASK2_SITUATION, TASK2_STATEMENT } from "../lib/task2.js";

const P_RANK = ["손전등", "나침반", "소형 거울", "낙하산", "권총", "두꺼운 외투", "접이식 칼", "응급처치함", "우비", "선글라스"];
const AI_RANK = ["소형 거울", "낙하산", "나침반", "두꺼운 외투", "손전등", "응급처치함", "접이식 칼", "우비", "선글라스", "권총"];
const RATIONALES = Object.fromEntries(P_RANK.map((item) => [item, `${item} 근거`]));

function withBackend(seed, fn) {
  return async () => {
    const backend = createBackend(seed);
    const restore = backend.install();
    try {
      await fn(backend);
    } finally {
      restore();
    }
  };
}

const session = (id, task, status = "active", extra = {}) => ({ id, client_session_id: `c-${id}`, task_code: task, status, current_stage: "intro", ...extra });

/* ---------------- /api/session ---------------- */
test("session: 같은 clientSessionId로 다시 불러도 끝난 세션을 다시 열지 않는다", withBackend(
  { sessions: [session("s1", "TASK_2_CONFLICT", "complete", { client_session_id: "client-1" })] },
  async (backend) => {
    const res = await call(sessionPOST, { clientSessionId: "client-1", participantId: "P-1", taskCode: "TASK_2_CONFLICT", conditionCode: "X" });
    assert.equal(res.status, 409);
    assert.equal(backend.db.sessions[0].status, "complete");
    assert.equal(backend.calls.filter((c) => c.method !== "GET" && c.table !== "error_logs").length, 0);
  },
));

test("session: 진행 중인 세션은 그대로 돌려주고 새로 만들지 않는다", withBackend(
  { sessions: [session("s1", "TASK_2_CONFLICT", "active", { client_session_id: "client-1" })] },
  async (backend) => {
    const res = await call(sessionPOST, { clientSessionId: "client-1", participantId: "P-1", taskCode: "TASK_2_CONFLICT", conditionCode: "X" });
    assert.equal(res.status, 200);
    assert.equal(res.body.sessionId, "s1");
    assert.equal(backend.db.sessions.length, 1);
  },
));

test("session: 새 clientSessionId면 세션을 만든다", withBackend({}, async (backend) => {
  const res = await call(sessionPOST, { clientSessionId: "client-new", participantId: "P-1", taskCode: "TASK_1_DESERT", conditionCode: "X" });
  assert.equal(res.status, 201);
  assert.equal(backend.db.sessions.length, 1);
  assert.equal(backend.db.sessions[0].status, "active");
}));

/* ---------------- /api/result ---------------- */
test("result: 끝난 세션에는 결과를 다시 저장하지 않는다", withBackend(
  { sessions: [session("s1", "TASK_1_DESERT", "complete")], task1_rankings: [{ session_id: "s1", final_ranking: P_RANK }], messages: userMessages("s1", 10) },
  async (backend) => {
    const res = await call(resultPOST, { sessionId: "s1", taskCode: "TASK_1_DESERT", finalRanking: AI_RANK, complete: true });
    assert.equal(res.status, 409);
    assert.deepEqual(backend.db.task1_rankings[0].final_ranking, P_RANK);
  },
));

test("result: 과제 2 최종 제출을 저장하고 세션과 참가자 코드를 완료 처리한다", withBackend(
  {
    sessions: [session("s2", "TASK_2_CONFLICT")],
    task2_opinions: [{ session_id: "s2", initial_choice: "agree", ai_position: "disagree" }],
    participant_codes: [{ code: "90000001", task2_session_id: "s2", task2_status: "started" }],
    messages: userMessages("s2", 10),
  },
  async (backend) => {
    const res = await call(resultPOST, {
      sessionId: "s2",
      taskCode: "TASK_2_CONFLICT",
      initialChoice: "agree",
      aiPosition: "agree", // 브라우저가 잘못된 값을 보내도 서버가 다시 정한다
      finalChoice: "disagree",
      finalReason: "탑승자가 아무도 타지 않으면 원칙이 지켜지지 않기 때문입니다.",
      finalSolution: "기본은 다수 보호로 하되, 탑승자에게 이 원칙을 미리 고지하고 동의를 받는다.",
      complete: true,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const opinion = backend.db.task2_opinions[0];
    assert.equal(opinion.final_solution, "기본은 다수 보호로 하되, 탑승자에게 이 원칙을 미리 고지하고 동의를 받는다.");
    assert.equal(opinion.final_reason, "탑승자가 아무도 타지 않으면 원칙이 지켜지지 않기 때문입니다.");
    assert.equal(opinion.ai_position, "disagree");
    assert.equal(opinion.changed, true);
    assert.equal(backend.db.sessions[0].status, "complete");
    assert.equal(backend.db.participant_codes[0].task2_status, "task_completed");
  },
));

test("result: 과제 2 초기 의견 저장 때 AI 입장은 참가자 선택의 반대로 서버가 정한다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")] },
  async (backend) => {
    const res = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", initialChoice: "disagree", initialReason: "운전자를 지키는 게 제조사의 책임이라서", aiPosition: "disagree" });
    assert.equal(res.status, 200);
    assert.equal(res.body.aiPosition, "agree");
    assert.equal(backend.db.task2_opinions[0].ai_position, "agree");
  },
));

test("result: 이미 낸 과제 2 초기 의견은 다른 값으로 바꿀 수 없다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "agree", ai_position: "disagree" }] },
  async () => {
    const res = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", initialChoice: "disagree", initialReason: "운전자를 지키는 게 제조사의 책임이라서" });
    assert.equal(res.status, 409);
  },
));

test("result: 10턴 미만이면 과제 2를 제출할 수 없다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "agree" }], messages: userMessages("s2", 9) },
  async (backend) => {
    const res = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", finalChoice: "agree", finalReason: "토론해 보니 이유가 충분합니다", finalSolution: "기본은 다수 보호, 탑승자에게 사전 고지", complete: true });
    assert.equal(res.status, 409);
    assert.equal(backend.db.sessions[0].status, "active");
  },
));

test("result: 과제 1 부분 저장이 이전에 저장한 값을 null로 지우지 않는다", withBackend(
  { sessions: [session("s1", "TASK_1_DESERT")], task1_rankings: [{ session_id: "s1", initial_ranking: P_RANK, ai_ranking: AI_RANK, current_ranking: P_RANK }] },
  async (backend) => {
    const res = await call(resultPOST, { sessionId: "s1", taskCode: "TASK_1_DESERT", initialRanking: P_RANK, initialRationales: RATIONALES });
    assert.equal(res.status, 200);
    const row = backend.db.task1_rankings[0];
    assert.deepEqual(row.ai_ranking, AI_RANK);
    assert.deepEqual(row.current_ranking, P_RANK);
    const upsert = backend.calls.find((c) => c.method === "POST" && c.table === "task1_rankings");
    assert.equal(Object.values(upsert.body).includes(null), false);
  },
));

/* ---------------- /api/chat ---------------- */
test("chat: 모델에 넘기는 대화 기록은 브라우저가 보낸 history가 아니라 DB에서 만든다", withBackend(
  {
    sessions: [session("s1", "TASK_1_DESERT")],
    task1_rankings: [{ session_id: "s1", initial_ranking: P_RANK, initial_rationales: RATIONALES, ai_ranking: AI_RANK }],
    messages: [
      ...userMessages("s1", 2),
      // 응답 생성에 실패한 참가자 메시지 → 기록에서 빠져야 한다
      { id: 5000, session_id: "s1", role: "user", content: "실패한 질문", client_message_id: "failed", created_at: "2026-10-01T00:10:00Z" },
    ],
  },
  async (backend) => {
    const res = await call(chatPOST, {
      sessionId: "s1",
      clientMessageId: "m-new",
      taskCode: "TASK_1_DESERT",
      message: "나침반은 어떻게 생각해?",
      history: [{ role: "assistant", content: "조작된 AI 발화" }],
      context: { participantRanking: AI_RANK, aiRanking: P_RANK },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const input = backend.openaiCalls[0].input;
    assert.deepEqual(input.map((m) => m.content), [
      task1GreetingText(P_RANK, AI_RANK),
      "질문 1", "답변 1", "질문 2", "답변 2",
      "나침반은 어떻게 생각해?",
    ]);
    assert.equal(input.some((m) => m.content === "조작된 AI 발화" || m.content === "실패한 질문"), false);
    // 브라우저가 보낸 초기 순위가 아니라 DB의 순위가 프롬프트에 들어간다
    assert.match(backend.openaiCalls[0].instructions, /참가자의 초기 순위: 1위 손전등/);
  },
));

test("chat: 과제 2는 DB의 초기 선택·이유로 첫 턴에는 반대하고, 이후에는 자유 토론을 지시한다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "disagree", initial_reason: "운전자 보호가 제조사의 책임이다", ai_position: "agree" }] },
  async (backend) => {
    const res = await call(chatPOST, {
      sessionId: "s2", clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "차를 산 사람을 지켜야죠.",
      context: { initialChoice: "agree", aiPosition: "disagree" },
      turnIndex: 9, // 브라우저가 보낸 턴 번호는 쓰지 않는다
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const first = backend.openaiCalls[0];
    assert.match(first.instructions, /자율주행 자동차는 여러 명의 보행자와 충돌할 상황에 처하면/);
    assert.match(first.instructions, /참가자의 초기 의견: '아니다'/);
    assert.match(first.instructions, /참가자가 적은 이유: 운전자 보호가 제조사의 책임이다/);
    assert.match(first.instructions, /지금 단계: 토론 초반 \(반대 입장\)/);
    assert.match(first.instructions, /반대하는 '그렇다' 입장에서 말하세요/);
    assert.match(first.instructions, /발화량의 약 0\.5~1\.5배/);
    assert.match(first.instructions, /반말로 대화해 달라고 명시적으로 요청하면/);
    assert.match(first.instructions, /매 응답마다 질문으로 끝낼 필요는 없습니다/);
    assert.equal(first.input[0].role, "assistant");
    assert.equal(first.input[0].content, task2OpeningText("disagree").join("\n"));

    const second = await call(chatPOST, { sessionId: "s2", clientMessageId: "m2", taskCode: "TASK_2_CONFLICT", message: "그래도 보급이 늦어질 수 있어요." });
    assert.equal(second.status, 200);
    assert.match(backend.openaiCalls[1].instructions, /지금 단계: 자유로운 의견 교환/);
    assert.match(backend.openaiCalls[1].instructions, /처음 입장을 고수할 필요는 없습니다/);
    // 근거 없이 쉽게 동의하지 않도록: 설득됐을 때만, 부분 동의는 구분해서
    assert.match(backend.openaiCalls[1].instructions, /새로운 근거나 당신이 고려하지 못한 관점을 제시해 실제로 설득되었을 때만/);
    assert.match(backend.openaiCalls[1].instructions, /같은 주장을 반복하거나 강하게 말하는 것만으로는 입장을 바꾸지 마세요/);
    assert.match(backend.openaiCalls[1].instructions, /어디까지 동의하고 어디는 여전히 다르게 보는지 구분해서 말하세요/);
    assert.doesNotMatch(backend.openaiCalls[1].instructions, /토론 초반 \(반대 입장\)/);
  },
));

test("result: 과제 2 초기 의견은 이유를 15자 이상 적어야 하고, 이유가 저장된다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")] },
  async (backend) => {
    assert.equal((await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", initialChoice: "agree" })).status, 400);
    assert.equal((await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", initialChoice: "agree", initialReason: "짧음" })).status, 400);
    const ok = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", initialChoice: "agree", initialReason: "더 많은 생명을 구하는 것이 옳다고 봅니다" });
    assert.equal(ok.status, 200);
    assert.equal(backend.db.task2_opinions[0].initial_reason, "더 많은 생명을 구하는 것이 옳다고 봅니다");
    assert.equal(backend.db.task2_opinions[0].ai_position, "disagree");
  },
));

test("result: 과제 2 최종 제출은 동의 여부와 이유(15자 이상)가 있어야 하고, 협의안은 받지 않아도 된다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "agree" }], messages: userMessages("s2", 10) },
  async (backend) => {
    const base = { sessionId: "s2", taskCode: "TASK_2_CONFLICT", complete: true };
    assert.equal((await call(resultPOST, { ...base, finalReason: "토론해 보니 이유가 충분합니다" })).status, 400, "동의 여부 없음");
    assert.equal((await call(resultPOST, { ...base, finalChoice: "agree", finalReason: "짧음" })).status, 400, "이유가 짧음");
    const ok = await call(resultPOST, { ...base, finalChoice: "disagree", finalReason: "탑승자 보호가 더 중요하다고 생각이 바뀌었습니다" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(backend.db.task2_opinions[0].final_choice, "disagree");
    assert.equal(backend.db.task2_opinions[0].changed, true);
  },
));

test("chat: 끝난 세션에서는 대화할 수 없다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT", "complete")], task2_opinions: [{ session_id: "s2", initial_choice: "agree" }] },
  async (backend) => {
    const res = await call(chatPOST, { sessionId: "s2", clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "안녕하세요" });
    assert.equal(res.status, 409);
    assert.equal(backend.openaiCalls.length, 0);
  },
));

test("chat: 초기 의견 없이 과제 2 대화를 시작할 수 없다", withBackend(
  { sessions: [session("s2", "TASK_2_CONFLICT")] },
  async (backend) => {
    const res = await call(chatPOST, { sessionId: "s2", clientMessageId: "m1", taskCode: "TASK_2_CONFLICT", message: "안녕하세요" });
    assert.equal(res.status, 409);
    assert.equal(backend.openaiCalls.length, 0);
  },
));

/* ---------------- /api/participant (과제 2 연결) ---------------- */
const issuedCode = (extra = {}) => ({
  code: "90000001", status: "task_completed", task_code: "TASK_1_DESERT", condition_code: "B_AI_COLLABORATIVE_PREDICTION",
  session_id: "s1", consented_at: "2026-11-01T00:00:00Z", task2_status: "not_started", task2_session_id: null, ...extra,
});

test("participant: 과제 2 시작 시 같은 코드로 과제 2 세션을 만들고 코드에 연결한다", withBackend(
  { participant_codes: [issuedCode()], sessions: [session("s1", "TASK_1_DESERT", "complete")] },
  async (backend) => {
    const res = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const created = backend.db.sessions.find((s) => s.task_code === "TASK_2_CONFLICT");
    assert.ok(created);
    assert.equal(created.participant_id, "90000001");
    assert.equal(res.body.sessionId, created.id);
    const code = backend.db.participant_codes[0];
    assert.equal(code.task2_session_id, created.id);
    assert.equal(code.task2_status, "started");
    assert.equal(code.status, "task_completed"); // 과제 1 상태는 건드리지 않는다
    assert.equal(code.session_id, "s1");

    const again = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(again.body.sessionId, created.id);
    assert.equal(backend.db.sessions.filter((s) => s.task_code === "TASK_2_CONFLICT").length, 1);
  },
));

test("participant: 과제 1을 마치지 않은 코드는 과제 2를 시작할 수 없다", withBackend(
  { participant_codes: [issuedCode({ status: "started" })], sessions: [session("s1", "TASK_1_DESERT")] },
  async (backend) => {
    const res = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /과제 1을 먼저 마쳐 주세요/);
    assert.equal(backend.db.sessions.filter((s) => s.task_code === "TASK_2_CONFLICT").length, 0);
    assert.equal(backend.db.participant_codes[0].task2_session_id, null);
  },
));

test("participant: 동의 기록이 없으면 과제 2를 시작할 수 없다", withBackend(
  { participant_codes: [issuedCode({ consented_at: null, status: "issued", session_id: null })] },
  async (backend) => {
    const res = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.status, 409);
    assert.equal(backend.db.sessions.length, 0);
  },
));

test("participant: 과제 2를 마친 코드는 완료 상태를 돌려주고 세션을 다시 열지 않는다", withBackend(
  { participant_codes: [issuedCode({ task2_status: "task_completed", task2_session_id: "s2" })], sessions: [session("s2", "TASK_2_CONFLICT", "complete")] },
  async (backend) => {
    const res = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.status, 200);
    assert.equal(res.body.taskCompleted, true);
    assert.equal(backend.db.sessions[0].status, "complete");
  },
));

test("participant: 과제 2 재접속 시 저장된 초기 의견과 응답받은 대화만 돌려준다", withBackend(
  {
    participant_codes: [issuedCode({ task2_status: "started", task2_session_id: "s2" })],
    sessions: [session("s2", "TASK_2_CONFLICT")],
    task2_opinions: [{ session_id: "s2", initial_choice: "agree", ai_position: "disagree" }],
    messages: [...userMessages("s2", 1), { id: 9, session_id: "s2", role: "user", content: "실패", client_message_id: "x", created_at: "2026-10-02T00:00:00Z" }],
  },
  async () => {
    const res = await call(participantPOST, { action: "start", code: "90000001", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.body.resume.opinion.initial_choice, "agree");
    assert.deepEqual(res.body.resume.messages.map((m) => m.content), ["질문 1", "답변 1"]);
  },
));

/* ---------------- 공통 문구 일치 ---------------- */
test("history: 고정 첫 발화를 맨 앞에 두고 최근 기록만 남긴다", () => {
  const rows = userMessages("s", 12);
  const history = buildHistory(rows, { currentClientMessageId: "now", opening: "첫 발화", limit: 4 });
  assert.deepEqual(history.map((m) => m.content), ["첫 발화", "질문 11", "답변 11", "질문 12", "답변 12"]);
});

test("서버가 모델에 넘기는 첫 발화가 화면의 고정 문구와 같다", async () => {
  const task2Client = await readFile(new URL("../src/task2/app.js", import.meta.url), "utf8");
  for (const choice of ["agree", "disagree"]) {
    const [first, second] = task2OpeningText(choice);
    // 화면 코드는 같은 템플릿과 같은 AI 근거 문장으로 첫 메시지를 만든다
    assert.ok(task2Client.includes("를 고르셨네요. 저는 '"), "과제 2 첫 문장 템플릿이 다릅니다");
    assert.ok(task2Client.includes(aiReason(choice === "agree" ? "disagree" : "agree")), "과제 2 AI 근거 문장이 서버와 다릅니다");
    assert.ok(task2Client.includes(second), "과제 2 둘째 문장이 서버와 다릅니다");
    assert.ok(first.length > 0 && second.length > 0);
  }
  const task2Page = await readFile(new URL("../src/task2/page.html", import.meta.url), "utf8");
  assert.ok(task2Page.includes(`“${TASK2_STATEMENT}”`), "화면의 토론 주장이 AI 프롬프트의 주장과 다릅니다");
  const task1Client = await readFile(new URL("../src/task1/app.js", import.meta.url), "utf8");
  assert.ok(task1Client.includes("안녕하세요! 저도 실제 조사 결과는 모릅니다. 제 초기 순위의 상위 3개는"), "과제 1 인사 문구가 다릅니다");
  assert.ok(task1Client.includes("에 대해 이야기해 볼까요?"), "과제 1 인사 문구가 다릅니다");
});



test("result: 첫 메시지 후 15분이 지나면 과제 1·2 모두 10턴 없이 제출할 수 있다", withBackend(
  {
    sessions: [session("s1", "TASK_1_DESERT", "active", { current_stage: "collaboration" }), session("s2", "TASK_2_CONFLICT")],
    task1_rankings: [{ session_id: "s1", initial_ranking: P_RANK, ai_ranking: AI_RANK }],
    task2_opinions: [{ session_id: "s2", initial_choice: "agree" }],
    messages: [...userMessages("s1", 3, { base: Date.now() - 16 * 60 * 1000 }), ...userMessages("s2", 3, { base: Date.now() - 16 * 60 * 1000 })],
  },
  async () => {
    assert.equal((await call(resultPOST, { sessionId: "s1", taskCode: "TASK_1_DESERT", finalRanking: AI_RANK, complete: true })).status, 200);
    assert.equal((await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", finalChoice: "agree", finalReason: "충분히 생각해 보고 판단했습니다", complete: true })).status, 200);
  },
));

test("result: 첫 메시지 후 15분이 안 됐으면 10턴이 필요하다 (단계 시작이 오래전이어도)", withBackend(
  {
    sessions: [
      session("s1", "TASK_1_DESERT", "active", { current_stage: "collaboration", stage_started_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() }),
      session("s2", "TASK_2_CONFLICT"),
    ],
    task1_rankings: [{ session_id: "s1", initial_ranking: P_RANK, ai_ranking: AI_RANK }],
    task2_opinions: [{ session_id: "s2", initial_choice: "agree", updated_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() }],
    messages: [...userMessages("s1", 3, { base: Date.now() - 14 * 60 * 1000 }), ...userMessages("s2", 3, { base: Date.now() - 14 * 60 * 1000 })],
  },
  async () => {
    assert.equal((await call(resultPOST, { sessionId: "s1", taskCode: "TASK_1_DESERT", finalRanking: AI_RANK, complete: true })).status, 409);
    assert.equal((await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", finalChoice: "agree", finalReason: "충분히 생각해 보고 판단했습니다", complete: true })).status, 409);
  },
));

test("과제 2 상황 설명이 화면(소개·오른쪽 패널)과 AI 프롬프트에 같은 문장으로 들어간다", async () => {
  const page = await readFile(new URL("../src/task2/page.html", import.meta.url), "utf8");
  const { buildInstructions } = await import("../lib/prompts.js");
  const prompt = buildInstructions("TASK_2_CONFLICT", { initialChoice: "agree", initialReason: "x", turnIndex: 1 });
  for (const sentence of TASK2_SITUATION) {
    assert.equal(page.split(sentence).length - 1, 2, `화면에 두 번(소개·패널) 있어야 합니다: ${sentence.slice(0, 20)}`);
    assert.ok(prompt.includes(sentence), `프롬프트에 없습니다: ${sentence.slice(0, 20)}`);
  }
  assert.ok(page.indexOf("<h2>상황</h2>") < page.indexOf("<h2>주장</h2>"), "소개에서 상황이 주장보다 먼저");
});
