import test from "node:test";
import assert from "node:assert/strict";
import { call, createBackend, userMessages } from "./helpers/fake-backend.js";
import { POST as adminPOST } from "../api/admin.js";
import { POST as participantPOST } from "../api/participant.js";
import { POST as resultPOST } from "../api/result.js";
import { nextTask, startBlocker } from "../lib/plan.js";
import { isTestCode } from "../lib/admin-data.js";

function withBackend(seed, fn) {
  return async () => {
    const backend = createBackend(seed);
    const restore = backend.install();
    try { await fn(backend); } finally { restore(); }
  };
}
const code = (c, extra = {}) => ({ code: c, status: "issued", task_code: "TASK_1_DESERT", condition_code: "B_AI_COLLABORATIVE_PREDICTION", task_plan: "1-2", session_id: null, task2_session_id: null, task2_status: "not_started", consented_at: null, ...extra });
const session = (id, task, status = "active", extra = {}) => ({ id, client_session_id: `c-${id}`, task_code: task, status, current_stage: "intro", started_at: "2026-11-20T00:00:00Z", ...extra });

async function token() {
  const res = await call(adminPOST, { action: "login", password: "test-admin-password" });
  assert.equal(res.status, 200);
  return { Authorization: `Bearer ${res.body.token}` };
}

/* ---------------- 과제 배정 규칙 ---------------- */
test("plan: 배정 순서에 따라 다음 과제와 시작 가능 여부를 정한다", () => {
  assert.equal(nextTask(code("1", { task_plan: "1-2" })), "TASK_1_DESERT");
  assert.equal(nextTask(code("1", { task_plan: "2-1" })), "TASK_2_CONFLICT");
  assert.equal(nextTask(code("1", { task_plan: "2-1", task2_status: "task_completed" })), "TASK_1_DESERT");
  assert.equal(nextTask(code("1", { task_plan: "1", status: "task_completed" })), null);
  assert.equal(startBlocker(code("1", { task_plan: "1" }), "TASK_2_CONFLICT"), "not_assigned");
  assert.equal(startBlocker(code("1", { task_plan: "2-1" }), "TASK_1_DESERT"), "previous_not_done");
  assert.equal(startBlocker(code("1", { task_plan: "2-1" }), "TASK_2_CONFLICT"), null);
});

test("participant: '과제 2 → 과제 1' 코드는 처음 화면에서 동의만 기록하고 과제 2로 안내한다", withBackend(
  { participant_codes: [code("90000002", { task_plan: "2-1" })] },
  async (backend) => {
    const res = await call(participantPOST, { action: "start", code: "90000002", consentAccepted: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.nextTask, "TASK_2_CONFLICT");
    assert.equal(res.body.nextPath, "/task2");
    assert.equal(res.body.sessionId, null);
    assert.equal(backend.db.sessions.length, 0, "과제 1 세션을 만들지 않는다");
    assert.ok(backend.db.participant_codes[0].consented_at, "동의는 기록한다");

    const t2 = await call(participantPOST, { action: "start", code: "90000002", taskCode: "TASK_2_CONFLICT" });
    assert.equal(t2.status, 200, JSON.stringify(t2.body));
    assert.equal(backend.db.sessions[0].task_code, "TASK_2_CONFLICT");
  },
));

test("participant: '과제 2만' 코드는 과제 1을 시작하지 않고, 과제 2 완료 후 사후 설문으로 안내된다", withBackend(
  { participant_codes: [code("90000003", { task_plan: "2", consented_at: "2026-11-01T00:00:00Z", task2_session_id: "s2", task2_status: "started" })], sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "agree" }], messages: userMessages("s2", 10) },
  async (backend) => {
    const done = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", finalChoice: "agree", finalReason: "토론해 보니 이유가 충분합니다", finalSolution: "기본은 다수 보호, 탑승자에게 사전 고지", complete: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.nextTask, null);
    const back = await call(participantPOST, { action: "start", code: "90000003" });
    assert.equal(back.body.nextTask, null);
    assert.equal(back.body.sessionId, null);
    assert.equal(backend.db.sessions.filter((s) => s.task_code === "TASK_1_DESERT").length, 0);
  },
));

test("participant: '과제 1만' 코드는 과제 2를 시작할 수 없다", withBackend(
  { participant_codes: [code("90000004", { task_plan: "1", status: "task_completed", consented_at: "2026-11-01T00:00:00Z", session_id: "s1" })], sessions: [session("s1", "TASK_1_DESERT", "complete")] },
  async () => {
    const res = await call(participantPOST, { action: "start", code: "90000004", taskCode: "TASK_2_CONFLICT" });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /과제 2가 배정되지 않았습니다/);
  },
));

test("result: '과제 2 → 과제 1'에서 과제 2를 마치면 과제 1로 안내한다", withBackend(
  { participant_codes: [code("90000005", { task_plan: "2-1", consented_at: "x", task2_session_id: "s2", task2_status: "started" })], sessions: [session("s2", "TASK_2_CONFLICT")], task2_opinions: [{ session_id: "s2", initial_choice: "disagree" }], messages: userMessages("s2", 10) },
  async () => {
    const res = await call(resultPOST, { sessionId: "s2", taskCode: "TASK_2_CONFLICT", finalChoice: "disagree", finalReason: "토론해 보니 이유가 충분합니다", finalSolution: "기본은 다수 보호, 탑승자에게 사전 고지", complete: true });
    assert.equal(res.body.nextTask, "TASK_1_DESERT");
    assert.equal(res.body.nextPath, "/");
  },
));

/* ---------------- 관리자 API ---------------- */
test("admin: 비밀번호가 틀리거나 토큰이 없으면 거부한다", withBackend({ participant_codes: [code("90000001")] }, async () => {
  assert.equal((await call(adminPOST, { action: "login", password: "wrong" })).status, 401);
  assert.equal((await call(adminPOST, { action: "list" })).status, 401);
  assert.equal((await call(adminPOST, { action: "list" }, { Authorization: "Bearer abc.def" })).status, 401);
}));

test("admin: 진행 현황 목록을 과제별 상태와 소요 시간으로 요약한다", withBackend(
  {
    participant_codes: [
      code("90000001", { status: "task_completed", session_id: "s1", consented_at: "2026-11-20T00:00:00Z", task2_session_id: "s2", task2_status: "started" }),
      code("90000002", { task_plan: "2" }),
    ],
    sessions: [
      session("s1", "TASK_1_DESERT", "complete", { started_at: "2026-11-20T00:00:00Z", completed_at: "2026-11-20T00:20:30Z" }),
      session("s2", "TASK_2_CONFLICT", "active", { current_stage: "intro" }),
    ],
  },
  async () => {
    const res = await call(adminPOST, { action: "list" }, await token());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [a, b] = res.body.participants;
    assert.equal(a.task1.status, "완료");
    assert.equal(a.task1.durationSec, 1230);
    assert.equal(a.task2.status, "진행 중");
    assert.equal(a.overall, "진행 중");
    assert.equal(a.planLocked, true);
    assert.equal(b.task1.status, "미배정");
    assert.equal(b.task2.status, "시작 전");
    assert.equal(b.overall, "시작 전");
  },
));

test("admin: 같은 숫자 8개 코드는 테스트 코드로 표시하고, 새 코드로는 만들지 않는다", withBackend(
  { participant_codes: [code("11111111"), code("90000001")] },
  async () => {
    assert.equal(isTestCode("11111111"), true);
    assert.equal(isTestCode("00000000"), true);
    assert.equal(isTestCode("11111112"), false);
    assert.equal(isTestCode("1111111"), false);
    const res = await call(adminPOST, { action: "list" }, await token());
    const byCode = Object.fromEntries(res.body.participants.map((p) => [p.code, p.test]));
    assert.deepEqual(byCode, { 11111111: true, 90000001: false });
    const created = await call(adminPOST, { action: "createCodes", count: 50, plan: "1-2" }, await token());
    assert.equal(created.status, 200);
    assert.ok(created.body.codes.every((c) => !isTestCode(c)));
  },
));

test("admin: 과제 배정은 아직 과제를 시작하지 않은 코드만 바꾼다", withBackend(
  { participant_codes: [code("90000001"), code("90000002", { session_id: "s1", status: "started" })], sessions: [session("s1", "TASK_1_DESERT")] },
  async (backend) => {
    const res = await call(adminPOST, { action: "setPlan", codes: ["90000001", "90000002", "99999999"], plan: "2-1" }, await token());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.updated, ["90000001"]);
    assert.deepEqual(res.body.locked, ["90000002"]);
    assert.deepEqual(res.body.notFound, ["99999999"]);
    assert.equal(backend.db.participant_codes[0].task_plan, "2-1");
    assert.equal(backend.db.participant_codes[1].task_plan, "1-2");
    assert.equal((await call(adminPOST, { action: "setPlan", codes: ["90000001"], plan: "3" }, await token())).status, 400);
  },
));

test("admin: 내보내기는 선택한 참가자의 대화·선택·세션을 모두 담는다", withBackend(
  {
    participant_codes: [code("90000001", { status: "task_completed", session_id: "s1", task2_session_id: "s2", task2_status: "task_completed" }), code("90000002")],
    sessions: [session("s1", "TASK_1_DESERT", "complete"), session("s2", "TASK_2_CONFLICT", "complete")],
    task1_rankings: [{ session_id: "s1", initial_ranking: ["a"], final_ranking: ["b"] }],
    task2_opinions: [{ session_id: "s2", initial_choice: "agree", final_choice: "disagree", final_solution: "해결" }],
    messages: [...userMessages("s1", 2), ...userMessages("s2", 1)],
    events: [{ id: 1, session_id: "s1", event_type: "x", payload: {}, created_at: "2026-11-20T00:00:00Z" }],
  },
  async () => {
    const res = await call(adminPOST, { action: "export", codes: ["90000001"] }, await token());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.records.length, 1);
    const [r] = res.body.records;
    assert.equal(r.summary.code, "90000001");
    assert.equal(r.task1.messages.length, 4);
    assert.equal(r.task2.messages.length, 2);
    assert.deepEqual(r.task1.ranking.final_ranking, ["b"]);
    assert.equal(r.task2.opinion.final_solution, "해결");
    assert.equal(r.task1.events.length, 1);
  },
));

test("admin: 참가자 코드를 만든다", withBackend({}, async (backend) => {
  const res = await call(adminPOST, { action: "createCodes", count: 5, plan: "2" }, await token());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.codes.length, 5);
  assert.ok(res.body.codes.every((c) => /^\d{8}$/.test(c)));
  assert.ok(backend.db.participant_codes.every((c) => c.task_plan === "2"));
}));

test("admin: 선택한 참가자 참여 중단 — 코드로 못 들어오고 진행 중 세션도 멈추며, 재개하면 이어서 할 수 있다", withBackend(
  {
    participant_codes: [code("90000001"), code("90000002", { session_id: "s1", status: "started", consented_at: "2026-11-20T00:00:00Z" })],
    sessions: [session("s1", "TASK_1_DESERT")],
  },
  async (backend) => {
    const h = await token();
    let res = await call(adminPOST, { action: "setWithdrawn", codes: ["90000001", "90000002", "99999999"], withdrawn: true }, h);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.updated, res.body.notFound], [["90000001", "90000002"], ["99999999"]]);
    assert.ok(backend.db.participant_codes.every((c) => c.withdrawn_at));
    assert.equal(backend.db.participant_codes[1].status, "started", "진행 기록은 그대로");
    assert.equal(backend.db.sessions[0].status, "withdrawn", "진행 중 세션은 멈춤");

    const blocked = await call(participantPOST, { action: "validate", code: "90000001" });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /중단/);
    const list = await call(adminPOST, { action: "list" }, h);
    assert.deepEqual(list.body.participants.map((p) => p.overall), ["참여 중단", "참여 중단"]);
    assert.equal((await call(adminPOST, { action: "setPlan", codes: ["90000001"], plan: "2-1" }, h)).body.locked[0], "90000001", "중단한 코드는 배정도 잠김");

    // 이미 중단한 코드를 다시 중단하면 그대로
    assert.deepEqual((await call(adminPOST, { action: "setWithdrawn", codes: ["90000001"], withdrawn: true }, h)).body.unchanged, ["90000001"]);

    res = await call(adminPOST, { action: "setWithdrawn", codes: ["90000002"], withdrawn: false }, h);
    assert.deepEqual(res.body.updated, ["90000002"]);
    assert.equal(backend.db.participant_codes[1].withdrawn_at, null);
    assert.equal(backend.db.sessions[0].status, "active", "재개하면 세션도 다시 진행");
    assert.equal((await call(participantPOST, { action: "validate", code: "90000002" })).status, 200);
    assert.equal((await call(participantPOST, { action: "validate", code: "90000001" })).status, 403, "선택하지 않은 코드는 계속 중단");
    assert.equal((await call(adminPOST, { action: "setWithdrawn", codes: ["90000001"], withdrawn: true })).status, 401, "관리자만");
  },
));
