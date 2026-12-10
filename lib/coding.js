import { cohenKappa, compareCoders, EX_INQUIRY_ID, INQUIRY_LABEL } from "./agreement.js";
import { fetchAll, fetchIn, isTestCode } from "./admin-data.js";
import { HttpError } from "./http.js";
import { isCompleteRanking } from "./rankings.js";
import { supabaseRequest } from "./supabase.js";
import { task1GreetingText } from "./task1.js";
import { TASK2_CHOICES, task2OpeningText } from "./task2.js";

// 대화 코딩 데이터. 코더는 자기 코딩만 볼 수 있고, 다른 코더의 코딩은
// 두 코더가 모두 그 참가자를 "코딩 완료"한 뒤 비교 화면에서만 공개됩니다.

const LABEL_COLUMNS = "id,hotkey,name,description,examples,color,active,sort_order,updated_at,updated_by";
// '*'로 읽어 마이그레이션 전(inquiry 열 없음)에도 동작합니다. inquiry: 순종 코딩의 '의견 탐색/질문' 표시
const CODING_COLUMNS = "*";
const enc = encodeURIComponent;

/* ---------------- 코딩 대상 과제 ---------------- */
// 관리자가 정합니다. 기본은 과제 1만. 코딩 화면·비교·합의·최종 코딩·차수 결과가 모두 이 과제의 메시지만 씁니다.
// 'ALL' = 과제 1 + 과제 2. 설정 표(202612080001 마이그레이션)가 없으면 기본값(과제 1)으로 동작합니다.
export const CODING_SCOPES = ["TASK_1_DESERT", "TASK_2_CONFLICT", "ALL"];
export const DEFAULT_SCOPE = "TASK_1_DESERT";
export const scopeTasks = (scope) => (scope === "ALL" ? ["TASK_1_DESERT", "TASK_2_CONFLICT"] : [scope]);

export async function codingScope() {
  try {
    const rows = await supabaseRequest("coding_settings?key=eq.task_scope&select=value&limit=1");
    const value = rows?.[0]?.value;
    return CODING_SCOPES.includes(value) ? value : DEFAULT_SCOPE;
  } catch (error) {
    if (error?.details?.missingTable) return DEFAULT_SCOPE;
    throw error;
  }
}

export async function setCodingScope(value) {
  if (!CODING_SCOPES.includes(value)) throw new HttpError(400, "코딩 대상 과제 값이 올바르지 않습니다.");
  await supabaseRequest("coding_settings?on_conflict=key", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { key: "task_scope", value, updated_at: new Date().toISOString() },
  });
  return value;
}

// 코딩 완료는 과제 범위마다 따로 기록합니다(coding_status.scope). 예전 기록(scope 없음)은 과제 1 + 과제 2를 모두 본 상태에서 완료한 것이라 'ALL'로 봅니다.
// 범위 S에서 완료: S로 완료했거나, 'ALL'로 완료했거나, (S가 'ALL'이면) 과제 1과 과제 2를 각각 완료했을 때.
function effectiveStatuses(raw, scope) {
  const byKey = new Map();
  for (const r of raw) {
    const key = `${r.coder_id}|${r.participant_code}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  }
  return [...byKey.values()].map((rows) => {
    const done = (s) => rows.find((r) => (r.scope ?? "ALL") === s && r.completed_at)?.completed_at ?? null;
    const completed_at = done(scope) ?? done("ALL") ?? (scope === "ALL" && done("TASK_1_DESERT") && done("TASK_2_CONFLICT") ? done("TASK_2_CONFLICT") : null);
    return { coder_id: String(rows[0].coder_id), participant_code: rows[0].participant_code, completed_at };
  });
}
let statusHasScope = true;
async function rawStatusRows(filter) {
  if (statusHasScope) {
    try {
      return (await fetchAll(`coding_status?${filter}select=coder_id,participant_code,completed_at,scope`)) ?? [];
    } catch (error) {
      if (!error?.details?.missingColumn) throw error;
      statusHasScope = false; // 마이그레이션 전: 모든 기록을 'ALL'로 봅니다
    }
  }
  return (await fetchAll(`coding_status?${filter}select=coder_id,participant_code,completed_at`)) ?? [];
}

export async function listCoders() {
  return (await supabaseRequest("coders?select=id,name,active,created_at&order=id.asc")) ?? [];
}

export async function findActiveCoder(coderId) {
  if (!/^\d{2,12}$/.test(String(coderId ?? ""))) return null;
  const rows = await supabaseRequest(`coders?id=eq.${enc(coderId)}&active=eq.true&select=id,name&limit=1`);
  return rows?.[0] ?? null;
}

export async function saveCoder({ id, name, active }) {
  if (!/^\d{2,12}$/.test(String(id ?? ""))) throw new HttpError(400, "코더 번호는 숫자 2~12자리로 정해 주세요.");
  await supabaseRequest("coders?on_conflict=id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { id: String(id), name: String(name ?? "").trim().slice(0, 40) || null, active: active !== false },
  });
}

/* ---------------- 코딩 기준표 ---------------- */
export async function listLabels() {
  return (await supabaseRequest(`coding_labels?select=${LABEL_COLUMNS}&order=sort_order.asc`)) ?? [];
}

export async function saveLabel(input, updatedBy) {
  const name = String(input.name ?? "").trim().slice(0, 40);
  if (!name) throw new HttpError(400, "레이블 이름을 입력해 주세요.");
  const hotkey = input.hotkey === "" || input.hotkey == null ? null : Number(input.hotkey);
  if (hotkey != null && !(Number.isInteger(hotkey) && hotkey >= 1 && hotkey <= 9)) throw new HttpError(400, "단축키는 1~9 중 하나여야 합니다.");
  const color = /^#[0-9a-fA-F]{6}$/.test(String(input.color)) ? input.color : "#147c64";
  const labels = await listLabels();
  const existing = input.id ? labels.find((l) => l.id === input.id) : null;
  if (input.id && !existing) throw new HttpError(404, "레이블을 찾을 수 없습니다.");
  const taken = hotkey != null && labels.find((l) => l.hotkey === hotkey && l.id !== input.id);
  if (taken) throw new HttpError(409, `${hotkey}번 키는 이미 '${taken.name}' 레이블이 쓰고 있습니다. 그 레이블의 키를 먼저 바꿔 주세요.`);
  const body = {
    hotkey,
    name,
    description: String(input.description ?? "").slice(0, 2000),
    examples: String(input.examples ?? "").slice(0, 2000),
    color,
    active: input.active !== false,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy,
  };
  if (existing) {
    await supabaseRequest(`coding_labels?id=eq.${enc(existing.id)}`, { method: "PATCH", prefer: "return=minimal", body });
    return existing.id;
  }
  const id = `label_${Date.now().toString(36)}`;
  await supabaseRequest("coding_labels", {
    method: "POST",
    prefer: "return=minimal",
    body: { id, ...body, sort_order: Math.max(0, ...labels.map((l) => l.sort_order ?? 0)) + 1 },
  });
  return id;
}

/* ---------------- 참가자·대화 ---------------- */
async function codeRow(code) {
  if (!/^\d{8}$/.test(String(code ?? ""))) throw new HttpError(400, "참가자 코드는 숫자 8자리여야 합니다.");
  const rows = await supabaseRequest(`participant_codes?code=eq.${enc(code)}&select=code,session_id,task2_session_id&limit=1`);
  if (!rows?.length) throw new HttpError(404, "참가자 코드를 찾을 수 없습니다.");
  return rows[0];
}

const TASK_BY_SESSION = (row, tasks = ["TASK_1_DESERT", "TASK_2_CONFLICT"]) =>
  new Map([[row.session_id, "TASK_1_DESERT"], [row.task2_session_id, "TASK_2_CONFLICT"]].filter(([id, task]) => id && tasks.includes(task)));

// AI의 첫 메시지는 화면에 고정 문구로만 보여 주고 messages 테이블에는 없습니다.
// 코딩할 수 있도록 서버에 저장된 초기 순위·초기 의견으로 같은 문구를 다시 만들어, 음수 id의 메시지로 넣습니다.
export const OPENING_MESSAGE_IDS = { TASK_1_DESERT: -1, TASK_2_CONFLICT: -2 };

function openingText(taskCode, sessionId, rankings, opinions) {
  if (taskCode === "TASK_1_DESERT") {
    const saved = rankings.find((r) => r.session_id === sessionId);
    return isCompleteRanking(saved?.initial_ranking) && isCompleteRanking(saved?.ai_ranking) ? task1GreetingText(saved.initial_ranking, saved.ai_ranking) : null;
  }
  const choice = opinions.find((o) => o.session_id === sessionId)?.initial_choice;
  return TASK2_CHOICES.has(choice) ? task2OpeningText(choice).join("\n") : null;
}

// 여러 참가자의 대화를 한꺼번에 불러옵니다 (참가자 수와 상관없이 DB 왕복 1번). 결과: Map(참가자 코드 → 메시지 목록)
async function conversationsFor(rows, tasks) {
  const t1 = tasks.includes("TASK_1_DESERT") ? rows.map((r) => r.session_id).filter(Boolean) : [];
  const t2 = tasks.includes("TASK_2_CONFLICT") ? rows.map((r) => r.task2_session_id).filter(Boolean) : [];
  const [messages, rankings, opinions] = await Promise.all([
    fetchIn("messages", "session_id", [...t1, ...t2], "select=id,session_id,role,content,client_message_id,turn_index,created_at&order=created_at.asc"),
    fetchIn("task1_rankings", "session_id", t1, "select=session_id,initial_ranking,ai_ranking"),
    fetchIn("task2_opinions", "session_id", t2, "select=session_id,initial_choice"),
  ]);
  const bySession = new Map();
  for (const m of messages) bySession.set(m.session_id, [...(bySession.get(m.session_id) ?? []), m]);
  return new Map(rows.map((row) => [row.code, buildConversation(row, tasks, bySession, rankings, opinions)]));
}

export async function conversationMessages(row, tasks) {
  return (await conversationsFor([row], tasks)).get(row.code);
}

// 코딩 대상 메시지: AI의 첫 메시지, 참가자 발화, 참가자 발화에 대한 AI 응답 (응답이 실패한 참가자 메시지는 제외)
function buildConversation(row, tasks, bySession, rankings, opinions) {
  const taskBy = TASK_BY_SESSION(row, tasks);
  if (!taskBy.size) return [];
  const rows = [...taskBy.keys()].flatMap((id) => bySession.get(id) ?? []).sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0));
  const openingTexts = [...taskBy].map(([sessionId, taskCode]) => openingText(taskCode, sessionId, rankings, opinions));
  const answered = new Set(rows.filter((m) => m.role === "assistant").map((m) => String(m.client_message_id).replace(/:assistant$/, "")));
  const messages = rows
    .filter((m) => (m.role === "assistant" || (m.role === "user" && answered.has(m.client_message_id))) && m.content)
    .map((m) => ({ id: m.id, session_id: m.session_id, task_code: taskBy.get(m.session_id), role: m.role, content: m.content, turn_index: m.turn_index, created_at: m.created_at }));
  // 대화가 시작된 과제에만 첫 메시지를 넣습니다.
  const openings = [...taskBy].map(([sessionId, taskCode], i) => {
    const first = messages.find((m) => m.session_id === sessionId);
    const content = openingTexts[i];
    return first && content ? { id: OPENING_MESSAGE_IDS[taskCode], session_id: sessionId, task_code: taskCode, role: "assistant", content, turn_index: 0, created_at: first.created_at, opening: true } : null;
  });
  const sorted = [...openings.filter(Boolean), ...messages].sort(
    (x, y) => TASK_ORDER[x.task_code] - TASK_ORDER[y.task_code] || Number(Boolean(y.opening)) - Number(Boolean(x.opening)) || (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0),
  );
  // 턴: 과제마다 AI 첫 메시지는 0, 참가자의 n번째 발화와 그에 대한 AI 응답은 n
  const userCount = {};
  for (const m of sorted) {
    if (m.opening) m.turn = 0;
    else if (m.role === "user") m.turn = userCount[m.task_code] = (userCount[m.task_code] ?? 0) + 1;
    else m.turn = userCount[m.task_code] ?? 0;
  }
  return sorted;
}
const TASK_ORDER = { TASK_1_DESERT: 1, TASK_2_CONFLICT: 2 };

// 지금 범위에서의 완료 상태 (코더 × 참가자마다 한 줄)
async function statusRows(filter, scope) {
  return effectiveStatuses(await rawStatusRows(filter), scope ?? (await codingScope()));
}

// 코딩할 참가자 목록: 대화가 있는 참가자만
export async function codingParticipants(coderId) {
  const [codes, scope] = await Promise.all([fetchAll("participant_codes?select=code,session_id,task2_session_id&order=code.asc"), codingScope()]);
  const tasks = scopeTasks(scope);
  // 코딩 대상 과제의 세션만 셉니다.
  const sessionIds = codes.flatMap((c) => [...TASK_BY_SESSION(c, tasks).keys()]);
  const [messages, statuses, mine, members] = await Promise.all([
    fetchIn("messages", "session_id", sessionIds, "select=session_id,role"),
    statusRows("", scope),
    coderId ? fetchAll(`codings?coder_id=eq.${enc(coderId)}&select=participant_code,task_code`) : Promise.resolve([]),
    roundMembers({ optional: true }),
  ]);
  const roundOf = new Map(members.map((m) => [m.participant_code, Number(m.round)]));
  const messageCount = new Map();
  for (const m of messages) if (m.role === "assistant") messageCount.set(m.session_id, (messageCount.get(m.session_id) ?? 0) + 1);
  const mineCount = new Map();
  for (const c of mine) if (tasks.includes(c.task_code)) mineCount.set(c.participant_code, (mineCount.get(c.participant_code) ?? 0) + 1);
  return codes
    .map((c) => {
      const completedBy = statuses.filter((s) => s.participant_code === c.code && s.completed_at).map((s) => s.coder_id);
      return {
        code: c.code,
        round: roundOf.get(c.code) ?? null,
        exchanges: { task1: tasks.includes("TASK_1_DESERT") ? (messageCount.get(c.session_id) ?? 0) : 0, task2: tasks.includes("TASK_2_CONFLICT") ? (messageCount.get(c.task2_session_id) ?? 0) : 0 },
        myCodings: mineCount.get(c.code) ?? 0,
        myCompleted: coderId ? completedBy.includes(coderId) : null,
        completedCount: completedBy.length,
        // 관리자에게만 누가 완료했는지 보여 줍니다. 코더에게는 완료 인원만 보입니다.
        ...(coderId ? {} : { completedBy }),
      };
    })
    .filter((p) => p.exchanges.task1 + p.exchanges.task2 > 0)
    // 관리자가 코딩 차수를 정했으면 코더에게는 차수에 넣은 참가자만 보입니다.
    .filter((p) => !coderId || !members.length || p.round != null);
}

// 코더가 이 참가자를 코딩할 수 있는가: 차수가 하나도 없으면 모두, 있으면 차수에 넣은 참가자만
async function assertVisibleToCoder(code) {
  const members = await roundMembers({ optional: true });
  if (members.length && !members.some((m) => m.participant_code === code)) {
    throw new HttpError(403, "코딩 차수에 들어 있지 않은 참가자입니다. 관리자에게 문의해 주세요.");
  }
}

export async function myStatus(coderId, code, scope) {
  const rows = await statusRows(`coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(code)}&`, scope);
  return rows[0]?.completed_at ?? null;
}

export async function conversationForCoder(coderId, code) {
  const [row, scope] = await Promise.all([codeRow(code), codingScope()]);
  const tasks = scopeTasks(scope);
  const [, messages, codings, completedAt] = await Promise.all([
    assertVisibleToCoder(row.code),
    conversationMessages(row, tasks),
    fetchAll(`codings?coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(code)}&select=${CODING_COLUMNS}&order=created_at.asc`),
    myStatus(coderId, code, scope),
  ]);
  return { code, scope, messages, codings: codings.filter((c) => tasks.includes(c.task_code)), completedAt };
}

async function assertEditable(coderId, code) {
  if (await myStatus(coderId, code)) throw new HttpError(409, "이 참가자는 코딩 완료 상태입니다. 수정하려면 먼저 '완료 취소'를 눌러 주세요.");
}

export async function addCoding(coderId, input) {
  const [row, scope] = await Promise.all([codeRow(input.code), codingScope()]);
  // 확인에 필요한 조회를 한꺼번에 보냅니다 (드래그 한 번의 저장 시간을 줄이기 위해). 코딩 대상이 아닌 과제의 메시지는 찾지 못해 막힙니다.
  const [completedAt, messages, labels] = await Promise.all([myStatus(coderId, row.code, scope), conversationMessages(row, scopeTasks(scope)), listLabels(), assertVisibleToCoder(row.code)]);
  if (completedAt) throw new HttpError(409, "이 참가자는 코딩 완료 상태입니다. 수정하려면 먼저 '완료 취소'를 눌러 주세요.");
  const messageId = Number(input.messageId);
  const message = messages.find((m) => m.id === messageId);
  if (!message) throw new HttpError(404, "이 참가자의 대화에서 해당 메시지를 찾을 수 없습니다.");
  const start = Number(input.start), end = Number(input.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > message.content.length) {
    throw new HttpError(400, "드래그한 범위가 올바르지 않습니다.");
  }
  const label = labels.find((l) => l.id === input.labelId && l.active);
  if (!label) throw new HttpError(400, "사용할 수 없는 레이블입니다.");
  const rows = await supabaseRequest("codings", {
    method: "POST",
    prefer: "return=representation",
    body: {
      coder_id: coderId,
      participant_code: row.code,
      task_code: message.task_code,
      session_id: message.session_id,
      message_id: message.id,
      // 화자는 드래그한 메시지로 정합니다: 참가자 메시지 → 참가자 점수, AI 메시지 → AI 점수
      speaker: message.role === "user" ? "participant" : "ai",
      label_id: label.id,
      quote: message.content.slice(start, end),
      start_offset: start,
      end_offset: end,
      memo: String(input.memo ?? "").slice(0, 1000),
    },
  });
  return rows?.[0];
}

async function ownCoding(coderId, id) {
  const rows = await supabaseRequest(`codings?id=eq.${enc(id)}&coder_id=eq.${enc(coderId)}&select=${CODING_COLUMNS}&limit=1`);
  if (!rows?.length) throw new HttpError(404, "내 코딩에서 찾을 수 없습니다.");
  await assertEditable(coderId, rows[0].participant_code);
  return rows[0];
}

export async function updateCoding(coderId, input) {
  const coding = await ownCoding(coderId, input.id);
  const patch = { updated_at: new Date().toISOString() };
  if (input.labelId !== undefined) {
    const label = (await listLabels()).find((l) => l.id === input.labelId && l.active);
    if (!label) throw new HttpError(400, "사용할 수 없는 레이블입니다.");
    patch.label_id = label.id;
  }
  if (input.memo !== undefined) patch.memo = String(input.memo).slice(0, 1000);
  if (input.boundary !== undefined) patch.boundary = input.boundary === true;
  if (input.inquiry !== undefined) {
    if ((patch.label_id ?? coding.label_id) !== INQUIRY_LABEL && input.inquiry === true) throw new HttpError(400, "'의견 탐색/질문' 표시는 순종 코딩에만 붙일 수 있습니다.");
    patch.inquiry = input.inquiry === true;
  }
  // 순종이 아닌 범주로 바꾸면 의견 탐색 표시를 뗍니다.
  if (patch.label_id && patch.label_id !== INQUIRY_LABEL && coding.inquiry) patch.inquiry = false;
  if (input.start !== undefined || input.end !== undefined) {
    const messages = await conversationMessages(await codeRow(coding.participant_code), [coding.task_code]);
    const message = messages.find((m) => m.id === coding.message_id);
    const start = Number(input.start ?? coding.start_offset), end = Number(input.end ?? coding.end_offset);
    if (!message || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > message.content.length) {
      throw new HttpError(400, "근거 범위가 올바르지 않습니다.");
    }
    Object.assign(patch, { start_offset: start, end_offset: end, quote: message.content.slice(start, end) });
  }
  await supabaseRequest(`codings?id=eq.${enc(coding.id)}`, { method: "PATCH", prefer: "return=minimal", body: patch });
}

export async function deleteCoding(coderId, id) {
  const coding = await ownCoding(coderId, id);
  await supabaseRequest(`codings?id=eq.${enc(coding.id)}`, { method: "DELETE", prefer: "return=minimal" });
}

export async function myCodings(coderId) {
  const [codings, scope] = await Promise.all([fetchAll(`codings?coder_id=eq.${enc(coderId)}&select=${CODING_COLUMNS}&order=participant_code.asc`), codingScope()]);
  const tasks = scopeTasks(scope);
  return codings.filter((c) => tasks.includes(c.task_code));
}

export async function setComplete(coderId, code, completed) {
  const [row, scope] = await Promise.all([codeRow(code), codingScope()]);
  const now = new Date().toISOString();
  const raw = await rawStatusRows(`coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(row.code)}&`);
  if (!statusHasScope) {
    // 마이그레이션 전: 예전처럼 참가자마다 한 줄
    await supabaseRequest("coding_status?on_conflict=coder_id,participant_code", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: { coder_id: coderId, participant_code: row.code, completed_at: completed ? now : null, updated_at: now },
    });
    return;
  }
  const upsert = (rows) =>
    supabaseRequest("coding_status?on_conflict=coder_id,participant_code,scope", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: rows.map((r) => ({ coder_id: coderId, participant_code: row.code, updated_at: now, ...r })),
    });
  if (completed) return upsert([{ scope, completed_at: now }]);
  // 완료 취소: 이 범위를 덮는 기록을 지웁니다. 'ALL' 기록을 지울 때는 범위 밖 과제의 완료는 그 과제 기록으로 남깁니다.
  const all = raw.find((r) => (r.scope ?? "ALL") === "ALL" && r.completed_at);
  const keep = all && scope !== "ALL" ? scopeTasks("ALL").filter((t) => t !== scope).map((t) => ({ scope: t, completed_at: all.completed_at })) : [];
  const clear = scope === "ALL" ? CODING_SCOPES : [scope, "ALL"];
  await upsert([...clear.filter((s) => raw.some((r) => (r.scope ?? "ALL") === s) || s === scope).map((s) => ({ scope: s, completed_at: null })), ...keep]);
}

// 코딩 초기화: 이 참가자에서 내 코딩(지금 코딩 대상 과제의 것)을 모두 지우고, 완료했으면 완료도 취소합니다.
// 다른 코더의 코딩과 다른 참가자, 다른 과제의 코딩은 건드리지 않습니다.
export async function resetCodings(coderId, code) {
  const [row, scope] = await Promise.all([codeRow(code), codingScope()]);
  await assertVisibleToCoder(row.code);
  const tasks = scopeTasks(scope);
  const removed = await supabaseRequest(
    `codings?coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(row.code)}&task_code=in.(${tasks.map(enc).join(",")})`,
    { method: "DELETE", prefer: "return=representation" },
  );
  if (await myStatus(coderId, row.code, scope)) await setComplete(coderId, row.code, false);
  return { deleted: removed?.length ?? 0 };
}

/* ---------------- 비교 ---------------- */
// viewer: { role: "coder", coderId } 또는 { role: "admin" }
// 신뢰도를 과제별로 나눠 봅니다: null = 전체, 아니면 그 과제의 메시지만
export const RELIABILITY_SCOPES = [null, "TASK_1_DESERT", "TASK_2_CONFLICT"];
// 코딩 대상 과제가 하나면 '전체'는 그 과제와 같으므로 그 과제만, 둘이면 전체 + 과제별
const reliabilityScopes = (scope) => (scope === "ALL" ? RELIABILITY_SCOPES : [scope]);
export function taskFilter(value) {
  if (value == null || value === "" || value === "all") return null;
  if (!RELIABILITY_SCOPES.includes(value)) throw new HttpError(400, "과제 구분이 올바르지 않습니다.");
  return value;
}
const inTask = (task) => (x) => !task || x.task_code === task;

export async function compareForCode(code, viewer, task = null) {
  const data = await loadOne(code, { consensus: false });
  if (viewer.role === "coder" && !data.completed.includes(viewer.coderId)) {
    throw new HttpError(403, "이 참가자를 먼저 '코딩 완료'해야 다른 코더와 비교할 수 있습니다.");
  }
  if (!data.ready) {
    return { code: data.row.code, ready: false, completedCount: data.completed.length, message: "다른 코더가 아직 이 참가자의 코딩을 완료하지 않았습니다." };
  }
  return compareFromData(data, viewer, task);
}

function compareFromData(data, viewer, task) {
  const { row, completed, labels } = data;
  const messages = data.messages.filter(inTask(task));
  const codings = data.codings.filter(inTask(task));
  const byCoder = (id) => codings.filter((c) => c.coder_id === id);
  // 코더가 둘보다 많으면 모든 쌍을 비교합니다. 코더는 자기와 다른 코더의 쌍만 봅니다.
  const pairs = [];
  for (let i = 0; i < completed.length; i += 1) {
    for (let j = i + 1; j < completed.length; j += 1) {
      const [a, b] = [completed[i], completed[j]];
      if (viewer.role === "coder" && a !== viewer.coderId && b !== viewer.coderId) continue;
      pairs.push({ coderA: a, coderB: b, ...compareCoders(messages, labels, byCoder(a), byCoder(b)) });
    }
  }
  return {
    code: row.code,
    ready: true,
    task,
    labels,
    pairs,
    coderNames: data.names,
    codings: viewer.role === "admin" ? codings : codings.filter((c) => pairs.some((p) => p.coderA === c.coder_id || p.coderB === c.coder_id)),
  };
}

// 참가자별 일치율 요약 (비교 가능한 참가자만)
function countDisagreements(codings, coderIds) {
  const byMessage = new Map();
  for (const c of codings) {
    const key = Number(c.message_id);
    const perCoder = byMessage.get(key) ?? Object.fromEntries(coderIds.map((id) => [id, []]));
    perCoder[c.coder_id]?.push(c);
    byMessage.set(key, perCoder);
  }
  const ids = new Set();
  for (const [messageId, perCoder] of byMessage) {
    const counts = coderIds.map((id) => countsOf(perCoder[id].map((c) => c.label_id)));
    // 의견 탐색/질문 표시는 불일치 계산에 넣지 않습니다 (순종끼리면 일치).
    if (!counts.every((x) => sameCounts(x, counts[0]))) ids.add(messageId);
  }
  return ids;
}

export async function agreementSummary(viewer, task = null) {
  const scope = await codingScope();
  const statuses = (await statusRows("", scope)).filter((s) => s.completed_at);
  const byCode = new Map();
  for (const s of statuses) byCode.set(s.participant_code, [...(byCode.get(s.participant_code) ?? []), s.coder_id]);
  const codes = [...byCode.entries()].filter(([, coders]) => coders.length >= 2 && (viewer.role === "admin" || coders.includes(viewer.coderId))).map(([code]) => code).sort();
  const results = [];
  // 참가자마다 따로 묻지 않고 한꺼번에 불러옵니다 (참가자 수와 상관없이 DB 왕복 몇 번).
  const [loaded, decisions] = await Promise.all([
    loadMany(codes, { statuses, consensus: false, scope }),
    fetchIn("coding_consensus", "participant_code", codes, "select=participant_code,message_id"),
  ]);
  for (const code of codes) {
    const data = loaded.get(code);
    if (!data?.ready) continue;
    const comparison = compareFromData(data, viewer, task);
    // 합의 진행: 코더 사이에 범주별 개수가 다른 메시지(합의 탭과 같은 기준) 중 최종 결정한 수
    const disagreed = countDisagreements(comparison.codings, [...new Set(comparison.pairs.flatMap((p) => [p.coderA, p.coderB]))]);
    const decided = new Set(decisions.filter((d) => d.participant_code === code).map((d) => Number(d.message_id)));
    for (const pair of comparison.pairs) {
      if (!pair.units.messages) continue; // 이 과제의 대화가 없는 참가자
      results.push({
        code,
        cells: { both: pair.overall.both, aOnly: pair.overall.aOnly, bOnly: pair.overall.bOnly, neither: pair.overall.neither },
        coderA: pair.coderA,
        coderB: pair.coderB,
        nameA: comparison.coderNames[pair.coderA] ?? null,
        nameB: comparison.coderNames[pair.coderB] ?? null,
        consensus: { disagreed: disagreed.size, decided: [...disagreed].filter((id) => decided.has(id)).length },
        agreement: pair.overall.agreement,
        kappa: pair.overall.kappa,
        positiveAgreement: pair.overall.positiveAgreement,
        disagreedMessages: pair.codedMessages.disagreed,
        agreedMessages: pair.codedMessages.agreed,
      });
    }
  }
  return results;
}

// 코더 본인이 완료했지만 다른 코더가 아직 완료하지 않은 참가자 (일치율 비교 화면 안내용)
export async function waitingForOthers(viewer) {
  if (viewer.role !== "coder") return [];
  const statuses = (await statusRows("")).filter((s) => s.completed_at);
  const mine = new Set(statuses.filter((s) => s.coder_id === viewer.coderId).map((s) => s.participant_code));
  return [...mine].filter((code) => statuses.filter((s) => s.participant_code === code).length < 2).sort();
}

// 여러 참가자를 합친 신뢰도: 코더 쌍마다 칸(메시지 × 범주)을 모두 더해 계산합니다 (참가자별 kappa의 평균이 아님).
export function pooledTotals(results) {
  const pooled = new Map();
  for (const r of results) {
    const key = `${r.coderA}|${r.coderB}`;
    const sum = pooled.get(key) ?? { coderA: r.coderA, coderB: r.coderB, nameA: r.nameA, nameB: r.nameB, participants: 0, cells: { both: 0, aOnly: 0, bOnly: 0, neither: 0 }, agreedMessages: 0, disagreedMessages: 0 };
    sum.participants += 1;
    for (const k of Object.keys(sum.cells)) sum.cells[k] += r.cells[k];
    sum.agreedMessages += r.agreedMessages;
    sum.disagreedMessages += r.disagreedMessages;
    pooled.set(key, sum);
  }
  return [...pooled.values()].map(({ cells, ...rest }) => {
    const stats = cellStats(cells);
    return { ...rest, agreement: stats.agreement, kappa: stats.kappa, positiveAgreement: stats.positiveAgreement, cells: stats };
  });
}

// 관리자 엑셀용: 선택한 참가자들의 모든 코딩
export async function codingsForCodes(codes) {
  return fetchIn("codings", "participant_code", codes, `select=${CODING_COLUMNS}&order=participant_code.asc`);
}

// 코더 번호 → 이름 (이름이 없으면 null)
export async function coderNames(ids) {
  const list = [...new Set(ids.filter(Boolean).map(String))];
  if (!list.length) return {};
  const rows = await fetchIn("coders", "id", list, "select=id,name");
  return Object.fromEntries(list.map((id) => [id, rows.find((r) => String(r.id) === id)?.name || null]));
}

/* ---------------- 불일치 합의 ---------------- */
// 두 코더 이상이 '코딩 완료'한 참가자만 합의할 수 있습니다. 권한은 비교 화면과 같습니다.
// 단위는 메시지(프롬프트·응답 하나)입니다. 한 메시지에 같은 범주를 여러 번 드래그해도 그 범주는 1번(있음)으로 봅니다.
// 여러 범주는 함께 붙을 수 있습니다. 최종 값은 메시지 × 범주의 0/1입니다.
// 최종 값: 최종 결정이 있으면 그 값, 없으면 모든 코더의 범주 구성이 같을 때 그 값, 아니면 미합의.
// 일치율·kappa도 합의 전 코딩으로 "이 메시지에 이 범주가 있는가"를 비교하므로 합의해도 바뀌지 않습니다.
// 최종 결정은 final_labels 배열에 범주를 한 번씩 저장합니다. (예전에 개수로 저장한 반복 값도 1로 읽습니다.)
const DECISION_COLUMNS = "participant_code,message_id,task_code,session_id,final_labels,rationale,decided_by,decided_at";
// 순종의 '의견 탐색/질문'만인지: 순종 코딩이 없으면 null, 모든 순종 코딩에 표시했으면 true, 하나라도 일반 순종이면 false
function inquiryOnlyOf(codings) {
  const y = codings.filter((c) => c.label_id === INQUIRY_LABEL);
  return y.length ? y.every((c) => c.inquiry === true) : null;
}
// 최종 결정의 final_labels에는 '순종이 의견 탐색/질문만'이라는 표시를 함께 저장합니다 (DB 열을 늘리지 않기 위해).
const INQUIRY_MARK = `${INQUIRY_LABEL}#inquiry`;
function decodeFinal(list) {
  const arr = list ?? [];
  const counts = countsOf(arr.filter((x) => x !== INQUIRY_MARK));
  return { counts, inquiryOnly: counts[INQUIRY_LABEL] ? arr.includes(INQUIRY_MARK) : null };
}
const encodeFinal = (labelIds, inquiryOnly) => (inquiryOnly && labelIds.includes(INQUIRY_LABEL) ? [...labelIds, INQUIRY_MARK] : labelIds);
// 의견탐색을 뺀 값 (민감도 분석용): 순종이 의견 탐색/질문만이면 순종을 0으로
const withoutInquiry = (counts, inquiryOnly) => {
  if (!counts) return null;
  if (!inquiryOnly) return { ...counts };
  const { [INQUIRY_LABEL]: _drop, ...rest } = counts;
  return rest;
};
const countsOf = (ids) => {
  const counts = {};
  for (const id of ids) counts[id] = 1;
  return counts;
};
const sameCounts = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

// 여러 참가자의 비교·합의용 데이터를 한꺼번에 불러옵니다.
// 1번째 왕복: 참가자 행·레이블·코딩·완료 상태(·합의 결정·근거·이력), 2번째: 대화와 코더 이름. 참가자가 몇 명이든 같습니다.
// 결과: Map(코드 → { row, ready, completed, messages, labels, codings, decisions, notes, history, names })
async function loadMany(codes, { statuses = null, consensus = true, scope = null } = {}) {
  const list = [...new Set(codes.map(String))];
  if (!list.length) return new Map();
  scope ??= await codingScope();
  const tasks = scopeTasks(scope);
  const [rows, labels, codings, statusList, decisions, notes, history] = await Promise.all([
    fetchIn("participant_codes", "code", list, "select=code,session_id,task2_session_id"),
    listLabels(),
    fetchIn("codings", "participant_code", list, `select=${CODING_COLUMNS}&order=created_at.asc`),
    statuses ? Promise.resolve(statuses) : rawStatusRows(`participant_code=in.(${list.map(enc).join(",")})&`).then((raw) => effectiveStatuses(raw, scope)),
    consensus ? fetchIn("coding_consensus", "participant_code", list, `select=${DECISION_COLUMNS}`) : [],
    consensus ? fetchIn("coding_consensus_notes", "participant_code", list, "select=participant_code,message_id,coder_id,rationale,updated_at") : [],
    consensus ? historyRows(list) : [],
  ]);
  const completedOf = (code) => statusList.filter((s) => s.participant_code === code && s.completed_at).map((s) => String(s.coder_id)).sort();
  const ready = rows.filter((r) => completedOf(r.code).length >= 2);
  const [conversations, names] = await Promise.all([
    conversationsFor(ready, tasks),
    coderNames([...statusList.map((s) => s.coder_id), ...history.map((h) => h.coder_id), ...decisions.map((d) => d.decided_by)]),
  ]);
  const of = (items, code) => items.filter((x) => x.participant_code === code);
  return new Map(
    rows.map((row) => {
      const completed = completedOf(row.code);
      if (completed.length < 2) return [row.code, { row, ready: false, completed }];
      return [
        row.code,
        {
          row,
          ready: true,
          completed,
          labels,
          messages: conversations.get(row.code),
          scope,
          codings: of(codings, row.code).filter((c) => completed.includes(String(c.coder_id)) && tasks.includes(c.task_code)),
          decisions: of(decisions, row.code),
          notes: of(notes, row.code),
          history: of(history, row.code),
          names,
        },
      ];
    }),
  );
}

async function loadOne(code, options) {
  if (!/^\d{8}$/.test(String(code ?? ""))) throw new HttpError(400, "참가자 코드는 숫자 8자리여야 합니다.");
  const data = (await loadMany([code], options)).get(String(code));
  if (!data) throw new HttpError(404, "참가자 코드를 찾을 수 없습니다.");
  return data;
}

async function consensusData(code, viewer) {
  const data = await loadOne(code);
  if (viewer.role === "coder" && !data.completed.includes(viewer.coderId)) {
    throw new HttpError(403, "이 참가자를 먼저 '코딩 완료'해야 합의할 수 있습니다.");
  }
  return data;
}

// 수정 이력 표(202612070004 마이그레이션)가 아직 없어도 합의는 그대로 동작합니다.
const HISTORY_COLUMNS = "id,participant_code,message_id,action,final_labels,rationale,previous_labels,previous_rationale,coder_id,created_at";
async function historyRows(codes) {
  try {
    return (await fetchIn("coding_consensus_history", "participant_code", codes, `select=${HISTORY_COLUMNS}&order=created_at.asc`)) ?? [];
  } catch (error) {
    if (error?.details?.missingTable) return [];
    throw error;
  }
}
let historyEnabled = true;
async function addHistory(entry) {
  try {
    await supabaseRequest("coding_consensus_history", { method: "POST", prefer: "return=minimal", body: entry });
    historyEnabled = true;
  } catch (error) {
    if (!error?.details?.missingTable) throw error;
    historyEnabled = false;
  }
}

function consensusItems({ messages, labels, codings, decisions, notes, completed, names, history = [] }) {
  const order = new Map(labels.map((l, i) => [l.id, i]));
  return messages.map((m) => {
    const coders = completed.map((coderId) => {
      const mine = codings.filter((c) => c.coder_id === coderId && Number(c.message_id) === m.id);
      const labelIds = [...new Set(mine.map((c) => c.label_id))].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
      return {
        coderId,
        name: names[coderId] ?? null,
        labels: labelIds.map((labelId) => {
          const own = mine.filter((c) => c.label_id === labelId);
          const quotes = own.map((c) => c.quote);
          return { labelId, count: quotes.length, quotes, boundary: own.some((c) => c.boundary), inquiry: own.filter((c) => c.inquiry === true).length, memos: own.map((c) => c.memo).filter(Boolean) };
        }),
        counts: countsOf(mine.map((c) => c.label_id)),
        inquiryOnly: inquiryOnlyOf(mine),
        // 합의 화면의 채팅창에 각 코더가 드래그한 범위를 그대로 보여 주기 위한 값
        spans: mine.map((c) => ({ id: c.id, message_id: Number(c.message_id), label_id: c.label_id, start_offset: c.start_offset, end_offset: c.end_offset, boundary: Boolean(c.boundary), inquiry: c.inquiry === true })),
        rationale: notes.find((n) => n.coder_id === coderId && Number(n.message_id) === m.id)?.rationale ?? "",
      };
    });
    // 일치: 범주 구성이 같을 때. '의견 탐색/질문' 표시는 불일치 계산에 넣지 않습니다(둘 다 순종이면 일치).
    const agreed = coders.every((c) => sameCounts(c.counts, coders[0].counts));
    // 일치한 메시지의 의견탐색 기본값: 순종이 있고 모든 코더가 '의견 탐색/질문만'으로 표시했을 때만 true
    const agreedInquiry = agreed && coders[0]?.counts[INQUIRY_LABEL] ? coders.every((c) => c.inquiryOnly === true) : null;
    const inquiryDiffers = agreed && agreedInquiry !== null && coders.some((c) => c.inquiryOnly !== coders[0].inquiryOnly);
    const d = decisions.find((x) => Number(x.message_id) === m.id);
    const decoded = d ? decodeFinal(d.final_labels) : null;
    const decidedCounts = decoded?.counts ?? null;
    const decision = d
      ? { labels: Object.keys(decidedCounts), counts: decidedCounts, inquiryOnly: decoded.inquiryOnly, rationale: d.rationale, decidedBy: d.decided_by, decidedByName: names[d.decided_by] ?? null, decidedAt: d.decided_at }
      : null;
    const finalCounts = decision ? decidedCounts : agreed ? coders[0].counts : null;
    const finalInquiryOnly = decision ? decision.inquiryOnly : agreed ? agreedInquiry : null;
    const sameAsAgreed = decision && sameCounts(decidedCounts, coders[0].counts) && Boolean(decision.inquiryOnly) === Boolean(agreedInquiry);
    return {
      messageId: m.id,
      taskCode: m.task_code,
      role: m.role,
      opening: Boolean(m.opening),
      turnIndex: m.turn_index ?? null,
      turn: m.turn ?? null,
      content: m.content,
      coders,
      agreed,
      // 순종은 일치했지만 코더마다 의견탐색 표시가 다름 (불일치는 아님, 참고용)
      inquiryDiffers,
      decision,
      status: decision ? "decided" : agreed ? "agreed" : "pending",
      // agreed: 두 코더 일치(그대로) · modified: 일치했지만 논의 후 최종 값을 바꿈 · resolved: 불일치를 합의 · pending: 미합의
      // (일치한 값과 같은 값으로 저장된 결정은 바꾼 것이 아니므로 '일치')
      kind: agreed ? (decision && !sameAsAgreed ? "modified" : "agreed") : decision ? "resolved" : "pending",
      // 수정 이력 (오래된 것부터): 저장·수정·취소할 때마다 한 줄
      history: history
        .filter((h) => Number(h.message_id) === m.id)
        .map((h) => ({
          action: h.action,
          counts: h.final_labels ? decodeFinal(h.final_labels).counts : null,
          inquiryOnly: h.final_labels ? decodeFinal(h.final_labels).inquiryOnly : null,
          rationale: h.rationale ?? "",
          previousCounts: h.previous_labels ? decodeFinal(h.previous_labels).counts : null,
          previousInquiryOnly: h.previous_labels ? decodeFinal(h.previous_labels).inquiryOnly : null,
          previousRationale: h.previous_rationale ?? "",
          by: h.coder_id,
          byName: names[h.coder_id] ?? null,
          at: h.created_at,
        })),
      finalCounts,
      finalLabels: finalCounts ? Object.keys(finalCounts) : null,
      finalInquiryOnly,
      // 민감도 분석용: 순종에서 의견 탐색/질문만인 경우를 뺀 최종 값
      finalCountsExInquiry: withoutInquiry(finalCounts, finalInquiryOnly),
    };
  });
}

// 최종 점수: 메시지마다 범주별 개수를 화자별로 더합니다.
function finalScores(items, labels) {
  const table = { participant: {}, ai: {} };
  for (const l of labels) table.participant[l.id] = table.ai[l.id] = 0;
  for (const item of items) {
    if (!item.finalCounts) continue;
    const speaker = item.role === "user" ? "participant" : "ai";
    for (const [id, n] of Object.entries(item.finalCounts)) table[speaker][id] = (table[speaker][id] ?? 0) + n;
    if (item.finalCountsExInquiry?.[INQUIRY_LABEL]) table[speaker][EX_INQUIRY_ID] = (table[speaker][EX_INQUIRY_ID] ?? 0) + 1;
  }
  for (const speaker of ["participant", "ai"]) table[speaker][EX_INQUIRY_ID] ??= 0;
  return table;
}

export async function consensusForCode(code, viewer) {
  return consensusView(await consensusData(code, viewer));
}

function consensusView(data) {
  if (!data.ready) return { code: data.row.code, ready: false, completedCount: data.completed.length, message: "두 코더가 모두 '코딩 완료'해야 합의할 수 있습니다." };
  const items = consensusItems(data);
  return {
    code: data.row.code,
    ready: true,
    labels: data.labels,
    coders: data.completed.map((id) => ({ coderId: id, name: data.names[id] ?? null })),
    // 대화 전체 (일치한 메시지도 최종 값을 고칠 수 있도록)
    items,
    progress: {
      disagreed: items.filter((i) => !i.agreed).length,
      decided: items.filter((i) => !i.agreed && i.decision).length,
      pending: items.filter((i) => i.status === "pending").length,
      modified: items.filter((i) => i.kind === "modified").length,
    },
    finalScores: finalScores(items, data.labels),
  };
}

async function editableMessage(coderId, code, messageId) {
  const data = await consensusData(code, { role: "coder", coderId });
  if (!data.ready) throw new HttpError(409, "두 코더가 모두 '코딩 완료'해야 합의할 수 있습니다.");
  const message = data.messages.find((m) => m.id === Number(messageId));
  if (!message) throw new HttpError(404, "이 참가자의 대화에서 해당 메시지를 찾을 수 없습니다.");
  return { data, message };
}

export async function saveConsensusNote(coderId, code, messageId, rationale) {
  const { data, message } = await editableMessage(coderId, code, messageId);
  await supabaseRequest("coding_consensus_notes?on_conflict=participant_code,message_id,coder_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { participant_code: data.row.code, message_id: message.id, coder_id: coderId, rationale: String(rationale ?? "").slice(0, 2000), updated_at: new Date().toISOString() },
  });
}

export async function saveConsensusDecision(coderId, code, messageId, input) {
  const { data, message } = await editableMessage(coderId, code, messageId);
  const known = new Set(data.labels.map((l) => l.id));
  // counts: { 범주 id: 0/1 } 또는 labels(범주 id 목록). 메시지 단위라 1보다 큰 값도 1(있음)로 저장합니다.
  const counts = input.counts && typeof input.counts === "object" ? input.counts : Object.fromEntries((Array.isArray(input.labels) ? input.labels : []).map((id) => [String(id), 1]));
  const labelIds = [];
  for (const [id, value] of Object.entries(counts)) {
    const n = Number(value);
    if (!known.has(id)) throw new HttpError(400, "사용할 수 없는 레이블입니다.");
    if (!Number.isInteger(n) || n < 0 || n > 50) throw new HttpError(400, "범주 값은 0(없음) 또는 1(있음)이어야 합니다.");
    if (n > 0 && !labelIds.includes(id)) labelIds.push(id);
  }
  const rationale = String(input.rationale ?? "").trim().slice(0, 2000);
  if (!rationale) throw new HttpError(400, "최종 근거를 적어 주세요.");
  // 순종이 있으면 '의견 탐색/질문만'인지도 함께 저장합니다.
  const finalLabels = encodeFinal(labelIds, input.inquiryOnly === true);
  const before = data.decisions.find((d) => Number(d.message_id) === message.id);
  const now = new Date().toISOString();
  await supabaseRequest("coding_consensus?on_conflict=participant_code,message_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      participant_code: data.row.code,
      message_id: message.id,
      task_code: message.task_code,
      session_id: message.session_id,
      final_labels: finalLabels,
      rationale,
      decided_by: coderId,
      decided_at: now,
    },
  });
  const entry = {
    participant_code: data.row.code,
    message_id: message.id,
    action: "save",
    final_labels: finalLabels,
    rationale,
    previous_labels: before ? before.final_labels ?? [] : null,
    previous_rationale: before?.rationale ?? null,
    coder_id: coderId,
  };
  await addHistory(entry);
  // 다시 불러오지 않고, 방금 저장한 값으로 화면 데이터를 만들어 돌려줍니다.
  data.decisions = [
    ...data.decisions.filter((d) => Number(d.message_id) !== message.id),
    { participant_code: data.row.code, message_id: message.id, final_labels: finalLabels, rationale, decided_by: coderId, decided_at: now },
  ];
  if (historyEnabled) data.history = [...data.history, { ...entry, created_at: now }];
  return consensusView(data);
}

export async function clearConsensusDecision(coderId, code, messageId) {
  const { data, message } = await editableMessage(coderId, code, messageId);
  const before = data.decisions.find((d) => Number(d.message_id) === message.id);
  if (!before) return consensusView(data);
  await supabaseRequest(`coding_consensus?participant_code=eq.${enc(data.row.code)}&message_id=eq.${message.id}`, { method: "DELETE", prefer: "return=minimal" });
  const entry = {
    participant_code: data.row.code,
    message_id: message.id,
    action: "clear",
    final_labels: null,
    rationale: null,
    previous_labels: before.final_labels ?? [],
    previous_rationale: before.rationale ?? null,
    coder_id: coderId,
  };
  await addHistory(entry);
  data.decisions = data.decisions.filter((d) => d !== before);
  if (historyEnabled) data.history = [...data.history, { ...entry, created_at: new Date().toISOString() }];
  return consensusView(data);
}

// '최종 코딩' 탭: 두 코더 이상이 완료한 참가자의 메시지별 최종 값과 근거 (코더는 자기가 완료한 참가자만)
export async function finalsForViewer(viewer) {
  const scope = await codingScope();
  const statuses = (await statusRows("", scope)).filter((s) => s.completed_at);
  const byCode = new Map();
  for (const s of statuses) byCode.set(s.participant_code, [...(byCode.get(s.participant_code) ?? []), String(s.coder_id)]);
  const codes = [...byCode.entries()].filter(([, coders]) => coders.length >= 2 && (viewer.role === "admin" || coders.includes(viewer.coderId))).map(([code]) => code).sort();
  const [loaded, labels] = await Promise.all([loadMany(codes, { statuses, scope }), listLabels()]);
  const rows = [];
  let names = {};
  for (const code of codes) {
    const data = loaded.get(code);
    if (!data?.ready) continue;
    names = data.names;
    for (const item of consensusItems(data)) {
      rows.push({
        code,
        messageId: item.messageId,
        taskCode: item.taskCode,
        role: item.role,
        opening: item.opening,
        turn: item.turn,
        content: item.content,
        kind: item.kind,
        finalCounts: item.finalCounts,
        finalInquiryOnly: item.finalInquiryOnly,
        finalCountsExInquiry: item.finalCountsExInquiry,
        // 각 코더가 처음 붙인 범주 (합의 전)
        coders: item.coders.map((c) => ({ coderId: c.coderId, counts: c.counts, inquiryOnly: c.inquiryOnly, rationale: c.rationale })),
        decision: item.decision,
        history: item.history,
      });
    }
  }
  return { scope, labels, coderNames: names, codes, rows };
}

// 관리자 엑셀용: 비교 가능한 참가자의 메시지별 최종 값
export async function finalCodingsForCodes(codes) {
  const out = [];
  let labels = null;
  const loaded = await loadMany(codes.filter((c) => /^\d{8}$/.test(String(c ?? ""))));
  for (const code of codes) {
    const data = loaded.get(String(code));
    if (!data?.ready) continue;
    labels = data.labels;
    for (const item of consensusItems(data)) out.push({ code: data.row.code, ...item });
  }
  return { labels: labels ?? (await listLabels()), rows: out };
}

/* ---------------- 코딩 차수 ---------------- */
// 참가자를 1차·2차…로 나눕니다. 예: 1차 몇 명으로 신뢰도와 불일치를 확인해 매뉴얼·기준을 합의하고, 2차에서 나머지를 코딩합니다.
const MAX_ROUND = 20;

async function roundMembers({ optional = false } = {}) {
  try {
    return (await fetchAll("coding_round_members?select=participant_code,round,assigned_at&order=round.asc")) ?? [];
  } catch (error) {
    // 코딩 화면은 차수 표(202612070002 마이그레이션)가 없어도 차수 없이 동작합니다.
    if (optional && error?.details?.missingTable) return [];
    throw error;
  }
}

function roundNumber(value) {
  const round = Number(value);
  if (!Number.isInteger(round) || round < 1 || round > MAX_ROUND) throw new HttpError(400, `차수는 1~${MAX_ROUND} 사이 숫자여야 합니다.`);
  return round;
}

// 관리자 화면: 차수별 참가자와 코딩 진행, 아직 차수가 없는 실제 참가자(대화가 있는 사람만, 테스트 코드 제외)
export async function codingRounds() {
  const [participants, members] = await Promise.all([codingParticipants(null), roundMembers()]);
  const byCode = new Map(participants.map((p) => [p.code, p]));
  const rounds = new Map();
  for (const m of members) {
    const round = Number(m.round);
    const p = byCode.get(m.participant_code);
    const list = rounds.get(round) ?? [];
    list.push({ code: m.participant_code, assignedAt: m.assigned_at, exchanges: p?.exchanges ?? { task1: 0, task2: 0 }, completedBy: p?.completedBy ?? [] });
    rounds.set(round, list);
  }
  const assigned = new Set(members.map((m) => m.participant_code));
  return {
    rounds: [...rounds.entries()].sort((a, b) => a[0] - b[0]).map(([round, codes]) => ({ round, codes: codes.sort((a, b) => a.code.localeCompare(b.code)) })),
    unassigned: participants.filter((p) => !assigned.has(p.code) && !isTestCode(p.code)).map((p) => p.code),
    coders: await coderNames([...new Set(participants.flatMap((p) => p.completedBy ?? []))]),
  };
}

// add: 이 차수에 넣을 코드 (다른 차수에 있던 코드는 옮겨 옵니다), remove: 이 차수에서 뺄 코드
export async function setRoundMembers(value, { add = [], remove = [] } = {}) {
  const round = roundNumber(value);
  const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map((c) => String(c).trim()).filter(Boolean))];
  const toAdd = clean(add);
  const toRemove = clean(remove);
  if ([...toAdd, ...toRemove].some((c) => !/^\d{8}$/.test(c))) throw new HttpError(400, "참가자 코드는 숫자 8자리여야 합니다.");
  if (toAdd.length) {
    const known = new Set((await fetchIn("participant_codes", "code", toAdd, "select=code")).map((r) => r.code));
    const missing = toAdd.filter((c) => !known.has(c));
    if (missing.length) throw new HttpError(400, `없는 참가자 코드입니다: ${missing.join(", ")}`);
    const now = new Date().toISOString();
    await supabaseRequest("coding_round_members?on_conflict=participant_code", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: toAdd.map((code) => ({ participant_code: code, round, assigned_at: now })),
    });
  }
  if (toRemove.length) {
    await supabaseRequest(`coding_round_members?round=eq.${round}&participant_code=in.(${toRemove.join(",")})`, { method: "DELETE", prefer: "return=minimal" });
  }
  return { added: toAdd.length, removed: toRemove.length };
}

const ratio = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);
function cellStats(cell) {
  const total = cell.both + cell.aOnly + cell.bOnly + cell.neither;
  const kappa = cohenKappa(cell);
  return {
    ...cell,
    cells: total,
    agreement: ratio(cell.both + cell.neither, total),
    kappa: kappa == null ? null : Math.round(kappa * 1000) / 1000,
    positiveAgreement: ratio(cell.both, cell.both + cell.aOnly + cell.bOnly),
  };
}

// 차수 보고서: 차수 전체 신뢰도(참가자를 모두 합친 메시지×레이블 칸 기준), 참가자별 신뢰도, 불일치 항목, 최종 값
export async function roundReport(value) {
  const round = roundNumber(value);
  const members = (await fetchAll(`coding_round_members?round=eq.${round}&select=participant_code&order=participant_code.asc`)) ?? [];
  const codes = members.map((m) => m.participant_code).sort();
  const scope = await codingScope();
  const [labels, byCode] = await Promise.all([listLabels(), loadMany(codes, { scope })]);
  const loaded = codes.map((code) => byCode.get(code) ?? null);
  const names = {};
  const participants = [];
  const pairs = [];
  const pooled = new Map();
  const disagreements = [];
  const finals = [];
  codes.forEach((code, index) => {
    const data = loaded[index];
    if (!data?.ready) {
      participants.push({ code, ready: false, completedBy: data?.completed ?? [] });
      return;
    }
    Object.assign(names, data.names);
    for (const part of reliabilityScopes(scope)) {
      const messages = data.messages.filter(inTask(part));
      if (!messages.length) continue; // 이 과제의 대화가 없는 참가자
      const codings = data.codings.filter(inTask(part));
      const byCoder = (id) => codings.filter((c) => c.coder_id === id);
      for (let i = 0; i < data.completed.length; i += 1) {
      for (let j = i + 1; j < data.completed.length; j += 1) {
        const [a, b] = [data.completed[i], data.completed[j]];
        const result = compareCoders(messages, data.labels, byCoder(a), byCoder(b));
        pairs.push({ scope: part, code, coderA: a, coderB: b, messages: result.units.messages, ...cellStats(result.overall), codedMessages: result.codedMessages });
        const key = `${part}|${a}|${b}`;
        const sum = pooled.get(key) ?? { scope: part, coderA: a, coderB: b, codes: [], perLabel: new Map(), extra: new Map() };
        sum.codes.push(code);
        // 순종(의견탐색 제외)은 전체 합계에 넣지 않고 따로 모읍니다.
        for (const cell of result.perLabelExtra ?? []) {
          const acc = sum.extra.get(cell.labelId) ?? { baseLabelId: cell.baseLabelId, both: 0, aOnly: 0, bOnly: 0, neither: 0 };
          for (const k of ["both", "aOnly", "bOnly", "neither"]) acc[k] += cell[k];
          sum.extra.set(cell.labelId, acc);
        }
        for (const cell of result.perLabel) {
          const acc = sum.perLabel.get(cell.labelId) ?? { both: 0, aOnly: 0, bOnly: 0, neither: 0 };
          for (const k of Object.keys(acc)) acc[k] += cell[k];
          sum.perLabel.set(cell.labelId, acc);
        }
        pooled.set(key, sum);
      }
      }
    }
    const items = consensusItems(data);
    for (const item of items) {
      finals.push({ code, ...item });
      if (!item.agreed) disagreements.push({ code, ...item });
    }
    participants.push({
      code,
      ready: true,
      completedBy: data.completed,
      messages: items.length,
      disagreed: items.filter((i) => !i.agreed).length,
      decided: items.filter((i) => !i.agreed && i.decision).length,
      pending: items.filter((i) => i.status === "pending").length,
      finalScores: finalScores(items, data.labels),
    });
  });
  const reliability = [...pooled.values()].map((sum) => {
    const overall = { both: 0, aOnly: 0, bOnly: 0, neither: 0 };
    const perLabel = [...sum.perLabel.entries()].map(([labelId, cell]) => {
      for (const k of Object.keys(overall)) overall[k] += cell[k];
      return { labelId, ...cellStats(cell) };
    });
    const perLabelExtra = [...sum.extra.entries()].map(([labelId, { baseLabelId, ...cell }]) => ({ labelId, baseLabelId, ...cellStats(cell) }));
    return { scope: sum.scope, coderA: sum.coderA, coderB: sum.coderB, participants: sum.codes.length, overall: cellStats(overall), perLabel, perLabelExtra };
  });
  // 정렬: 코더 쌍 → 전체 · 과제 1 · 과제 2
  const scopeOrder = (x) => RELIABILITY_SCOPES.indexOf(x.scope);
  reliability.sort((x, y) => `${x.coderA}|${x.coderB}`.localeCompare(`${y.coderA}|${y.coderB}`) || scopeOrder(x) - scopeOrder(y));
  pairs.sort((x, y) => scopeOrder(x) - scopeOrder(y) || x.code.localeCompare(y.code));
  return { round, scope, codes, labels, coderNames: names, participants, reliability, pairs, disagreements, finalCodings: finals, generatedAt: new Date().toISOString() };
}
