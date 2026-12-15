import { HttpError } from "./http.js";
import { nextTask, PLAN_LABELS, planTasks, TASK1, TASK2 } from "./plan.js";
import { supabaseRequest } from "./supabase.js";

const PAGE = 1000; // Supabase가 한 번에 돌려주는 최대 행 수
const IN_CHUNK = 50; // in.(...) 필터 하나에 넣는 값 수 (URL 길이 제한)

// '*'로 읽어 withdrawn_at 열(202612150001 마이그레이션)이 없어도 목록이 열립니다.
const CODE_COLUMNS = "*";
const ERROR_COLUMNS = "id,created_at,source,level,endpoint,status,message,detail,participant_code,session_id,task_code,page,user_agent";
const SESSION_COLUMNS = "id,task_code,status,current_stage,started_at,completed_at,last_seen_at,study_version,prompt_version,model_config";

export async function fetchAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await supabaseRequest(`${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}&offset=${offset}`);
    rows.push(...(page ?? []));
    if (!page || page.length < PAGE) return rows;
  }
}

export async function fetchIn(table, column, values, rest) {
  const unique = [...new Set(values.filter((v) => v != null && v !== "").map(String))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) chunks.push(unique.slice(i, i + IN_CHUNK).map(encodeURIComponent).join(","));
  // 묶음을 차례로 기다리지 않고 동시에 보냅니다 (순서는 묶음 순서대로 유지).
  const pages = await Promise.all(chunks.map((list) => fetchAll(`${table}?${column}=in.(${list})&${rest}`)));
  return pages.flat();
}

const seconds = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000)) : null);

function taskStatus(codeRow, task, session) {
  if (!planTasks(codeRow.task_plan).includes(task)) return "미배정";
  if (!session) return "시작 전";
  return session.status === "complete" ? "완료" : "진행 중";
}

// 관리자 테스트 코드: 같은 숫자 8개 (예: 11111111). 목록에서 실제 참가자와 나눠 봅니다.
export function isTestCode(code) {
  return /^(\d)\1{7}$/.test(String(code ?? ""));
}

// 참여 중단: 관리자가 중단한 코드(withdrawn_at) 또는 예전 방식의 철회 상태
export const isWithdrawn = (codeRow) => Boolean(codeRow?.withdrawn_at) || codeRow?.status === "withdrawn";
export const WITHDRAWN_LABEL = "참여 중단";

function overallStatus(codeRow, started, next) {
  if (isWithdrawn(codeRow)) return WITHDRAWN_LABEL;
  if (!started) return codeRow.consented_at ? "동의함 · 과제 시작 전" : "시작 전";
  if (next) return "진행 중";
  return codeRow.survey_completed_at ? "사후 설문 완료" : "과제 완료 · 설문 전";
}

// 참가자 한 명의 진행 현황 요약 (목록·엑셀 공통)
export function summarize(codeRow, sessionsById, errorStats = null) {
  const s1 = sessionsById.get(codeRow.session_id) ?? null;
  const s2 = sessionsById.get(codeRow.task2_session_id) ?? null;
  const tasks = planTasks(codeRow.task_plan);
  const next = nextTask(codeRow);
  const started = Boolean(s1 || s2);
  return {
    code: codeRow.code,
    test: isTestCode(codeRow.code),
    plan: codeRow.task_plan ?? "1-2",
    planLabel: PLAN_LABELS[codeRow.task_plan ?? "1-2"],
    planLocked: started || isWithdrawn(codeRow), // 시작했거나 참여 중단한 코드는 배정을 못 바꿈
    overall: overallStatus(codeRow, started, next),
    withdrawnAt: codeRow.withdrawn_at ?? null,
    nextTask: next,
    consentedAt: codeRow.consented_at ?? null,
    consentVersion: codeRow.consent_version ?? null,
    lastSeenAt: [s1?.last_seen_at, s2?.last_seen_at, codeRow.last_seen_at, codeRow.task2_last_seen_at].filter(Boolean).sort().pop() ?? null,
    survey: {
      clickedAt: codeRow.survey_clicked_at ?? null,
      completedAt: codeRow.survey_completed_at ?? null,
      source: codeRow.survey_completion_source ?? null,
      responseId: codeRow.survey_response_id ?? null,
    },
    errors: errorStats ?? { count: 0, errorCount: 0, lastAt: null },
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

// 오류 기록의 참가자 코드: 기록에 코드가 없으면 세션으로 찾습니다.
function sessionCodeMap(codes) {
  const map = new Map();
  for (const c of codes) {
    if (c.session_id) map.set(c.session_id, c.code);
    if (c.task2_session_id) map.set(c.task2_session_id, c.code);
  }
  return map;
}
const errorCode = (row, sessionToCode) => row.participant_code || sessionToCode.get(row.session_id) || null;

export async function listParticipants() {
  const codes = await fetchAll(`participant_codes?select=${CODE_COLUMNS}&order=code.asc`);
  const [sessions, errors] = await Promise.all([
    fetchIn("sessions", "id", codes.flatMap((c) => [c.session_id, c.task2_session_id]), `select=${SESSION_COLUMNS}`),
    fetchAll("error_logs?select=participant_code,session_id,level,created_at&order=created_at.asc"),
  ]);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const sessionToCode = sessionCodeMap(codes);
  const stats = new Map();
  for (const row of errors) {
    const code = errorCode(row, sessionToCode);
    if (!code) continue;
    const stat = stats.get(code) ?? { count: 0, errorCount: 0, lastAt: null };
    stat.count += 1;
    if (row.level === "error") stat.errorCount += 1;
    stat.lastAt = row.created_at;
    stats.set(code, stat);
  }
  return codes.map((c) => summarize(c, byId, stats.get(c.code)));
}

// 최근 오류 기록 (참가자를 특정할 수 없는 오류 포함)
export async function listErrors(limit = 300) {
  const rows = await supabaseRequest(`error_logs?select=${ERROR_COLUMNS}&order=created_at.desc&limit=${Math.min(1000, Math.max(1, limit))}`);
  const sessionIds = (rows ?? []).filter((r) => !r.participant_code && r.session_id).map((r) => r.session_id);
  const codes = sessionIds.length
    ? [
        ...(await fetchIn("participant_codes", "session_id", sessionIds, "select=code,session_id,task2_session_id")),
        ...(await fetchIn("participant_codes", "task2_session_id", sessionIds, "select=code,session_id,task2_session_id")),
      ]
    : [];
  const sessionToCode = sessionCodeMap(codes);
  return (rows ?? []).map((r) => ({ ...r, participant_code: errorCode(r, sessionToCode) }));
}

export async function setSurvey(code, completed) {
  const rows = await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}&select=code&limit=1`);
  if (!rows?.length) throw new HttpError(404, "참가자 코드를 찾을 수 없습니다.");
  await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: completed
      ? { survey_completed_at: new Date().toISOString(), survey_completion_source: "admin" }
      : { survey_completed_at: null, survey_completion_source: null, survey_response_id: null },
  });
}

// 선택한 참가자들의 전체 기록 (상세 보기·엑셀 내보내기)
export async function participantRecords(codeList) {
  const codes = await fetchIn("participant_codes", "code", codeList, `select=${CODE_COLUMNS}&order=code.asc`);
  if (!codes.length) return [];
  const sessionIds = codes.flatMap((c) => [c.session_id, c.task2_session_id]).filter(Boolean);
  const [sessions, rankings, opinions, messages, events, errorsByCode, errorsBySession] = await Promise.all([
    fetchIn("sessions", "id", sessionIds, `select=${SESSION_COLUMNS}`),
    fetchIn("task1_rankings", "session_id", sessionIds, "select=*"),
    fetchIn("task2_opinions", "session_id", sessionIds, "select=*"),
    fetchIn("messages", "session_id", sessionIds, "select=session_id,role,content,turn_index,client_message_id,model,latency_ms,created_at&order=created_at.asc"),
    fetchIn("events", "session_id", sessionIds, "select=session_id,event_type,payload,client_occurred_at,created_at&order=created_at.asc"),
    fetchIn("error_logs", "participant_code", codes.map((c) => c.code), `select=${ERROR_COLUMNS}&order=created_at.asc`),
    fetchIn("error_logs", "session_id", sessionIds, `select=${ERROR_COLUMNS}&order=created_at.asc`),
  ]);
  const sessionToCode = sessionCodeMap(codes);
  const errorsFor = new Map();
  const seenErrors = new Set();
  for (const row of [...errorsByCode, ...errorsBySession]) {
    if (seenErrors.has(row.id)) continue;
    seenErrors.add(row.id);
    const code = errorCode(row, sessionToCode);
    if (code) errorsFor.set(code, [...(errorsFor.get(code) ?? []), row]);
  }
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const group = (rows) => rows.reduce((map, row) => map.set(row.session_id, [...(map.get(row.session_id) ?? []), row]), new Map());
  const messagesBy = group(messages);
  const eventsBy = group(events);
  const rankingBy = new Map(rankings.map((r) => [r.session_id, r]));
  const opinionBy = new Map(opinions.map((o) => [o.session_id, o]));

  return codes.map((c) => {
    const errors = (errorsFor.get(c.code) ?? []).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const summary = summarize(c, byId, {
      count: errors.length,
      errorCount: errors.filter((e) => e.level === "error").length,
      lastAt: errors.at(-1)?.created_at ?? null,
    });
    const s1 = c.session_id, s2 = c.task2_session_id;
    const task1Messages = (messagesBy.get(s1) ?? []).map((m) => ({ ...m, task: TASK1 }));
    const task2Messages = (messagesBy.get(s2) ?? []).map((m) => ({ ...m, task: TASK2 }));
    return {
      summary,
      task1: { session: byId.get(s1) ?? null, ranking: rankingBy.get(s1) ?? null, messages: task1Messages, events: eventsBy.get(s1) ?? [] },
      task2: { session: byId.get(s2) ?? null, opinion: opinionBy.get(s2) ?? null, messages: task2Messages, events: eventsBy.get(s2) ?? [] },
      errors,
    };
  });
}

export async function setPlan(codeList, plan) {
  const codes = await fetchIn("participant_codes", "code", codeList, "select=*");
  const found = new Set(codes.map((c) => c.code));
  const locked = codes.filter((c) => c.session_id || c.task2_session_id || isWithdrawn(c)).map((c) => c.code);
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

// 선택한 참가자의 참여를 중단(withdrawn=true)하거나 재개합니다.
// 중단: 코드로 들어올 수 없고, 진행 중이던 세션은 'withdrawn'이 되어 채팅·저장이 막힙니다. 진행 기록은 그대로 둡니다.
// 재개: 중단 표시를 지우고, 중단 때문에 멈춘 세션을 다시 'active'로 돌립니다.
export async function setWithdrawn(codeList, withdrawn) {
  const codes = await fetchIn("participant_codes", "code", codeList, "select=*");
  const found = new Set(codes.map((c) => c.code));
  const targets = codes.filter((c) => (withdrawn ? !c.withdrawn_at : Boolean(c.withdrawn_at)));
  const sessionIds = targets.flatMap((c) => [c.session_id, c.task2_session_id]).filter(Boolean);
  const now = new Date().toISOString();
  for (let i = 0; i < targets.length; i += IN_CHUNK) {
    const list = targets.slice(i, i + IN_CHUNK).map((c) => encodeURIComponent(c.code)).join(",");
    await supabaseRequest(`participant_codes?code=in.(${list})`, { method: "PATCH", prefer: "return=minimal", body: { withdrawn_at: withdrawn ? now : null } });
  }
  for (let i = 0; i < sessionIds.length; i += IN_CHUNK) {
    const list = sessionIds.slice(i, i + IN_CHUNK).map(encodeURIComponent).join(",");
    const [from, to] = withdrawn ? ["active", "withdrawn"] : ["withdrawn", "active"];
    await supabaseRequest(`sessions?id=in.(${list})&status=eq.${from}`, { method: "PATCH", prefer: "return=minimal", body: { status: to } });
  }
  return {
    updated: targets.map((c) => c.code),
    unchanged: codes.filter((c) => !targets.includes(c)).map((c) => c.code),
    notFound: codeList.filter((c) => !found.has(c)),
  };
}

export async function createCodes(count, plan) {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new HttpError(400, "한 번에 1~500개까지 만들 수 있습니다.");
  const { randomInt } = await import("node:crypto");
  const created = [];
  for (let attempt = 0; attempt < 5 && created.length < count; attempt += 1) {
    const batch = new Set();
    while (batch.size < (count - created.length)) {
      const code = String(randomInt(10_000_000, 100_000_000));
      if (!isTestCode(code)) batch.add(code); // 테스트 코드 모양은 실제 참가자에게 주지 않습니다.
    }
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
