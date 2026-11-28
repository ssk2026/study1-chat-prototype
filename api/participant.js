import { createHash } from "node:crypto";
import { errorResponse, HttpError, json, readJson } from "../lib/http.js";
import { supabaseRequest } from "../lib/supabase.js";

const TASK_CODE = "TASK_1_DESERT";
const CONDITION_CODE = "B_AI_COLLABORATIVE_PREDICTION";
const TASK2_CODE = "TASK_2_CONFLICT";
const TASK2_CONDITION_CODE = "COUNTER_POSITION_AI";

function normalizeCode(value) {
  return String(value ?? "").trim().toUpperCase();
}

function assertCode(code) {
  if (!/^\d{8}$/.test(code)) throw new HttpError(400, "참가자 코드는 숫자 8자리로 입력해 주세요.");
}

async function findCode(code) {
  const rows = await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}&select=code,status,task_code,condition_code,session_id,consented_at,started_at,task2_session_id,task2_status,task2_started_at&limit=1`);
  if (!rows?.length || rows[0].status === "withdrawn") throw new HttpError(404, "유효하지 않은 참가자 코드입니다.");
  if (rows[0].task_code !== TASK_CODE || rows[0].condition_code !== CONDITION_CODE) throw new HttpError(404, "유효하지 않은 참가자 코드입니다.");
  return rows[0];
}

async function loadResume(sessionId) {
  if (!sessionId) return null;
  const [sessions, rankings, messages] = await Promise.all([
    supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&select=current_stage,stage_started_at,last_seen_at,prompt_version,model_config,status&limit=1`),
    supabaseRequest(`task1_rankings?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_draft_ranking,initial_draft_rationales,initial_ranking,initial_rationales,ai_ranking,ai_ranking_generation_version,current_ranking,consensus_ranking,item_decisions,discussion_turns,final_ranking&limit=1`),
    supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&select=role,content,turn_index,created_at&order=created_at.asc&limit=200`),
  ]);
  return { session: sessions?.[0] ?? null, ranking: rankings?.[0] ?? null, messages: messages ?? [] };
}

function modelConfig() {
  return {
    model: process.env.OPENAI_MODEL || "unconfigured",
    maxOutputTokens: Number.parseInt(process.env.OPENAI_MAX_OUTPUT_TOKENS || "600", 10) || 600,
    temperature: process.env.OPENAI_TEMPERATURE || null,
  };
}

async function loadTask2Resume(sessionId) {
  if (!sessionId) return null;
  const [sessions, opinions, messages] = await Promise.all([
    supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&select=status,started_at,last_seen_at&limit=1`),
    supabaseRequest(`task2_opinions?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_choice,ai_position,final_choice&limit=1`),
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

// 과제 2: 과제 1과 같은 참가자 코드로 별도의 과제 2 세션을 만들거나 이어서 엽니다.
async function handleTask2(body, code, issued) {
  const taskCompleted = issued.task2_status === "task_completed";
  if (body.action === "validate") {
    return json({ valid: true, consentRequired: false, task1Completed: issued.status === "task_completed", resumeAvailable: Boolean(issued.task2_session_id), taskCompleted });
  }
  if (body.action !== "start") throw new HttpError(400, "요청 형식이 올바르지 않습니다.");
  // 과제 2는 과제 1을 마친 참가자 코드에만 열립니다. 동의는 과제 1에서 받은 것을 씁니다.
  if (issued.status !== "task_completed" || !issued.consented_at) throw new HttpError(409, "과제 1을 먼저 마쳐 주세요. 과제 1을 완료한 참가자 코드로만 과제 2를 시작할 수 있습니다.");
  if (taskCompleted) return json({ sessionId: issued.task2_session_id, participantId: code, taskCompleted: true, resume: null, postSurveyUrl: process.env.POST_SURVEY_URL || "" });

  const now = new Date().toISOString();
  let sessionId = issued.task2_session_id;
  if (!sessionId) {
    const clientSessionId = `S1-T2-CODE-${createHash("sha256").update(code).digest("hex").slice(0, 24)}`;
    const created = await supabaseRequest("sessions?on_conflict=client_session_id", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: {
        client_session_id: clientSessionId,
        participant_id: code,
        study_version: process.env.STUDY_VERSION || "pilot-001",
        task_code: TASK2_CODE,
        condition_code: TASK2_CONDITION_CODE,
        status: "active",
        started_at: now,
        current_stage: "intro",
        stage_started_at: now,
        last_seen_at: now,
        prompt_version: process.env.PROMPT_VERSION || "unversioned",
        model_config: modelConfig(),
        metadata: { recruitment: "issued_code", linkedTask1SessionId: issued.session_id ?? null },
      },
    });
    sessionId = created?.[0]?.id;
    if (!sessionId) {
      const existing = await supabaseRequest(`sessions?client_session_id=eq.${encodeURIComponent(clientSessionId)}&select=id&limit=1`);
      sessionId = existing?.[0]?.id;
    }
    if (!sessionId) throw new HttpError(502, "과제 2 연구 세션을 만들지 못했습니다.");
  }

  await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}`, { method: "PATCH", prefer: "return=minimal", body: { last_seen_at: now } });
  await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { task2_session_id: sessionId, task2_status: "started", task2_started_at: issued.task2_started_at || now, task2_last_seen_at: now },
  });
  return json({ sessionId, participantId: code, taskCompleted: false, resume: await loadTask2Resume(sessionId), postSurveyUrl: process.env.POST_SURVEY_URL || "" });
}

export async function POST(request) {
  try {
    const body = await readJson(request);
    const code = normalizeCode(body.code);
    assertCode(code);
    const issued = await findCode(code);
    const requestedTask = body.taskCode ?? TASK_CODE;
    if (requestedTask === TASK2_CODE) return await handleTask2(body, code, issued);
    if (requestedTask !== TASK_CODE) throw new HttpError(400, "지원하지 않는 과제 코드입니다.");
    const taskCompleted = issued.status === "task_completed";

    if (body.action === "validate") {
      return json({ valid: true, consentRequired: !issued.consented_at, resumeAvailable: Boolean(issued.session_id), taskCompleted });
    }
    if (body.action !== "start") throw new HttpError(400, "요청 형식이 올바르지 않습니다.");
    if (!issued.consented_at && body.consentAccepted !== true) throw new HttpError(400, "연구 참여 동의가 필요합니다.");

    const now = new Date().toISOString();
    const consentVersion = String(body.consentVersion || process.env.CONSENT_VERSION || "consent-draft-v1").slice(0, 80);
    let sessionId = issued.session_id;
    if (!sessionId && !taskCompleted) {
      const clientSessionId = `S1-CODE-${createHash("sha256").update(code).digest("hex").slice(0, 24)}`;
      const sessions = await supabaseRequest("sessions?on_conflict=client_session_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: {
          client_session_id: clientSessionId,
          participant_id: code,
          study_version: process.env.STUDY_VERSION || "pilot-001",
          task_code: TASK_CODE,
          condition_code: CONDITION_CODE,
          status: "active",
          started_at: issued.started_at || now,
          current_stage: "intro",
          stage_started_at: now,
          last_seen_at: now,
          prompt_version: process.env.PROMPT_VERSION || "unversioned",
          model_config: modelConfig(),
          metadata: { recruitment: "issued_code", consentVersion },
        },
      });
      sessionId = sessions?.[0]?.id;
      if (!sessionId) throw new HttpError(502, "연구 세션을 만들지 못했습니다.");
    }

    if (!taskCompleted) {
      await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        prefer: "return=minimal",
        body: { last_seen_at: now },
      });
      await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
        method: "PATCH",
        prefer: "return=minimal",
        body: {
          status: "started",
          session_id: sessionId,
          consented_at: issued.consented_at || now,
          consent_version: issued.consented_at ? undefined : consentVersion,
          started_at: now,
          last_seen_at: now,
        },
      });
    }

    return json({
      sessionId,
      participantId: code,
      taskCompleted,
      resume: await loadResume(sessionId),
      postSurveyUrl: process.env.POST_SURVEY_URL || "",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
