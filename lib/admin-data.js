import { HttpError } from "./http.js";
import { nextTask, PLAN_LABELS, planTasks, TASK1, TASK2 } from "./plan.js";
import { supabaseRequest } from "./supabase.js";

const PAGE = 1000; // Supabase가 한 번에 돌려주는 최대 행 수
const IN_CHUNK = 50; // in.(...) 필터 하나에 넣는 값 수 (URL 길이 제한)

const CODE_COLUMNS = "code,status,task_plan,session_id,consented_at,consent_version,started_at,completed_at,last_seen_at,task2_session_id,task2_status,task2_started_at,task2_completed_at,task2_last_seen_at,created_at";
const SESSION_COLUMNS = "id,task_code,status,current_stage,started_at,completed_at,last_seen_at,study_version,prompt_version,model_config";

export async function fetchAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await supabaseRequest(`${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}&offset=${offset}`);
    rows.push(...(page ?? []));
    if (!page || page.length < PAGE) return rows;
  }
}

async function fetchIn(table, column, values, rest) {
  const unique = [...new Set(values.filter(Boolean))];
  const rows = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const list = unique.slice(i, i + IN_CHUNK).map(encodeURIComponent).join(",");
    rows.push(...await fetchAll(`${table}?${column}=in.(${list})&${rest}`));
  }
  return rows;
}

const seconds = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000)) : null);

function taskStatus(codeRow, task, session) {
  if (!planTasks(codeRow.task_plan).includes(task)) return "미배정";
  if (!session) return "시작 전";
  return session.status === "complete" ? "완료" : "진행 중";
}

// 참가자 한 명의 진행 현황 요약 (목록·엑셀 공통)
export function summarize(codeRow, sessionsById) {
  const s1 = sessionsById.get(codeRow.session_id) ?? null;
  const s2 = sessionsById.get(codeRow.task2_session_id) ?? null;
  const tasks = planTasks(codeRow.task_plan);
  const next = nextTask(codeRow);
  const started = Boolean(s1 || s2);
  return {
    code: codeRow.code,
    plan: codeRow.task_plan ?? "1-2",
    planLabel: PLAN_LABELS[codeRow.task_plan ?? "1-2"],
    planLocked: started,
    overall: codeRow.status === "withdrawn" ? "철회" : !started ? (codeRow.consented_at ? "동의함 · 과제 시작 전" : "시작 전") : next ? "진행 중" : "모두 완료",
    nextTask: next,
    consentedAt: codeRow.consented_at ?? null,
    consentVersion: codeRow.consent_version ?? null,
    lastSeenAt: [s1?.last_seen_at, s2?.last_seen_at, codeRow.last_seen_at, codeRow.task2_last_seen_at].filter(Boolean).sort().pop() ?? null,
    task1: {
      assigned: tasks.includes(TASK1),
      order: tasks.indexOf(TASK1) + 1 || null,
      status: taskStatus(codeRow, TASK1, s1),
      stage: s1?.current_stage ?? null,
      sessionId: s1?.id ?? null,
      startedAt: s1?.started_at ?? null,
      completedAt: s1?.completed_at ?? null,
      durationSec: seconds(s1?.started_at, s1?.completed_at),
    },
    task2: {
      assigned: tasks.includes(TASK2),
      order: tasks.indexOf(TASK2) + 1 || null,
      status: taskStatus(codeRow, TASK2, s2),
      stage: s2?.current_stage ?? null,
      sessionId: s2?.id ?? null,
      startedAt: s2?.started_at ?? null,
      completedAt: s2?.completed_at ?? null,
      durationSec: seconds(s2?.started_at, s2?.completed_at),
    },
  };
}

export async function listParticipants() {
  const codes = await fetchAll(`participant_codes?select=${CODE_COLUMNS}&order=code.asc`);
  const sessions = await fetchIn("sessions", "id", codes.flatMap((c) => [c.session_id, c.task2_session_id]), `select=${SESSION_COLUMNS}`);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  return codes.map((c) => summarize(c, byId));
}

// 선택한 참가자들의 전체 기록 (상세 보기·엑셀 내보내기)
export async function participantRecords(codeList) {
  const codes = await fetchIn("participant_codes", "code", codeList, `select=${CODE_COLUMNS}&order=code.asc`);
  if (!codes.length) return [];
  const sessionIds = codes.flatMap((c) => [c.session_id, c.task2_session_id]).filter(Boolean);
  const [sessions, rankings, opinions, messages, events] = await Promise.all([
    fetchIn("sessions", "id", sessionIds, `select=${SESSION_COLUMNS}`),
    fetchIn("task1_rankings", "session_id", sessionIds, "select=*"),
    fetchIn("task2_opinions", "session_id", sessionIds, "select=*"),
    fetchIn("messages", "session_id", sessionIds, "select=session_id,role,content,turn_index,client_message_id,model,latency_ms,created_at&order=created_at.asc"),
    fetchIn("events", "session_id", sessionIds, "select=session_id,event_type,payload,client_occurred_at,created_at&order=created_at.asc"),
  ]);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const group = (rows) => rows.reduce((map, row) => map.set(row.session_id, [...(map.get(row.session_id) ?? []), row]), new Map());
  const messagesBy = group(messages);
  const eventsBy = group(events);
  const rankingBy = new Map(rankings.map((r) => [r.session_id, r]));
  const opinionBy = new Map(opinions.map((o) => [o.session_id, o]));

  return codes.map((c) => {
    const summary = summarize(c, byId);
    const s1 = c.session_id, s2 = c.task2_session_id;
    const task1Messages = (messagesBy.get(s1) ?? []).map((m) => ({ ...m, task: TASK1 }));
    const task2Messages = (messagesBy.get(s2) ?? []).map((m) => ({ ...m, task: TASK2 }));
    return {
      summary,
      task1: { session: byId.get(s1) ?? null, ranking: rankingBy.get(s1) ?? null, messages: task1Messages, events: eventsBy.get(s1) ?? [] },
      task2: { session: byId.get(s2) ?? null, opinion: opinionBy.get(s2) ?? null, messages: task2Messages, events: eventsBy.get(s2) ?? [] },
    };
  });
}

export async function setPlan(codeList, plan) {
  const codes = await fetchIn("participant_codes", "code", codeList, "select=code,session_id,task2_session_id,status");
  const found = new Set(codes.map((c) => c.code));
  const locked = codes.filter((c) => c.session_id || c.task2_session_id || c.status === "withdrawn").map((c) => c.code);
  const editable = codes.filter((c) => !locked.includes(c.code)).map((c) => c.code);
  for (let i = 0; i < editable.length; i += IN_CHUNK) {
    const list = editable.slice(i, i + IN_CHUNK).join(",");
    // 경쟁 상태 방지: 그 사이에 과제를 시작한 코드는 바꾸지 않습니다.
    await supabaseRequest(`participant_codes?code=in.(${list})&session_id=is.null&task2_session_id=is.null`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { task_plan: plan },
    });
  }
  return { updated: editable, locked, notFound: codeList.filter((c) => !found.has(c)) };
}

export async function createCodes(count, plan) {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new HttpError(400, "한 번에 1~500개까지 만들 수 있습니다.");
  const { randomInt } = await import("node:crypto");
  const created = [];
  for (let attempt = 0; attempt < 5 && created.length < count; attempt += 1) {
    const batch = new Set();
    while (batch.size < (count - created.length)) batch.add(String(randomInt(10_000_000, 100_000_000)));
    const rows = await supabaseRequest("participant_codes?on_conflict=code", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: [...batch].map((code) => ({ code, task_plan: plan })),
    });
    created.push(...(rows ?? []).map((r) => r.code));
  }
  if (created.length < count) throw new HttpError(500, "코드를 충분히 만들지 못했습니다. 다시 시도해 주세요.");
  return created.sort();
}
