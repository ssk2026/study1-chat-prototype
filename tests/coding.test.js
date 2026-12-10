import test from "node:test";
import assert from "node:assert/strict";
import { call, createBackend } from "./helpers/fake-backend.js";
import { POST as adminPOST } from "../api/admin.js";
import { POST as coderPOST } from "../api/coder.js";
import { cohenKappa, compareCoders } from "../lib/agreement.js";

const S1 = "aaaaaaaa-0000-4000-8000-000000000001";
const S2 = "aaaaaaaa-0000-4000-8000-000000000002";
const SX = "aaaaaaaa-0000-4000-8000-000000000009";
const LABELS = [
  { id: "dominant", hotkey: 1, name: "지배적 발언", description: "", examples: "", color: "#c2410c", active: true, sort_order: 1 },
  { id: "yielding", hotkey: 2, name: "양보 발언", description: "", examples: "", color: "#2563eb", active: true, sort_order: 2 },
  { id: "hostile", hotkey: 3, name: "적대적 발언", description: "", examples: "", color: "#b91c1c", active: true, sort_order: 3 },
  { id: "friendly", hotkey: 4, name: "친화적 발언", description: "", examples: "", color: "#15803d", active: true, sort_order: 4 },
];
const msg = (id, session, role, content, cid, at) => ({ id, session_id: session, role, content, client_message_id: role === "assistant" ? `${cid}:assistant` : cid, created_at: at });
function seed(extra = {}) {
  return {
    coders: [{ id: "101", name: "코더1", active: true }, { id: "202", name: "코더2", active: true }, { id: "303", name: "퇴직", active: false }],
    coding_labels: structuredClone(LABELS),
    participant_codes: [
      { code: "90000001", session_id: S1, task2_session_id: S2 },
      { code: "90000002", session_id: SX, task2_session_id: null },
    ],
    sessions: [{ id: S1 }, { id: S2 }, { id: SX }],
    messages: [
      msg(1, S1, "user", "제 말이 맞으니까 손전등을 1위로 하세요.", "u1", "2026-11-20T00:00:01Z"),
      msg(2, S1, "assistant", "좋은 생각이에요. 그래도 거울도 중요해요.", "u1", "2026-11-20T00:00:02Z"),
      msg(3, S1, "user", "알겠어요, 거울을 올릴게요.", "u2", "2026-11-20T00:00:03Z"),
      msg(4, S1, "assistant", "고마워요!", "u2", "2026-11-20T00:00:04Z"),
      msg(5, S1, "user", "응답 실패한 메시지", "u3", "2026-11-20T00:00:05Z"),
      msg(6, S2, "user", "반려견은 두고 가요.", "v1", "2026-11-21T00:00:01Z"),
      msg(7, S2, "assistant", "그건 너무 이기적인 생각 아닌가요?", "v1", "2026-11-21T00:00:02Z"),
      msg(9, SX, "user", "다른 참가자 메시지", "x1", "2026-11-22T00:00:01Z"),
      msg(10, SX, "assistant", "다른 참가자 응답", "x1", "2026-11-22T00:00:02Z"),
    ],
    // 기존 테스트는 두 과제를 모두 코딩하는 설정으로 돌립니다. 기본(과제 1만)은 'task scope' 테스트에서 확인합니다.
    coding_settings: [{ key: "task_scope", value: "ALL" }],
    ...extra,
  };
}
function withBackend(seedData, fn) {
  return async () => {
    const backend = createBackend(seedData);
    const restore = backend.install();
    try { await fn(backend); } finally { restore(); }
  };
}
async function loginCoder(id) {
  const res = await call(coderPOST, { action: "login", coderId: id });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { Authorization: `Bearer ${res.body.token}` };
}
async function loginAdmin() {
  const res = await call(adminPOST, { action: "login", password: "test-admin-password" });
  return { Authorization: `Bearer ${res.body.token}` };
}
const code = (h, messageId, labelId, start, end) => call(coderPOST, { action: "addCoding", code: "90000001", messageId, labelId, start, end }, h);

/* ---------------- 일치율 계산 ---------------- */
test("agreement: Cohen's kappa 계산", () => {
  assert.equal(cohenKappa({ both: 0, aOnly: 0, bOnly: 0, neither: 10 }), 1);
  // 교과서 예: po=0.7, pe=0.5 → kappa=0.4
  assert.equal(Math.round(cohenKappa({ both: 20, aOnly: 5, bOnly: 10, neither: 15 }) * 1000) / 1000, 0.4);
});

test("agreement: 같은 메시지에 같은 레이블이면 드래그 범위가 달라도 일치, 다르면 불일치 목록에 근거와 함께 나온다", () => {
  const messages = [{ id: 1, role: "user", content: "aaa" }, { id: 2, role: "assistant", content: "bbb" }, { id: 3, role: "user", content: "ccc" }];
  const A = [{ message_id: 1, label_id: "dominant", speaker: "participant", quote: "aa" }, { message_id: 2, label_id: "friendly", speaker: "ai", quote: "bbb" }];
  const B = [{ message_id: 1, label_id: "dominant", speaker: "participant", quote: "a" }, { message_id: 2, label_id: "hostile", speaker: "ai", quote: "bb" }];
  const r = compareCoders(messages, LABELS, A, B);
  assert.equal(r.units.cells, 12);
  assert.deepEqual([r.overall.both, r.overall.aOnly, r.overall.bOnly, r.overall.neither], [1, 1, 1, 9]);
  assert.equal(r.overall.agreement, 0.833);
  assert.equal(r.overall.positiveAgreement, 0.333);
  assert.deepEqual(r.codedMessages, { agreed: 1, disagreed: 1 });
  assert.equal(r.disagreements[0].messageId, 2);
  assert.deepEqual(r.disagreements[0].coderA, [{ labelId: "friendly", quotes: ["bbb"] }]);
  assert.deepEqual(r.disagreements[0].coderB, [{ labelId: "hostile", quotes: ["bb"] }]);
  assert.equal(r.scores.coderA.participant.dominant, 1);
  assert.equal(r.scores.coderA.ai.friendly, 1);
  assert.equal(r.scores.coderB.ai.hostile, 1);
});

/* ---------------- 로그인 ---------------- */
test("coder: 등록된 활성 코더 번호만 들어올 수 있다", withBackend(seed(), async () => {
  assert.equal((await call(coderPOST, { action: "login", coderId: "999" })).status, 401);
  assert.equal((await call(coderPOST, { action: "login", coderId: "303" })).status, 401, "비활성 코더");
  assert.equal((await call(coderPOST, { action: "participants" })).status, 401, "토큰 없음");
  await loginCoder("101");
}));

test("coder: 관리자가 비활성화하면 이미 받은 토큰도 막힌다", withBackend(seed(), async () => {
  const h = await loginCoder("101");
  await call(adminPOST, { action: "saveCoder", coder: { id: "101", name: "코더1", active: false } }, await loginAdmin());
  assert.equal((await call(coderPOST, { action: "participants" }, h)).status, 401);
}));

/* ---------------- 코딩 ---------------- */
test("coder: 드래그한 메시지로 화자를 정하고, 근거 문장은 메시지에서 서버가 잘라 저장한다", withBackend(seed(), async (backend) => {
  const h = await loginCoder("101");
  const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h);
  assert.deepEqual(conv.body.messages.map((m) => m.id), [1, 2, 3, 4, 6, 7], "응답 실패 메시지(5)는 빠지고, 과제 1 → 과제 2 순서");
  assert.equal(conv.body.messages.at(-1).task_code, "TASK_2_CONFLICT");

  const r1 = await code(h, 1, "dominant", 0, 8);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.coding.speaker, "participant");
  assert.equal(r1.body.coding.quote, "제 말이 맞으니");
  const r2 = await code(h, 7, "hostile", 3, 12);
  assert.equal(r2.body.coding.speaker, "ai");
  assert.equal(r2.body.coding.task_code, "TASK_2_CONFLICT");
  assert.equal(backend.db.codings.length, 2);

  assert.equal((await code(h, 9, "dominant", 0, 2)).status, 404, "다른 참가자의 메시지는 코딩할 수 없다");
  assert.equal((await code(h, 1, "dominant", 5, 999)).status, 400, "메시지 밖 범위");
  assert.equal((await code(h, 1, "unknown", 0, 2)).status, 400, "없는 레이블");
}));

test("coder: 다른 코더의 코딩은 보이지도, 고치거나 지울 수도 없다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  const mine = (await code(h1, 1, "dominant", 0, 4)).body.coding;
  const other = await call(coderPOST, { action: "conversation", code: "90000001" }, h2);
  assert.equal(other.body.codings.length, 0);
  assert.equal((await call(coderPOST, { action: "myCodings" }, h2)).body.codings.length, 0);
  assert.equal((await call(coderPOST, { action: "updateCoding", id: mine.id, labelId: "yielding" }, h2)).status, 404);
  assert.equal((await call(coderPOST, { action: "deleteCoding", id: mine.id }, h2)).status, 404);
  const list = await call(coderPOST, { action: "participants" }, h2);
  assert.equal(list.body.participants[0].completedBy, undefined, "누가 완료했는지는 코더에게 보이지 않는다");
}));

test("coder: 내 코딩의 레이블·근거 범위·메모를 고치고 지울 수 있으며, 완료 후에는 막힌다", withBackend(seed(), async (backend) => {
  const h = await loginCoder("101");
  const c = (await code(h, 2, "friendly", 0, 7)).body.coding;
  assert.equal((await call(coderPOST, { action: "updateCoding", id: c.id, labelId: "dominant", start: 0, end: 5, memo: "다시 보니 지배" }, h)).status, 200);
  assert.deepEqual([backend.db.codings[0].label_id, backend.db.codings[0].quote, backend.db.codings[0].memo], ["dominant", "좋은 생각", "다시 보니 지배"]);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);
  assert.equal((await code(h, 1, "dominant", 0, 2)).status, 409);
  assert.equal((await call(coderPOST, { action: "deleteCoding", id: c.id }, h)).status, 409);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: false }, h);
  assert.equal((await call(coderPOST, { action: "deleteCoding", id: c.id }, h)).status, 200);
  assert.equal(backend.db.codings.length, 0);
}));

/* ---------------- 비교 ---------------- */
test("compare: 내가 완료하기 전에는 막히고, 상대가 완료하기 전에는 내용 없이 대기 상태만 보인다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await code(h1, 1, "dominant", 0, 4);
  await code(h2, 1, "dominant", 2, 6);
  await code(h2, 4, "friendly", 0, 3);
  assert.equal((await call(coderPOST, { action: "compare", code: "90000001" }, h1)).status, 403);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h1);
  const waiting = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  assert.equal(waiting.body.ready, false);
  assert.equal(waiting.body.pairs, undefined, "상대 코딩은 공개되지 않는다");

  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h2);
  const ready = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  assert.equal(ready.body.ready, true);
  const [pair] = ready.body.pairs;
  assert.deepEqual([pair.coderA, pair.coderB], ["101", "202"]);
  assert.deepEqual(pair.codedMessages, { agreed: 1, disagreed: 1 });
  assert.equal(pair.disagreements[0].messageId, 4);
  assert.equal(pair.units.messages, 6);

  const admin = await call(coderPOST, { action: "summary" }, await loginAdmin());
  assert.equal(admin.body.results.length, 1);
  assert.equal(admin.body.results[0].code, "90000001");
}));

/* ---------------- 기준표 ---------------- */
test("codebook: 코더가 레이블 정의를 고치고 새 레이블을 추가할 수 있고, 단축키 중복은 막는다", withBackend(seed(), async (backend) => {
  const h = await loginCoder("101");
  const edit = await call(coderPOST, { action: "saveLabel", label: { id: "dominant", hotkey: 1, name: "지배적 발언", description: "새 정의", examples: "예: 내 말대로 해", color: "#c2410c" } }, h);
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(backend.db.coding_labels[0].description, "새 정의");
  assert.equal(backend.db.coding_labels[0].updated_by, "coder:101");
  assert.equal((await call(coderPOST, { action: "saveLabel", label: { name: "중립", hotkey: 2 } }, h)).status, 409);
  const added = await call(coderPOST, { action: "saveLabel", label: { name: "중립 발언", hotkey: 5, color: "#555555" } }, h);
  assert.equal(added.status, 200);
  assert.equal(added.body.labels.length, 5);
}));

test("코딩 기준표: 매뉴얼 대분류 6개(C·D·H·I·Y·T)를 단축키 1~6으로 두고 기존 레이블 id는 유지한다", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../supabase/migrations/202612060001_coding_manual_categories.sql", import.meta.url), "utf8");
  const rows = [...sql.matchAll(/^\s+\('([a-z_]+)', (\d), '([^']+)',/gm)].map(([, id, hotkey, name]) => ({ id, hotkey: Number(hotkey), name }));
  assert.deepEqual(rows.map((r) => [r.hotkey, r.id, r.name]), [
    [1, "friendly", "친화 (C)"],
    [2, "disconnect", "단절 (D)"],
    [3, "hostile", "적대 (H)"],
    [4, "dominant", "지배 (I)"],
    [5, "yielding", "순종 (Y)"],
    [6, "instrumental", "도구적 요청 (T)"],
  ]);
  for (const id of ["dominant", "yielding", "hostile", "friendly"]) assert.ok(rows.some((r) => r.id === id), `기존 id ${id} 유지`);
  assert.match(sql, /update public\.coding_labels set hotkey = null/, "단축키 충돌을 피하려고 먼저 비운다");
});

test("coder: AI의 첫 메시지(화면 고정 문구)도 과제마다 맨 앞에 나오고 코딩할 수 있다", withBackend(
  seed({
    task1_rankings: [{
      session_id: S1,
      initial_ranking: ["손전등", "나침반", "소형 거울", "낙하산", "권총", "두꺼운 외투", "접이식 칼", "응급처치함", "우비", "선글라스"],
      ai_ranking: ["소형 거울", "낙하산", "나침반", "두꺼운 외투", "손전등", "응급처치함", "접이식 칼", "우비", "선글라스", "권총"],
    }],
    task2_opinions: [{ session_id: S2, initial_choice: "agree" }],
  }),
  async (backend) => {
    const { task1GreetingText } = await import("../lib/task1.js");
    const { task2OpeningText } = await import("../lib/task2.js");
    const h = await loginCoder("101");
    const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h);
    assert.deepEqual(conv.body.messages.map((m) => m.id), [-1, 1, 2, 3, 4, -2, 6, 7], "과제마다 첫 메시지가 맨 앞");
    const [t1, , , , , t2] = conv.body.messages;
    assert.equal(t1.role, "assistant");
    assert.equal(t1.opening, true);
    assert.equal(t1.content, task1GreetingText(backend.db.task1_rankings[0].initial_ranking, backend.db.task1_rankings[0].ai_ranking));
    assert.equal(t2.task_code, "TASK_2_CONFLICT");
    assert.equal(t2.content, task2OpeningText("agree").join("\n"));

    const coded = await code(h, -1, "friendly", 0, 6);
    assert.equal(coded.status, 200, JSON.stringify(coded.body));
    assert.equal(coded.body.coding.speaker, "ai");
    assert.equal(coded.body.coding.quote, "안녕하세요!");
    assert.equal(coded.body.coding.session_id, S1);
    assert.equal((await code(h, -2, "dominant", 0, 5)).body.coding.task_code, "TASK_2_CONFLICT");
  },
));

test("coder: 대화가 시작되지 않은 과제에는 첫 메시지를 넣지 않는다", withBackend(
  (() => {
    const data = seed({ task2_opinions: [{ session_id: S2, initial_choice: "agree" }] });
    data.messages = data.messages.filter((m) => m.session_id !== S2); // 과제 2는 초기 의견만 내고 대화 전
    return data;
  })(),
  async () => {
    const h = await loginCoder("101");
    const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h);
    assert.ok(!conv.body.messages.some((m) => m.task_code === "TASK_2_CONFLICT"), "대화 전인 과제 2는 첫 메시지도 없음");
  },
));

/* ---------------- 불일치 합의 ---------------- */
async function bothCompleted() {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await code(h1, 1, "dominant", 0, 4); // 메시지 1: 둘 다 지배 → 일치
  await code(h2, 1, "dominant", 2, 6);
  await code(h1, 3, "yielding", 0, 4); // 메시지 3: 101 순종 / 202 지배 → 불일치
  await code(h2, 3, "dominant", 0, 4);
  await code(h2, 4, "friendly", 0, 3); // 메시지 4: 202만 친화 → 불일치
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h1);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h2);
  return { h1, h2 };
}

test("consensus: 불일치 메시지만 각 코더의 레이블·근거와 함께 보이고, 코더 이름이 붙는다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  assert.equal((await call(coderPOST, { action: "consensus", code: "90000001" }, h1)).status, 403, "완료 전에는 막힘");
  await bothCompleted();
  const res = await call(coderPOST, { action: "consensus", code: "90000001" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.items.filter((i) => !i.agreed).map((i) => i.messageId), [3, 4]);
  assert.deepEqual(res.body.items.map((i) => [i.messageId, i.kind]), [[1, "agreed"], [2, "agreed"], [3, "pending"], [4, "pending"], [6, "agreed"], [7, "agreed"]], "대화 전체가 온다");
  assert.deepEqual(res.body.coders, [{ coderId: "101", name: "코더1" }, { coderId: "202", name: "코더2" }]);
  const m3 = res.body.items.find((i) => i.messageId === 3);
  assert.deepEqual(m3.coders[0].spans.map((s) => [s.label_id, s.start_offset, s.end_offset]), [["yielding", 0, 4]], "드래그 범위");
  assert.deepEqual(m3.coders.map((c) => [c.name, c.labels.map((l) => l.labelId)]), [["코더1", ["yielding"]], ["코더2", ["dominant"]]]);
  assert.equal(m3.status, "pending");
  assert.deepEqual(res.body.progress, { disagreed: 2, decided: 0, pending: 2, modified: 0 });
  // 일치한 메시지 1(참가자 · 지배)만 최종 값에 들어감
  assert.equal(res.body.finalScores.participant.dominant, 1);
  assert.equal(res.body.finalScores.participant.yielding, 0);

  const compare = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  assert.deepEqual(compare.body.coderNames, { 101: "코더1", 202: "코더2" });
}));

test("consensus: 각자 근거는 자기 것만 저장되고, 최종 결정하면 최종 값에 반영되며 일치율은 그대로다", withBackend(seed(), async (backend) => {
  const { h1, h2 } = await bothCompleted();
  const before = (await call(coderPOST, { action: "compare", code: "90000001" }, h1)).body.pairs[0].overall;

  assert.equal((await call(coderPOST, { action: "saveConsensusNote", code: "90000001", messageId: 3, rationale: "제안을 받아들였다" }, h1)).status, 200);
  await call(coderPOST, { action: "saveConsensusNote", code: "90000001", messageId: 3, rationale: "결정을 주도했다" }, h2);
  assert.equal(backend.db.coding_consensus_notes.length, 2);

  assert.equal((await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, labels: ["yielding"], rationale: "" }, h2)).status, 400, "최종 근거 필수");
  assert.equal((await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, labels: ["nope"], rationale: "x" }, h2)).status, 400, "없는 레이블");
  const decided = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, labels: ["yielding"], rationale: "AI 제안을 수용한 발화(Y1)" }, h2);
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  const m3 = decided.body.items.find((i) => i.messageId === 3);
  assert.deepEqual(m3.coders.map((c) => c.rationale), ["제안을 받아들였다", "결정을 주도했다"]);
  assert.equal(m3.status, "decided");
  assert.equal(m3.decision.decidedByName, "코더2");
  assert.deepEqual(decided.body.progress, { disagreed: 2, decided: 1, pending: 1, modified: 0 });
  assert.equal(decided.body.finalScores.participant.yielding, 1, "합의한 레이블이 최종 값에 반영");

  // '해당 없음'(빈 레이블)도 결정할 수 있다
  const none = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 4, labels: [], rationale: "관계 신호 없음" }, h1);
  assert.deepEqual(none.body.progress, { disagreed: 2, decided: 2, pending: 0, modified: 0 });
  assert.equal(none.body.finalScores.ai.friendly, 0);

  const after = (await call(coderPOST, { action: "compare", code: "90000001" }, h1)).body.pairs[0].overall;
  assert.deepEqual(after, before, "일치율·kappa는 합의 전 코딩 기준 그대로");

  const summary = await call(coderPOST, { action: "summary" }, h1);
  assert.deepEqual(summary.body.results[0].consensus, { disagreed: 2, decided: 2 });
  assert.deepEqual([summary.body.results[0].nameA, summary.body.results[0].nameB], ["코더1", "코더2"]);

  const cleared = await call(coderPOST, { action: "clearConsensusDecision", code: "90000001", messageId: 4 }, h1);
  assert.equal(cleared.body.progress.pending, 1, "결정 취소");

  const exported = await call(adminPOST, { action: "export", codes: ["90000001"] }, await loginAdmin());
  const rows = exported.body.finalCodings;
  assert.deepEqual(rows.map((r) => [r.messageId, r.status, r.finalLabels]), [[1, "agreed", ["dominant"]], [2, "agreed", []], [3, "decided", ["yielding"]], [4, "pending", null], [6, "agreed", []], [7, "agreed", []]]);
}));

test("consensus: 관리자는 볼 수만 있고, 완료하지 않은 코더는 저장할 수 없다", withBackend(
  seed({ coders: [{ id: "101", name: "코더1", active: true }, { id: "202", name: "코더2", active: true }, { id: "404", name: "코더3", active: true }] }),
  async () => {
    await bothCompleted();
    assert.equal((await call(coderPOST, { action: "consensus", code: "90000001" }, await loginAdmin())).status, 200);
    assert.equal((await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, labels: [], rationale: "x" }, await loginAdmin())).status, 403);
    const h3 = await loginCoder("404");
    assert.equal((await call(coderPOST, { action: "saveConsensusNote", code: "90000001", messageId: 3, rationale: "x" }, h3)).status, 403);
  },
));

/* ---------------- 코딩 차수 ---------------- */
test("rounds: 관리자가 차수별 참가자를 정하고(옮기기·빼기), 코더 목록에 차수가 붙는다", withBackend(
  seed({
    participant_codes: [
      { code: "90000001", session_id: S1, task2_session_id: S2 },
      { code: "90000002", session_id: SX, task2_session_id: null },
      { code: "11111111", session_id: "aaaaaaaa-0000-4000-8000-00000000000t", task2_session_id: null },
      { code: "90000003", session_id: null, task2_session_id: null },
    ],
    messages: [
      ...seed().messages,
      msg(20, "aaaaaaaa-0000-4000-8000-00000000000t", "user", "테스트", "t1", "2026-11-23T00:00:01Z"),
      msg(21, "aaaaaaaa-0000-4000-8000-00000000000t", "assistant", "테스트 응답", "t1", "2026-11-23T00:00:02Z"),
    ],
  }),
  async () => {
    const admin = await loginAdmin();
    let res = await call(adminPOST, { action: "codingRounds" }, admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.rounds, []);
    assert.deepEqual(res.body.unassigned, ["90000001", "90000002"], "대화가 있는 실제 참가자만 (테스트 코드·대화 없는 코드 제외)");

    assert.equal((await call(adminPOST, { action: "setRoundMembers", round: 0, add: ["90000001"] }, admin)).status, 400);
    assert.equal((await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["12345678"] }, admin)).status, 400, "없는 코드");

    res = await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["90000001"] }, admin);
    await call(adminPOST, { action: "setRoundMembers", round: 2, add: ["90000002"] }, admin);
    res = await call(adminPOST, { action: "codingRounds" }, admin);
    assert.deepEqual(res.body.rounds.map((r) => [r.round, r.codes.map((c) => c.code)]), [[1, ["90000001"]], [2, ["90000002"]]]);
    assert.deepEqual(res.body.unassigned, []);

    res = await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["90000002"] }, admin);
    assert.deepEqual(res.body.rounds.map((r) => [r.round, r.codes.map((c) => c.code)]), [[1, ["90000001", "90000002"]]], "다른 차수에서 옮겨 옴");
    res = await call(adminPOST, { action: "setRoundMembers", round: 1, remove: ["90000002"] }, admin);
    assert.deepEqual(res.body.unassigned, ["90000002"]);

    const list = await call(coderPOST, { action: "participants" }, await loginCoder("101"));
    assert.deepEqual(list.body.participants.map((p) => [p.code, p.round]), [["90000001", 1]], "차수가 있으면 차수에 넣은 참가자만");
    assert.equal((await call(adminPOST, { action: "codingRounds" })).status, 401, "관리자만");
  },
));

test("rounds: 차수 보고서에 차수 전체 신뢰도·참가자별 신뢰도·불일치 항목·최종 값이 담긴다", withBackend(seed(), async () => {
  const admin = await loginAdmin();
  await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["90000001", "90000002"] }, admin);
  const { h1 } = await bothCompleted();
  await call(coderPOST, { action: "saveConsensusNote", code: "90000001", messageId: 3, rationale: "수용" }, h1);
  await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, labels: ["yielding"], rationale: "Y1" }, h1);

  const res = await call(adminPOST, { action: "roundReport", round: 1 }, admin);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const r = res.body;
  assert.deepEqual(r.codes, ["90000001", "90000002"]);
  assert.deepEqual(r.participants.map((p) => [p.code, p.ready]), [["90000001", true], ["90000002", false]], "두 코더가 완료하지 않은 참가자는 대기");
  assert.deepEqual([r.participants[0].disagreed, r.participants[0].decided, r.participants[0].pending], [2, 1, 1]);
  assert.equal(r.participants[0].finalScores.participant.yielding, 1);

  const pair = (await call(coderPOST, { action: "compare", code: "90000001" }, h1)).body.pairs[0].overall;
  assert.deepEqual(r.reliability.map((x) => x.scope), [null, "TASK_1_DESERT", "TASK_2_CONFLICT"], "전체 · 과제 1 · 과제 2");
  assert.deepEqual([r.reliability[0].coderA, r.reliability[0].coderB, r.reliability[0].participants], ["101", "202", 1]);
  // 과제별 칸 수의 합 = 전체 칸 수
  assert.equal(r.reliability[1].overall.cells + r.reliability[2].overall.cells, r.reliability[0].overall.cells);
  assert.equal(r.reliability[1].perLabel.find((l) => l.labelId === "dominant").both, 1, "과제 1 메시지의 일치");
  assert.equal(r.reliability[2].perLabel.find((l) => l.labelId === "dominant").both, 0);
  assert.deepEqual(r.pairs.map((x) => x.scope), [null, "TASK_1_DESERT", "TASK_2_CONFLICT"]);
  assert.equal(r.reliability[0].overall.kappa, pair.kappa, "참가자 한 명이면 차수 전체 = 참가자 값");
  assert.equal(r.reliability[0].overall.agreement, pair.agreement);
  assert.equal(r.reliability[0].perLabel.find((l) => l.labelId === "dominant").both, 1);
  assert.deepEqual(r.coderNames, { 101: "코더1", 202: "코더2" });

  assert.deepEqual(r.disagreements.map((d) => [d.messageId, d.status]), [[3, "decided"], [4, "pending"]]);
  assert.equal(r.disagreements[0].coders[0].rationale, "수용");
  assert.equal(r.finalCodings.length, 6);
  assert.equal((await call(adminPOST, { action: "roundReport", round: 3 }, admin)).body.codes.length, 0);
}));

test("rounds: 차수 표 마이그레이션 전에도 코딩 목록은 열리고, 관리자에게는 어떤 표가 없는지 알려 준다", withBackend(seed({ coding_round_members: null }), async () => {
  const list = await call(coderPOST, { action: "participants" }, await loginCoder("101"));
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.participants.map((p) => p.round), [null, null]);
  const rounds = await call(adminPOST, { action: "codingRounds" }, await loginAdmin());
  assert.equal(rounds.status, 503);
  assert.match(rounds.body.error, /coding_round_members/);
}));

test("consensus: 단위는 메시지 — 같은 범주를 여러 번 드래그해도 1번, 여러 범주는 함께, 범주 구성이 다르면 불일치", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  // 메시지 1 "제 말이 맞으니까 손전등을 1위로 하세요.": 101은 지배를 두 번 드래그, 202는 한 번 → 메시지 단위로는 일치
  await code(h1, 1, "dominant", 0, 8);
  await code(h1, 1, "dominant", 9, 20);
  await code(h2, 1, "dominant", 0, 8);
  // 메시지 3: 101은 순종 + 친화, 202는 순종만 → 불일치
  await code(h1, 3, "yielding", 0, 4);
  await code(h1, 3, "friendly", 0, 4);
  await code(h2, 3, "yielding", 0, 4);
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);

  const conv = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  assert.equal(conv.body.pairs[0].scores.coderA.participant.dominant, 1, "코딩 점수도 메시지 단위");

  let res = await call(coderPOST, { action: "consensus", code: "90000001" }, h1);
  assert.deepEqual(res.body.items.filter((i) => !i.agreed).map((i) => i.messageId), [3]);
  const first = res.body.items[0];
  assert.deepEqual(first.coders.map((c) => c.counts), [{ dominant: 1 }, { dominant: 1 }]);
  assert.equal(first.coders[0].labels[0].count, 2, "드래그 횟수는 정보로 남음");
  assert.equal(first.kind, "agreed");
  assert.equal(res.body.finalScores.participant.dominant, 1);
  assert.equal(res.body.finalScores.participant.yielding, 0, "미합의는 빠짐");
  assert.deepEqual((await call(coderPOST, { action: "summary" }, h1)).body.results[0].consensus, { disagreed: 1, decided: 0 });

  assert.equal((await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { yielding: -1 }, rationale: "x" }, h1)).status, 400);
  res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { yielding: 2, friendly: 1, hostile: 0 }, rationale: "둘 다 있음" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const item = res.body.items.find((i) => i.messageId === 3);
  assert.deepEqual(item.decision.counts, { yielding: 1, friendly: 1 }, "2를 보내도 1로 저장");
  assert.equal(res.body.finalScores.participant.yielding, 1);
  assert.equal(res.body.finalScores.participant.friendly, 1);

  // 일치한 값과 같은 값으로 저장하면 '일치→수정'이 아니라 '일치'
  res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 1, counts: { dominant: 1 }, rationale: "확인" }, h1);
  assert.equal(res.body.items[0].kind, "agreed");

  const exported = await call(adminPOST, { action: "export", codes: ["90000001"] }, await loginAdmin());
  assert.deepEqual(exported.body.finalCodings.map((r) => [r.taskCode, r.turn, r.role, r.finalCounts]), [
    ["TASK_1_DESERT", 1, "user", { dominant: 1 }],
    ["TASK_1_DESERT", 1, "assistant", {}],
    ["TASK_1_DESERT", 2, "user", { yielding: 1, friendly: 1 }],
    ["TASK_1_DESERT", 2, "assistant", {}],
    ["TASK_2_CONFLICT", 1, "user", {}],
    ["TASK_2_CONFLICT", 1, "assistant", {}],
  ]);
}));

test("consensus: 예전에 개수로 저장한 결정(반복 범주)도 1로 읽는다", withBackend(seed(), async (backend) => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await code(h1, 1, "dominant", 0, 8);
  await code(h2, 1, "hostile", 0, 8);
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);
  backend.db.coding_consensus.push({ participant_code: "90000001", message_id: 1, task_code: "TASK_1_DESERT", session_id: null, final_labels: ["dominant", "dominant"], rationale: "옛 값", decided_by: "101", decided_at: "2026-12-01T00:00:00Z" });
  const res = await call(coderPOST, { action: "consensus", code: "90000001" }, h1);
  assert.deepEqual(res.body.items[0].finalCounts, { dominant: 1 });
  assert.equal(res.body.finalScores.participant.dominant, 1);
}));

test("coder: 코딩마다 메모와 '경계' 표시를 저장하고, 합의 화면에서 함께 보인다", withBackend(seed(), async (backend) => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  const added = await code(h1, 3, "yielding", 0, 4);
  const id = added.body.coding.id;
  assert.equal((await call(coderPOST, { action: "updateCoding", id, memo: "Y1인지 애매함", boundary: true }, h1)).status, 200);
  const row = backend.db.codings.find((c) => c.id === id);
  assert.deepEqual([row.memo, row.boundary], ["Y1인지 애매함", true]);
  const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h1);
  assert.equal(conv.body.codings[0].boundary, true);
  await call(coderPOST, { action: "updateCoding", id, boundary: false }, h1);
  assert.equal(row.boundary, false, "경계 표시 해제");
  await call(coderPOST, { action: "updateCoding", id, boundary: true }, h1);
  assert.equal((await call(coderPOST, { action: "updateCoding", id, boundary: true }, h2)).status, 404, "다른 코더는 못 바꿈");

  await code(h2, 3, "dominant", 0, 4);
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);
  const res = await call(coderPOST, { action: "consensus", code: "90000001" }, h2);
  const mine = res.body.items.find((i) => i.messageId === 3).coders.find((c) => c.coderId === "101");
  assert.deepEqual(mine.labels.map((l) => [l.labelId, l.boundary, l.memos]), [["yielding", true, ["Y1인지 애매함"]]]);
}));

test("rounds: 차수를 정하면 코더에게는 차수에 넣은 참가자만 보이고, 나머지는 열거나 코딩할 수 없다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  let list = await call(coderPOST, { action: "participants" }, h1);
  assert.deepEqual(list.body.participants.map((p) => p.code), ["90000001", "90000002"], "차수가 없으면 전원");

  const admin = await loginAdmin();
  await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["90000001"] }, admin);
  list = await call(coderPOST, { action: "participants" }, h1);
  assert.deepEqual(list.body.participants.map((p) => p.code), ["90000001"]);
  assert.equal((await call(coderPOST, { action: "conversation", code: "90000001" }, h1)).status, 200);
  assert.equal((await call(coderPOST, { action: "conversation", code: "90000002" }, h1)).status, 403);
  assert.equal((await call(coderPOST, { action: "addCoding", code: "90000002", messageId: 9, labelId: "dominant", start: 0, end: 2 }, h1)).status, 403);
  assert.equal((await call(coderPOST, { action: "addCoding", code: "90000001", messageId: 1, labelId: "dominant", start: 0, end: 2 }, h1)).status, 200);

  const rounds = await call(adminPOST, { action: "codingRounds" }, admin);
  assert.deepEqual(rounds.body.unassigned, ["90000002"], "관리자는 미배정도 봄");
}));

test("compare: 신뢰도를 전체 · 과제 1 · 과제 2로 나눠 보고, 요약에 여러 참가자를 합친 값이 나온다", withBackend(seed(), async () => {
  const { h1 } = await bothCompleted();
  // bothCompleted: 과제 1 메시지 1 일치(지배), 3 불일치, 4 불일치 / 과제 2는 코딩 없음
  const all = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  const t1 = await call(coderPOST, { action: "compare", code: "90000001", task: "TASK_1_DESERT" }, h1);
  const t2 = await call(coderPOST, { action: "compare", code: "90000001", task: "TASK_2_CONFLICT" }, h1);
  assert.equal(t1.body.task, "TASK_1_DESERT");
  const cells = (r) => r.body.pairs[0].units.cells;
  assert.equal(cells(t1) + cells(t2), cells(all));
  assert.equal(t2.body.pairs[0].overall.both + t2.body.pairs[0].overall.aOnly + t2.body.pairs[0].overall.bOnly, 0, "과제 2는 코딩 없음");
  assert.equal(t1.body.pairs[0].disagreements.length, 2);
  assert.equal((await call(coderPOST, { action: "compare", code: "90000001", task: "TASK_9" }, h1)).status, 400);

  const summary = await call(coderPOST, { action: "summary", task: "TASK_1_DESERT" }, h1);
  assert.equal(summary.body.task, "TASK_1_DESERT");
  assert.equal(summary.body.results[0].kappa, t1.body.pairs[0].overall.kappa);
  assert.deepEqual(summary.body.results[0].consensus, { disagreed: 2, decided: 0 });
  assert.equal(summary.body.totals.length, 1);
  assert.deepEqual([summary.body.totals[0].participants, summary.body.totals[0].kappa], [1, t1.body.pairs[0].overall.kappa], "참가자 한 명이면 합계 = 참가자 값");
  const summary2 = await call(coderPOST, { action: "summary", task: "TASK_2_CONFLICT" }, h1);
  assert.deepEqual(summary2.body.results[0].consensus, { disagreed: 0, decided: 0 });
}));

test("consensus: 두 코더가 일치한 메시지도 최종 값을 고칠 수 있고, 일치→수정 · 불일치→합의가 구분된다", withBackend(seed(), async () => {
  const { h1, h2 } = await bothCompleted();
  // 메시지 1: 둘 다 지배 → 일치였지만 논의 후 지배 + 친화로 수정
  let res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 1, counts: { dominant: 1, friendly: 1 }, rationale: "논의 후 친화도 있다고 봄" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // 메시지 3: 불일치 → 합의
  res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { yielding: 1 }, rationale: "Y1" }, h2);
  const kinds = Object.fromEntries(res.body.items.map((i) => [i.messageId, i.kind]));
  assert.deepEqual(kinds, { 1: "modified", 2: "agreed", 3: "resolved", 4: "pending", 6: "agreed", 7: "agreed" });
  assert.deepEqual(res.body.progress, { disagreed: 2, decided: 1, pending: 1, modified: 1 });
  assert.equal(res.body.finalScores.participant.friendly, 1, "수정한 값이 최종 점수에 반영");
  // 결정 취소 → 일치 값으로 돌아감
  res = await call(coderPOST, { action: "clearConsensusDecision", code: "90000001", messageId: 1 }, h1);
  const m1 = res.body.items.find((i) => i.messageId === 1);
  assert.deepEqual([m1.kind, m1.finalCounts], ["agreed", { dominant: 1 }]);

  const exported = await call(adminPOST, { action: "export", codes: ["90000001"] }, await loginAdmin());
  assert.deepEqual(exported.body.finalCodings.map((r) => r.kind), ["agreed", "agreed", "resolved", "pending", "agreed", "agreed"]);
}));

test("consensus: 최종 결정을 저장·수정·취소할 때마다 수정 이력이 남는다 (이력 표가 없어도 합의는 동작)", withBackend(seed(), async (backend) => {
  const { h1, h2 } = await bothCompleted();
  await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { yielding: 1 }, rationale: "Y1" }, h1);
  await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { dominant: 1, yielding: 1 }, rationale: "다시 보니 I도 있음" }, h2);
  const res = await call(coderPOST, { action: "clearConsensusDecision", code: "90000001", messageId: 3 }, h1);
  const history = res.body.items.find((i) => i.messageId === 3).history;
  assert.deepEqual(history.map((h) => [h.action, h.counts, h.previousCounts, h.byName]), [
    ["save", { yielding: 1 }, null, "코더1"],
    ["save", { dominant: 1, yielding: 1 }, { yielding: 1 }, "코더2"],
    ["clear", null, { dominant: 1, yielding: 1 }, "코더1"],
  ]);
  assert.equal(history[1].previousRationale, "Y1");
  assert.equal(backend.db.coding_consensus_history.length, 3);

  const report = await call(adminPOST, { action: "export", codes: ["90000001"] }, await loginAdmin());
  assert.equal(report.body.finalCodings.find((r) => r.messageId === 3).history.length, 3, "엑셀용 데이터에도 이력");

  backend.db.coding_consensus_history = null; // 마이그레이션 전 상태
  const saved = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 4, counts: {}, rationale: "해당 없음" }, h2);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.items.find((i) => i.messageId === 4).history, []);
}));

test("summary: 다른 코더를 기다리는 참가자를 함께 돌려주고, 참가자가 늘어도 DB 요청 수는 그대로다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h1);
  let res = await call(coderPOST, { action: "summary" }, h1);
  assert.deepEqual([res.body.results.length, res.body.waiting], [0, ["90000001"]]);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h2);

  const realFetch = globalThis.fetch;
  let count = 0;
  globalThis.fetch = (...args) => ((count += 1), realFetch(...args));
  try {
    res = await call(coderPOST, { action: "summary" }, h1);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual([res.body.results.length, res.body.waiting], [1, []]);
  assert.ok(count <= 15, `요청 ${count}회`);
}));

test("finals: 최종 코딩 탭은 메시지별 최종 값·상태·근거를 돌려주고, 코더는 자기가 완료한 참가자만 본다", withBackend(seed(), async () => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await code(h1, 1, "dominant", 0, 8);
  await code(h2, 1, "hostile", 0, 8);
  await code(h1, 3, "yielding", 0, 4);
  await code(h2, 3, "yielding", 0, 4);
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);
  await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 1, counts: { dominant: 1 }, rationale: "지시형 문장" }, h2);

  const res = await call(coderPOST, { action: "finals" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.codes, ["90000001"]);
  const byId = Object.fromEntries(res.body.rows.map((r) => [r.messageId, r]));
  assert.deepEqual([byId[1].kind, byId[1].finalCounts, byId[1].decision.rationale, byId[1].history.length], ["resolved", { dominant: 1 }, "지시형 문장", 1]);
  assert.deepEqual(byId[1].coders.map((c) => c.counts), [{ dominant: 1 }, { hostile: 1 }]);
  assert.equal(byId[3].kind, "agreed");
  assert.equal(res.body.coderNames["202"] !== undefined, true);

  const admin = await call(coderPOST, { action: "finals" }, await loginAdmin());
  assert.equal(admin.body.codes.length, 1);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: false }, h1);
  assert.deepEqual((await call(coderPOST, { action: "finals" }, h1)).body.rows, [], "완료를 취소하면 안 보임");
}));

test("task scope: 기본은 과제 1만 — 코딩 화면·코딩 추가·비교·합의·최종 코딩이 과제 2를 빼고, 관리자가 바꿀 수 있다", withBackend(seed({ coding_settings: [] }), async (backend) => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  assert.equal((await call(coderPOST, { action: "labels" }, h1)).body.scope, "TASK_1_DESERT", "설정이 없으면 과제 1");
  const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h1);
  assert.deepEqual([...new Set(conv.body.messages.map((m) => m.task_code))], ["TASK_1_DESERT"]);
  assert.equal((await code(h1, 7, "hostile", 0, 4)).status, 404, "과제 2 메시지는 코딩할 수 없음");
  const list = (await call(coderPOST, { action: "participants" }, h1)).body.participants;
  assert.deepEqual(list.find((p) => p.code === "90000001").exchanges, { task1: 2, task2: 0 });

  await code(h1, 1, "dominant", 0, 8);
  await code(h2, 1, "dominant", 0, 8);
  backend.db.codings.push({ id: 999, coder_id: "101", participant_code: "90000001", task_code: "TASK_2_CONFLICT", session_id: S2, message_id: 7, speaker: "ai", label_id: "hostile", quote: "그건", start_offset: 0, end_offset: 2, memo: "", boundary: false, created_at: "2026-11-01T00:00:00Z" });
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);
  assert.deepEqual(backend.db.coding_status.map((s) => s.scope), ["TASK_1_DESERT", "TASK_1_DESERT"], "완료는 과제 범위와 함께 기록");

  const cmp = await call(coderPOST, { action: "compare", code: "90000001" }, h1);
  assert.equal(cmp.body.pairs[0].overall.agreement, 1, "과제 2의 코딩은 비교에서 빠짐");
  const cons = await call(coderPOST, { action: "consensus", code: "90000001" }, h1);
  assert.ok(cons.body.items.every((i) => i.taskCode === "TASK_1_DESERT"));
  const finals = await call(coderPOST, { action: "finals" }, h1);
  assert.ok(finals.body.rows.every((r) => r.taskCode === "TASK_1_DESERT"));
  assert.equal((await call(coderPOST, { action: "myCodings" }, h1)).body.codings.length, 1, "내 코딩 검토에서도 과제 2는 빠짐");

  // 관리자가 과제 2로 바꾸면: 과제 2 메시지만 보이고, 과제 1에서 한 완료는 과제 2 완료가 아님
  const admin = await loginAdmin();
  assert.equal((await call(adminPOST, { action: "setCodingScope", scope: "nope" }, admin)).status, 400);
  assert.equal((await call(adminPOST, { action: "setCodingScope", scope: "TASK_2_CONFLICT" }, admin)).body.scope, "TASK_2_CONFLICT");
  assert.equal((await call(adminPOST, { action: "codingRounds" }, admin)).body.scope, "TASK_2_CONFLICT");
  const conv2 = await call(coderPOST, { action: "conversation", code: "90000001" }, h1);
  assert.deepEqual([conv2.body.completedAt, [...new Set(conv2.body.messages.map((m) => m.task_code))]], [null, ["TASK_2_CONFLICT"]]);
  assert.deepEqual((await call(coderPOST, { action: "summary" }, h1)).body.results, [], "과제 2는 아직 아무도 완료 안 함");
  assert.equal((await code(h1, 1, "dominant", 0, 8)).status, 404, "과제 1 메시지는 이제 코딩할 수 없음");

  // 다시 과제 1로: 과제 1 완료는 그대로
  await call(adminPOST, { action: "setCodingScope", scope: "TASK_1_DESERT" }, admin);
  assert.equal((await call(coderPOST, { action: "summary" }, h1)).body.results.length, 1);
}));

test("task scope: 예전 완료 기록(범위 없음)은 두 과제 모두 완료로 보고, 과제 1에서 완료 취소해도 과제 2 완료는 남는다", withBackend(seed({ coding_settings: [] }), async (backend) => {
  backend.db.coding_status.push(
    // 마이그레이션이 기존 기록에 넣는 값
    { coder_id: "101", participant_code: "90000001", scope: "ALL", completed_at: "2026-11-01T00:00:00Z" },
    { coder_id: "202", participant_code: "90000001", scope: "ALL", completed_at: "2026-11-01T00:00:00Z" },
  );
  const h1 = await loginCoder("101");
  assert.equal((await call(coderPOST, { action: "summary" }, h1)).body.results.length, 1, "과제 1 범위에서도 완료");
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: false }, h1);
  assert.equal((await call(coderPOST, { action: "summary" }, h1)).body.results.length, 0);
  const mine = backend.db.coding_status.filter((s) => s.coder_id === "101");
  assert.deepEqual(mine.filter((s) => s.completed_at).map((s) => s.scope), ["TASK_2_CONFLICT"], "과제 2 완료는 남김");
  await call(adminPOST, { action: "setCodingScope", scope: "TASK_2_CONFLICT" }, await loginAdmin());
  assert.ok((await call(coderPOST, { action: "conversation", code: "90000001" }, h1)).body.completedAt, "과제 2에서는 여전히 완료");
}));

test("coder: 코딩 초기화는 이 참가자에서 내 코딩(코딩 대상 과제)만 지우고 완료도 취소한다", withBackend(seed(), async (backend) => {
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  await code(h1, 1, "dominant", 0, 8);
  await code(h1, 3, "yielding", 0, 4);
  await call(coderPOST, { action: "addCoding", code: "90000002", messageId: 9, labelId: "hostile", start: 0, end: 2 }, h1);
  await code(h2, 1, "dominant", 0, 8);
  await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h1);
  const res = await call(coderPOST, { action: "resetCodings", code: "90000001" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.deleted, 2);
  const left = backend.db.codings.map((c) => [c.coder_id, c.participant_code]);
  assert.deepEqual(left, [["101", "90000002"], ["202", "90000001"]], "다른 참가자·다른 코더 코딩은 그대로");
  const conv = await call(coderPOST, { action: "conversation", code: "90000001" }, h1);
  assert.deepEqual([conv.body.codings.length, conv.body.completedAt], [0, null], "완료도 취소");
  assert.equal((await call(coderPOST, { action: "resetCodings", code: "90000001" }, await loginAdmin())).status, 403, "관리자는 못 함");
}));

/* ---------------- 의견 탐색/질문 표시 ---------------- */
test("inquiry: 순종 코딩에만 '의견 탐색/질문'을 표시할 수 있고, 다른 범주로 바꾸면 표시가 떨어진다", withBackend(seed(), async (backend) => {
  const h = await loginCoder("101");
  const y = (await code(h, 3, "yielding", 0, 4)).body.coding;
  const d = (await code(h, 1, "dominant", 0, 4)).body.coding;
  assert.equal((await call(coderPOST, { action: "updateCoding", id: y.id, inquiry: true }, h)).status, 200);
  assert.equal(backend.db.codings.find((c) => c.id === y.id).inquiry, true);
  assert.equal((await call(coderPOST, { action: "updateCoding", id: d.id, inquiry: true }, h)).status, 400, "순종이 아니면 막힘");
  await call(coderPOST, { action: "updateCoding", id: y.id, labelId: "friendly" }, h);
  assert.equal(backend.db.codings.find((c) => c.id === y.id).inquiry, false, "순종이 아니게 되면 표시 해제");
  const labels = await call(coderPOST, { action: "labels" }, h);
  assert.equal(labels.body.inquiryLabel, "yielding");
}));

test("inquiry: 의견탐색 여부는 불일치에 넣지 않고(둘 다 모두 표시해야 의견탐색), 합의 화면에서 바꿀 수 있으며 B 신뢰도가 따로 나온다", withBackend(seed(), async (backend) => {
  const admin = await loginAdmin();
  await call(adminPOST, { action: "setRoundMembers", round: 1, add: ["90000001"] }, admin);
  const h1 = await loginCoder("101");
  const h2 = await loginCoder("202");
  // 메시지 3: 둘 다 순종, 101은 두 드래그 모두 의견탐색 / 202는 일반 순종 → 일치 (의견탐색은 불일치 계산에서 뺌)
  const a1 = (await code(h1, 3, "yielding", 0, 4)).body.coding;
  const a2 = (await code(h1, 3, "yielding", 5, 8)).body.coding;
  await code(h2, 3, "yielding", 0, 4);
  // 메시지 1: 둘 다 순종 + 의견탐색 → 일치 (B에서는 둘 다 순종 0)
  const b1 = (await code(h1, 1, "yielding", 0, 4)).body.coding;
  const b2 = (await code(h2, 1, "yielding", 0, 4)).body.coding;
  for (const [h, id] of [[h1, a1.id], [h1, a2.id], [h1, b1.id], [h2, b2.id]]) {
    assert.equal((await call(coderPOST, { action: "updateCoding", id, inquiry: true }, h)).status, 200);
  }
  for (const h of [h1, h2]) await call(coderPOST, { action: "setComplete", code: "90000001", completed: true }, h);

  let res = await call(coderPOST, { action: "consensus", code: "90000001" }, h1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const m3 = res.body.items.find((i) => i.messageId === 3);
  assert.deepEqual([m3.agreed, m3.kind, m3.inquiryDiffers, m3.coders.map((c) => c.inquiryOnly)], [true, "agreed", true, [true, false]]);
  assert.deepEqual([m3.finalInquiryOnly, m3.finalCountsExInquiry], [false, { yielding: 1 }], "한 명만 의견탐색이면 일반 순종");
  assert.equal(m3.coders[0].labels[0].inquiry, 2);
  const m1 = res.body.items.find((i) => i.messageId === 1);
  assert.deepEqual([m1.agreed, m1.finalInquiryOnly, m1.finalCounts, m1.finalCountsExInquiry], [true, true, { yielding: 1 }, {}]);

  // 요약의 불일치 수에도 넣지 않음
  const summary = await call(coderPOST, { action: "summary" }, h1);
  assert.equal(summary.body.results.find((r) => r.coderA)?.consensus.disagreed, 0);

  // 합의 화면에서 의견탐색으로 바꿀 수 있음 → 일치→수정
  res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 3, counts: { yielding: 1 }, inquiryOnly: true, rationale: "판단 근거를 묻는 질문" }, h2);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(backend.db.coding_consensus.find((d) => Number(d.message_id) === 3).final_labels, ["yielding", "yielding#inquiry"]);
  const r3 = res.body.items.find((i) => i.messageId === 3);
  assert.deepEqual([r3.kind, r3.decision.inquiryOnly, r3.decision.counts, r3.finalCountsExInquiry], ["modified", true, { yielding: 1 }, {}]);
  assert.deepEqual([res.body.finalScores.participant.yielding, res.body.finalScores.participant["yielding#ex"]], [2, 0]);

  // 일치였던 메시지 1을 '일반 순종'으로 고치면 수정
  res = await call(coderPOST, { action: "saveConsensusDecision", code: "90000001", messageId: 1, counts: { yielding: 1 }, inquiryOnly: false, rationale: "지시를 따르는 말" }, h1);
  const r1 = res.body.items.find((i) => i.messageId === 1);
  assert.deepEqual([r1.kind, r1.finalCountsExInquiry], ["modified", { yielding: 1 }]);
  assert.deepEqual(r1.history[0].inquiryOnly, false);

  const finals = await call(coderPOST, { action: "finals" }, h1);
  const f3 = finals.body.rows.find((r) => r.messageId === 3);
  assert.deepEqual([f3.finalInquiryOnly, f3.finalCountsExInquiry, f3.coders.map((c) => c.inquiryOnly)], [true, {}, [true, false]]);

  // 신뢰도: A(순종)는 메시지 1·3 모두 일치, B(의견탐색 제외)는 202만 메시지 3에 순종 → 불일치 1
  const report = (await call(adminPOST, { action: "roundReport", round: 1 }, admin)).body;
  const all = report.reliability[0];
  assert.equal(all.perLabel.find((l) => l.labelId === "yielding").both, 2);
  const ex = all.perLabelExtra.find((l) => l.labelId === "yielding#ex");
  assert.deepEqual([ex.both, ex.aOnly, ex.bOnly], [0, 0, 1]);
  assert.equal(all.perLabel.some((l) => l.labelId === "yielding#ex"), false, "전체 일치율에는 넣지 않음");
  const compare = (await call(coderPOST, { action: "compare", code: "90000001" }, h1)).body.pairs[0];
  assert.equal(compare.perLabelExtra[0].bOnly, 1);
}));
