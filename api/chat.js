import { withErrorLog } from "../lib/error-log.js";
import { errorResponse, HttpError, json, readJson, requireString, requireTaskCode } from "../lib/http.js";
import { createModelResponse } from "../lib/openai.js";
import { loadHistory } from "../lib/history.js";
import { buildInstructions } from "../lib/prompts.js";
import { isCompleteRanking } from "../lib/rankings.js";
import { task1GreetingText } from "../lib/task1.js";
import { counterPosition, TASK2_CHOICES, task2OpeningText } from "../lib/task2.js";
import { findMessage, findSession, saveMessage, supabaseRequest } from "../lib/supabase.js";

async function enforceMessageLimit(sessionId) {
  const rows = await supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&role=eq.user&select=id,created_at&order=created_at.desc&limit=61`);
  if ((rows?.length ?? 0) >= 60) throw new HttpError(429, "이 세션에서 보낼 수 있는 메시지 수를 초과했습니다.");
  const minuteAgo = Date.now() - 60_000;
  const recent = (rows ?? []).filter((row) => Date.parse(row.created_at) >= minuteAgo).length;
  if (recent >= 10) throw new HttpError(429, "메시지를 너무 빠르게 보내고 있습니다. 잠시 후 다시 시도해 주세요.");
}

async function handle(request) {
  const started = Date.now();
  try {
    const body = await readJson(request);
    const sessionId = requireString(body.sessionId, "sessionId", { max: 80 });
    const clientMessageId = requireString(body.clientMessageId, "clientMessageId", { max: 120 });
    const taskCode = requireTaskCode(body.taskCode);
    const message = requireString(body.message, "message", { max: 4000 });
    const session = await findSession(sessionId);
    if (session.task_code !== taskCode) throw new HttpError(409, "세션의 과제 코드가 일치하지 않습니다.");
    if (session.status !== "active") throw new HttpError(409, "이미 종료된 연구 세션입니다.");

    const cached = await findMessage(sessionId, `${clientMessageId}:assistant`);
    if (cached) return json({
      text: cached.content,
      responseId: cached.openai_response_id,
      requestId: cached.openai_request_id,
      model: cached.model,
      latencyMs: cached.latency_ms,
      cached: true,
    });
    await enforceMessageLimit(sessionId);

    // 모델에 넘기는 맥락과 대화 기록은 DB에 저장된 값으로 만듭니다. 브라우저가 보낸 history와 초기값은 쓰지 않습니다.
    const clientContext = body.context && typeof body.context === "object" ? body.context : {};
    let context;
    let opening;
    if (taskCode === "TASK_1_DESERT") {
      const rankings = await supabaseRequest(`task1_rankings?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_ranking,initial_rationales,ai_ranking,current_ranking,discussion_turns&limit=1`);
      const saved = rankings?.[0];
      if (!isCompleteRanking(saved?.initial_ranking) || !isCompleteRanking(saved?.ai_ranking)) throw new HttpError(409, "저장된 초기 순위를 찾을 수 없습니다.");
      if (clientContext.currentDraftRanking != null && !isCompleteRanking(clientContext.currentDraftRanking)) throw new HttpError(400, "현재 최종 순위 형식이 올바르지 않습니다.");
      context = {
        participantRanking: saved.initial_ranking,
        participantReasons: saved.initial_rationales ?? {},
        aiRanking: saved.ai_ranking,
        currentDraftRanking: clientContext.currentDraftRanking ?? saved.current_ranking ?? saved.initial_ranking,
      };
      opening = task1GreetingText(saved.initial_ranking, saved.ai_ranking);
    } else {
      const opinions = await supabaseRequest(`task2_opinions?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_choice,initial_reason&limit=1`);
      const initialChoice = opinions?.[0]?.initial_choice;
      if (!TASK2_CHOICES.has(initialChoice)) throw new HttpError(409, "저장된 초기 의견을 찾을 수 없습니다. 초기 의견을 다시 제출해 주세요.");
      context = { initialChoice, initialReason: opinions[0].initial_reason ?? "", aiPosition: counterPosition(initialChoice) };
      opening = task2OpeningText(initialChoice).join("\n");
    }
    const history = await loadHistory(sessionId, { currentClientMessageId: clientMessageId, opening });
    if (taskCode === "TASK_2_CONFLICT") context.turnIndex = history.turn; // 처음 몇 턴은 반대, 이후 자유 토론
    const turnIndex = Number.isInteger(body.turnIndex) ? body.turnIndex : history.filter((x) => x.role === "user").length + 1;

    await saveMessage({
      session_id: sessionId,
      client_message_id: clientMessageId,
      task_code: taskCode,
      role: "user",
      content: message,
      turn_index: turnIndex,
      metadata: {},
    });

    const now = new Date().toISOString();
    await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { last_seen_at: now },
    });
    if (taskCode === "TASK_1_DESERT" && isCompleteRanking(context.currentDraftRanking)) {
      await supabaseRequest("task1_rankings?on_conflict=session_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: { session_id: sessionId, current_ranking: context.currentDraftRanking, discussion_turns: turnIndex, updated_at: now },
      });
    }

    let generated;
    try {
      generated = await createModelResponse({
        instructions: buildInstructions(taskCode, context),
        input: [...history, { role: "user", content: message }],
        clientRequestId: clientMessageId,
      });
    } catch (generationError) {
      await supabaseRequest("events", {
        method: "POST",
        prefer: "return=minimal",
        body: {
          session_id: sessionId,
          event_type: "ai_generation_failed",
          payload: { turnIndex, status: generationError.status ?? 500 },
          client_occurred_at: new Date().toISOString(),
        },
      }).catch(() => {});
      throw generationError;
    }
    const latencyMs = Date.now() - started;

    await saveMessage({
      session_id: sessionId,
      client_message_id: `${clientMessageId}:assistant`,
      task_code: taskCode,
      role: "assistant",
      content: generated.text,
      turn_index: turnIndex,
      model: generated.model,
      openai_response_id: generated.responseId,
      openai_request_id: generated.requestId,
      latency_ms: latencyMs,
      usage: generated.usage ?? {},
      metadata: { store: false },
    });

    return json({
      text: generated.text,
      responseId: generated.responseId,
      requestId: generated.requestId,
      model: generated.model,
      latencyMs,
      cached: false,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withErrorLog("chat", handle);
