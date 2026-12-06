import { compareCoders } from "./agreement.js";
import { fetchAll, fetchIn } from "./admin-data.js";
import { HttpError } from "./http.js";
import { isCompleteRanking } from "./rankings.js";
import { supabaseRequest } from "./supabase.js";
import { task1GreetingText } from "./task1.js";
import { TASK2_CHOICES, task2OpeningText } from "./task2.js";

// 대화 코딩 데이터. 코더는 자기 코딩만 볼 수 있고, 다른 코더의 코딩은
// 두 코더가 모두 그 참가자를 "코딩 완료"한 뒤 비교 화면에서만 공개됩니다.

const LABEL_COLUMNS = "id,hotkey,name,description,examples,color,active,sort_order,updated_at,updated_by";
const CODING_COLUMNS = "id,coder_id,participant_code,task_code,session_id,message_id,speaker,label_id,quote,start_offset,end_offset,memo,created_at,updated_at";
const enc = encodeURIComponent;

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

const TASK_BY_SESSION = (row) => new Map([[row.session_id, "TASK_1_DESERT"], [row.task2_session_id, "TASK_2_CONFLICT"]].filter(([id]) => id));

// AI의 첫 메시지는 화면에 고정 문구로만 보여 주고 messages 테이블에는 없습니다.
// 코딩할 수 있도록 서버에 저장된 초기 순위·초기 의견으로 같은 문구를 다시 만들어, 음수 id의 메시지로 넣습니다.
export const OPENING_MESSAGE_IDS = { TASK_1_DESERT: -1, TASK_2_CONFLICT: -2 };

async function openingText(taskCode, sessionId) {
  const sid = enc(sessionId);
  if (taskCode === "TASK_1_DESERT") {
    const saved = (await supabaseRequest(`task1_rankings?session_id=eq.${sid}&select=initial_ranking,ai_ranking&limit=1`))?.[0];
    return isCompleteRanking(saved?.initial_ranking) && isCompleteRanking(saved?.ai_ranking) ? task1GreetingText(saved.initial_ranking, saved.ai_ranking) : null;
  }
  const choice = (await supabaseRequest(`task2_opinions?session_id=eq.${sid}&select=initial_choice&limit=1`))?.[0]?.initial_choice;
  return TASK2_CHOICES.has(choice) ? task2OpeningText(choice).join("\n") : null;
}

// 코딩 대상 메시지: AI의 첫 메시지, 참가자 발화, 참가자 발화에 대한 AI 응답 (응답이 실패한 참가자 메시지는 제외)
export async function conversationMessages(row) {
  const taskBy = TASK_BY_SESSION(row);
  if (!taskBy.size) return [];
  // 메시지와 첫 메시지 문구(초기 순위·의견)를 동시에 불러옵니다.
  const [rows, openingTexts] = await Promise.all([
    fetchIn("messages", "session_id", [...taskBy.keys()], "select=id,session_id,role,content,client_message_id,turn_index,created_at&order=created_at.asc"),
    Promise.all([...taskBy].map(([sessionId, taskCode]) => openingText(taskCode, sessionId))),
  ]);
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
  return [...openings.filter(Boolean), ...messages].sort(
    (x, y) => TASK_ORDER[x.task_code] - TASK_ORDER[y.task_code] || Number(Boolean(y.opening)) - Number(Boolean(x.opening)) || (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0),
  );
}
const TASK_ORDER = { TASK_1_DESERT: 1, TASK_2_CONFLICT: 2 };

async function statusRows(filter) {
  return (await fetchAll(`coding_status?${filter}select=coder_id,participant_code,completed_at`)) ?? [];
}

// 코딩할 참가자 목록: 대화가 있는 참가자만
export async function codingParticipants(coderId) {
  const codes = await fetchAll("participant_codes?select=code,session_id,task2_session_id&order=code.asc");
  const sessionIds = codes.flatMap((c) => [c.session_id, c.task2_session_id]).filter(Boolean);
  const [messages, statuses, mine] = await Promise.all([
    fetchIn("messages", "session_id", sessionIds, "select=session_id,role"),
    statusRows(""),
    coderId ? fetchAll(`codings?coder_id=eq.${enc(coderId)}&select=participant_code`) : Promise.resolve([]),
  ]);
  const messageCount = new Map();
  for (const m of messages) if (m.role === "assistant") messageCount.set(m.session_id, (messageCount.get(m.session_id) ?? 0) + 1);
  const mineCount = new Map();
  for (const c of mine) mineCount.set(c.participant_code, (mineCount.get(c.participant_code) ?? 0) + 1);
  return codes
    .map((c) => {
      const completedBy = statuses.filter((s) => s.participant_code === c.code && s.completed_at).map((s) => s.coder_id);
      return {
        code: c.code,
        exchanges: { task1: messageCount.get(c.session_id) ?? 0, task2: messageCount.get(c.task2_session_id) ?? 0 },
        myCodings: mineCount.get(c.code) ?? 0,
        myCompleted: coderId ? completedBy.includes(coderId) : null,
        completedCount: completedBy.length,
        // 관리자에게만 누가 완료했는지 보여 줍니다. 코더에게는 완료 인원만 보입니다.
        ...(coderId ? {} : { completedBy }),
      };
    })
    .filter((p) => p.exchanges.task1 + p.exchanges.task2 > 0);
}

export async function myStatus(coderId, code) {
  const rows = await supabaseRequest(`coding_status?coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(code)}&select=completed_at&limit=1`);
  return rows?.[0]?.completed_at ?? null;
}

export async function conversationForCoder(coderId, code) {
  const row = await codeRow(code);
  const [messages, codings, completedAt] = await Promise.all([
    conversationMessages(row),
    fetchAll(`codings?coder_id=eq.${enc(coderId)}&participant_code=eq.${enc(code)}&select=${CODING_COLUMNS}&order=created_at.asc`),
    myStatus(coderId, code),
  ]);
  return { code, messages, codings, completedAt };
}

async function assertEditable(coderId, code) {
  if (await myStatus(coderId, code)) throw new HttpError(409, "이 참가자는 코딩 완료 상태입니다. 수정하려면 먼저 '완료 취소'를 눌러 주세요.");
}

export async function addCoding(coderId, input) {
  const row = await codeRow(input.code);
  // 확인에 필요한 조회를 한꺼번에 보냅니다 (드래그 한 번의 저장 시간을 줄이기 위해).
  const [completedAt, messages, labels] = await Promise.all([myStatus(coderId, row.code), conversationMessages(row), listLabels()]);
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
  if (input.start !== undefined || input.end !== undefined) {
    const messages = await conversationMessages(await codeRow(coding.participant_code));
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
  return fetchAll(`codings?coder_id=eq.${enc(coderId)}&select=${CODING_COLUMNS}&order=participant_code.asc`);
}

export async function setComplete(coderId, code, completed) {
  const row = await codeRow(code);
  const now = new Date().toISOString();
  await supabaseRequest("coding_status?on_conflict=coder_id,participant_code", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { coder_id: coderId, participant_code: row.code, completed_at: completed ? now : null, updated_at: now },
  });
}

/* ---------------- 비교 ---------------- */
// viewer: { role: "coder", coderId } 또는 { role: "admin" }
export async function compareForCode(code, viewer) {
  const row = await codeRow(code);
  const completed = (await statusRows(`participant_code=eq.${enc(row.code)}&`)).filter((s) => s.completed_at).map((s) => s.coder_id).sort();
  if (viewer.role === "coder" && !completed.includes(viewer.coderId)) {
    throw new HttpError(403, "이 참가자를 먼저 '코딩 완료'해야 다른 코더와 비교할 수 있습니다.");
  }
  if (completed.length < 2) {
    return { code: row.code, ready: false, completedCount: completed.length, message: "다른 코더가 아직 이 참가자의 코딩을 완료하지 않았습니다." };
  }
  const [messages, labels, codings] = await Promise.all([
    conversationMessages(row),
    listLabels(),
    fetchIn("codings", "coder_id", completed, `participant_code=eq.${enc(row.code)}&select=${CODING_COLUMNS}&order=created_at.asc`),
  ]);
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
  return { code: row.code, ready: true, labels, pairs, codings: viewer.role === "admin" ? codings : codings.filter((c) => pairs.some((p) => p.coderA === c.coder_id || p.coderB === c.coder_id)) };
}

// 참가자별 일치율 요약 (비교 가능한 참가자만)
export async function agreementSummary(viewer) {
  const statuses = (await statusRows("")).filter((s) => s.completed_at);
  const byCode = new Map();
  for (const s of statuses) byCode.set(s.participant_code, [...(byCode.get(s.participant_code) ?? []), s.coder_id]);
  const codes = [...byCode.entries()].filter(([, coders]) => coders.length >= 2 && (viewer.role === "admin" || coders.includes(viewer.coderId))).map(([code]) => code).sort();
  const results = [];
  for (const code of codes) {
    const comparison = await compareForCode(code, viewer);
    for (const pair of comparison.pairs) {
      results.push({
        code,
        coderA: pair.coderA,
        coderB: pair.coderB,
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

// 관리자 엑셀용: 선택한 참가자들의 모든 코딩
export async function codingsForCodes(codes) {
  return fetchIn("codings", "participant_code", codes, `select=${CODING_COLUMNS}&order=participant_code.asc`);
}
