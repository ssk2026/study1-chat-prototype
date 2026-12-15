import { withErrorLog } from "../lib/error-log.js";
import { createHash } from "node:crypto";
import { errorResponse, HttpError, json, readJson } from "../lib/http.js";
import { nextTask, planTasks, startBlocker, TASK1, TASK2, taskPath } from "../lib/plan.js";
import { supabaseRequest } from "../lib/supabase.js";

const TASK1_CONDITION_CODE = "B_AI_COLLABORATIVE_PREDICTION";
const TASK2_CONDITION_CODE = "COUNTER_POSITION_AI";
// '*'로 읽어 withdrawn_at 열(참여 중단)이 아직 없어도 동작합니다.
const CODE_COLUMNS = "*";

function normalizeCode(value) {
  return String(value ?? "").trim().toUpperCase();
}

function assertCode(code) {
  if (!/^\d{8}$/.test(code)) throw new HttpError(400, "참가자 코드는 숫자 8자리로 입력해 주세요.");
}

async function findCode(code) {
  const rows = await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}&select=${CODE_COLUMNS}&limit=1`);
  if (!rows?.length) throw new HttpError(404, "유효하지 않은 참가자 코드입니다.");
  // 관리자가 참여를 중단한 코드
  if (rows[0].withdrawn_at || rows[0].status === "withdrawn") throw new HttpError(403, "참여가 중단된 코드입니다. 궁금한 점은 연구진에게 문의해 주세요.");
  if (rows[0].task_code !== TASK1 || rows[0].condition_code !== TASK1_CONDITION_CODE) throw new HttpError(404, "유효하지 않은 참가자 코드입니다.");
  return rows[0];
}

function modelConfig() {
  return {
    model: process.env.OPENAI_MODEL || "unconfigured",
    maxOutputTokens: Number.parseInt(process.env.OPENAI_MAX_OUTPUT_TOKENS || "600", 10) || 600,
    temperature: process.env.OPENAI_TEMPERATURE || null,
  };
}

// 참가자 화면이 다음 단계를 정할 때 쓰는 공통 정보
function routing(codeRow) {
  const next = nextTask(codeRow);
  return {
    plan: planTasks(codeRow.task_plan),
    nextTask: next,
    nextPath: next ? taskPath(next) : null,
    postSurveyUrl: process.env.POST_SURVEY_URL || "",
  };
}

async function loadTask1Resume(sessionId) {
  if (!sessionId) return null;
  const [sessions, rankings, messages] = await Promise.all([
    supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&select=current_stage,stage_started_at,last_seen_at,prompt_version,model_config,status&limit=1`),
    supabaseRequest(`task1_rankings?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_draft_ranking,initial_draft_rationales,initial_ranking,initial_rationales,ai_ranking,ai_ranking_generation_version,current_ranking,consensus_ranking,item_decisions,discussion_turns,final_ranking&limit=1`),
    supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&select=role,content,turn_index,created_at&order=created_at.asc&limit=200`),
  ]);
  return { session: sessions?.[0] ?? null, ranking: rankings?.[0] ?? null, messages: messages ?? [] };
}

async function loadTask2Resume(sessionId) {
  if (!sessionId) return null;
  const [sessions, opinions, messages] = await Promise.all([
    supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&select=status,started_at,last_seen_at&limit=1`),
    supabaseRequest(`task2_opinions?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_choice,initial_reason,ai_position,final_choice,updated_at&limit=1`),
    supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&select=role,content,turn_index,client_message_id,created_at&order=created_at.asc&limit=200`),
  ]);
  // AI 응답이 저장되지 않은 참가자 메시지는 화면 복원에서 뺍니다.
  const answered = new Set((messages ?? []).filter((m) => m.role === "assistant").map((m) => String(m.client_message_id).replace(/:assistant$/, "")));
  return {
    session: sessions?.[0] ?? null,
    opinion: opinions?.[0] ?? null,
    messages: (messages ?? []).filter((m) => m.role === "assistant" || answered.has(m.client_message_id)).map(({ role, content, turn_index, created_at }) => ({ role, content, turn_index, created_at })),
  };
}

async function createSession(code, { task, clientPrefix, conditionCode, startedAt, metadata }) {
  const now = new Date().toISOString();
  const clientSessionId = `${clientPrefix}-${createHash("sha256").update(code).digest("hex").slice(0, 24)}`;
  const created = await supabaseRequest("sessions?on_conflict=client_session_id", {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=representation",
    body: {
      client_session_id: clientSessionId,
      participant_id: code,
      study_version: process.env.STUDY_VERSION || "pilot-001",
      task_code: task,
      condition_code: conditionCode,
      status: "active",
      started_at: startedAt || now,
      current_stage: "intro",
      stage_started_at: now,
      last_seen_at: now,
      prompt_version: process.env.PROMPT_VERSION || "unversioned",
      model_config: modelConfig(),
      metadata,
    },
  });
  let sessionId = created?.[0]?.id;
  if (!sessionId) {
    const existing = await supabaseRequest(`sessions?client_session_id=eq.${encodeURIComponent(clientSessionId)}&select=id&limit=1`);
    sessionId = existing?.[0]?.id;
  }
  if (!sessionId) throw new HttpError(502, "연구 세션을 만들지 못했습니다.");
  return sessionId;
}

// 공통 시작 화면(과제 1 페이지): 코드 확인 → 동의 기록 → 배정된 다음 과제로 안내
async function handleStartPage(body, code, issued) {
  if (body.action === "validate") {
    const task1Done = issued.status === "task_completed";
    return json({ valid: true, consentRequired: !issued.consented_at, resumeAvailable: Boolean(issued.session_id || issued.task2_session_id), taskCompleted: task1Done, ...routing(issued) });
  }
  if (body.action !== "start") throw new HttpError(400, "요청 형식이 올바르지 않습니다.");
  if (!issued.consented_at && body.consentAccepted !== true) throw new HttpError(400, "연구 참여 동의가 필요합니다.");

  const now = new Date().toISOString();
  const consentVersion = String(body.consentVersion || process.env.CONSENT_VERSION || "consent-draft-v1").slice(0, 80);
  const consentPatch = issued.consented_at ? {} : { consented_at: now, consent_version: consentVersion };
  const route = routing(issued);
  const task1Done = issued.status === "task_completed";

  // 과제 1이 지금 할 차례가 아니면(과제 2가 먼저이거나, 과제 1이 배정되지 않았거나, 모두 마침) 동의만 기록하고 안내합니다.
  if (!task1Done && route.nextTask !== TASK1) {
    await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { ...consentPatch, last_seen_at: now },
    });
    return json({ sessionId: null, participantId: code, taskCompleted: false, task1Assigned: route.plan.includes(TASK1), resume: null, ...route });
  }

  let sessionId = issued.session_id;
  if (!sessionId && !task1Done) {
    sessionId = await createSession(code, {
      task: TASK1,
      clientPrefix: "S1-CODE",
      conditionCode: TASK1_CONDITION_CODE,
      startedAt: issued.started_at,
      metadata: { recruitment: "issued_code", consentVersion, taskPlan: issued.task_plan ?? null },
    });
  }
  if (!task1Done) {
    await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}`, { method: "PATCH", prefer: "return=minimal", body: { last_seen_at: now } });
    await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { ...consentPatch, status: "started", session_id: sessionId, started_at: issued.started_at || now, last_seen_at: now },
    });
  }
  return json({ sessionId, participantId: code, taskCompleted: task1Done, task1Assigned: true, resume: await loadTask1Resume(sessionId), ...route });
}

// 과제 2 페이지: 공통 시작 화면에서 동의한 코드로 과제 2 세션을 만들거나 이어서 엽니다.
async function handleTask2(body, code, issued) {
  const taskCompleted = issued.task2_status === "task_completed";
  if (body.action === "validate") {
    return json({ valid: true, consentRequired: false, resumeAvailable: Boolean(issued.task2_session_id), taskCompleted, ...routing(issued) });
  }
  if (body.action !== "start") throw new HttpError(400, "요청 형식이 올바르지 않습니다.");
  if (!issued.consented_at) throw new HttpError(409, "처음 화면에서 참가자 코드 입력과 연구 참여 동의를 먼저 진행해 주세요.");
  const blocker = startBlocker(issued, TASK2);
  if (blocker === "not_assigned") throw new HttpError(409, "이 참가자 코드에는 과제 2가 배정되지 않았습니다. 처음 화면에서 다시 시작해 주세요.");
  if (blocker === "previous_not_done") throw new HttpError(409, "과제 1을 먼저 마쳐 주세요. 배정된 순서에 따라 과제 1을 마친 뒤 과제 2를 시작할 수 있습니다.");
  if (taskCompleted) return json({ sessionId: issued.task2_session_id, participantId: code, taskCompleted: true, resume: null, ...routing(issued) });

  const now = new Date().toISOString();
  const sessionId = issued.task2_session_id || await createSession(code, {
    task: TASK2,
    clientPrefix: "S1-T2-CODE",
    conditionCode: TASK2_CONDITION_CODE,
    startedAt: now,
    metadata: { recruitment: "issued_code", taskPlan: issued.task_plan ?? null, linkedTask1SessionId: issued.session_id ?? null },
  });

  await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}`, { method: "PATCH", prefer: "return=minimal", body: { last_seen_at: now } });
  await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { task2_session_id: sessionId, task2_status: "started", task2_started_at: issued.task2_started_at || now, task2_last_seen_at: now },
  });
  return json({ sessionId, participantId: code, taskCompleted: false, resume: await loadTask2Resume(sessionId), ...routing(issued) });
}

async function handle(request) {
  try {
    const body = await readJson(request);
    const code = normalizeCode(body.code);
    assertCode(code);
    const issued = await findCode(code);
    if (body.action === "surveyClicked") {
      // 사후 설문 링크를 처음 누른 시각만 남깁니다.
      await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}&survey_clicked_at=is.null`, {
        method: "PATCH",
        prefer: "return=minimal",
        body: { survey_clicked_at: new Date().toISOString() },
      });
      return json({ recorded: true });
    }
    const requestedTask = body.taskCode ?? TASK1;
    if (requestedTask === TASK2) return await handleTask2(body, code, issued);
    if (requestedTask !== TASK1) throw new HttpError(400, "지원하지 않는 과제 코드입니다.");
    return await handleStartPage(body, code, issued);
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withErrorLog("participant", handle);
