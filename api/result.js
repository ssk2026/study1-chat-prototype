import { withErrorLog } from "../lib/error-log.js";
import { errorResponse, HttpError, json, readJson, requireString, requireTaskCode } from "../lib/http.js";
import { findSession, supabaseRequest } from "../lib/supabase.js";
import { DESERT_ITEMS, isCompleteRanking } from "../lib/rankings.js";
import { counterPosition, TASK2_CHOICES } from "../lib/task2.js";
import { nextTask, taskPath } from "../lib/plan.js";
import { CLOCK_TOLERANCE_SECONDS, DISCUSSION_SECONDS } from "../lib/timing.js";

const MINIMUM_DISCUSSION_TURNS = 10;
const MIN_REASON_LENGTH = 15;

function limitedObject(value, maxKeys = 20) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, maxKeys).map(([key, item]) => [key.slice(0, 120), String(item ?? "").slice(0, 2000)]));
}

function optionalText(value, name, max = 8000) {
  if (value == null) return undefined;
  if (typeof value !== "string") throw new HttpError(400, `${name}은 문자열이어야 합니다.`);
  return value.trim().slice(0, max);
}

// 요청에 들어 있는 값만 저장합니다. 빠진 값을 null로 덮어써서 이전에 저장한 자료가 지워지지 않게 합니다.
function definedOnly(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

// 대화 제한시간(첫 메시지를 보낸 뒤 15분)이 지났는지 서버에 저장된 첫 참가자 메시지 시각으로 확인합니다.
async function discussionTimeUp(sessionId) {
  const first = await supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&role=eq.user&select=created_at&order=created_at.asc&limit=1`);
  const startedAt = Date.parse(first?.[0]?.created_at ?? "");
  return Number.isFinite(startedAt) && Date.now() - startedAt >= (DISCUSSION_SECONDS - CLOCK_TOLERANCE_SECONDS) * 1000;
}

// 최소 10턴을 요구합니다. 단, 대화 제한시간이 지났으면 대화 횟수와 관계없이 제출할 수 있습니다.
async function assertMinimumTurns(sessionId) {
  if (await discussionTimeUp(sessionId)) return;
  const userMessages = await supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&role=eq.user&select=id&limit=${MINIMUM_DISCUSSION_TURNS}`);
  if ((userMessages?.length ?? 0) < MINIMUM_DISCUSSION_TURNS) {
    throw new HttpError(409, `AI와 최소 ${MINIMUM_DISCUSSION_TURNS}턴 대화한 뒤 제출해 주세요.`);
  }
}

async function saveTask1(sessionId, body) {
  for (const key of ["initialRanking", "aiRanking", "consensusRanking", "finalRanking"]) {
    if (body[key] != null && !isCompleteRanking(body[key])) throw new HttpError(400, `${key} 형식이 올바르지 않습니다.`);
  }
  if (body.initialRanking != null) {
    const rationales = body.initialRationales && typeof body.initialRationales === "object" && !Array.isArray(body.initialRationales) ? body.initialRationales : {};
    const missingRationale = DESERT_ITEMS.find((item) => !String(rationales[item] ?? "").trim());
    if (missingRationale) throw new HttpError(400, `${missingRationale}의 예측 근거를 작성해 주세요.`);
  }
  if (body.complete) {
    if (body.finalRanking == null) throw new HttpError(400, "최종 순위가 필요합니다.");
    await assertMinimumTurns(sessionId);
  }
  await supabaseRequest("task1_rankings?on_conflict=session_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: definedOnly({
      session_id: sessionId,
      initial_ranking: body.initialRanking ?? undefined,
      initial_rationales: body.initialRationales != null ? limitedObject(body.initialRationales) : undefined,
      ai_ranking: body.aiRanking ?? undefined,
      ai_ranking_generation_version: body.aiRankingGenerationVersion ?? undefined,
      consensus_ranking: body.consensusRanking ?? undefined,
      current_ranking: body.finalRanking ?? body.consensusRanking ?? undefined,
      item_decisions: Array.isArray(body.itemDecisions) ? body.itemDecisions.slice(0, 30) : undefined,
      discussion_turns: Number.isInteger(body.discussionTurns) ? Math.max(0, Math.min(200, body.discussionTurns)) : undefined,
      final_ranking: body.finalRanking ?? undefined,
      ranking_moves: Array.isArray(body.rankingMoves) ? body.rankingMoves : undefined,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function saveTask2(sessionId, body) {
  if (body.initialChoice != null && !TASK2_CHOICES.has(body.initialChoice)) throw new HttpError(400, "초기 선택값이 올바르지 않습니다.");
  if (body.finalChoice != null && !TASK2_CHOICES.has(body.finalChoice)) throw new HttpError(400, "최종 선택값이 올바르지 않습니다.");
  const finalReason = optionalText(body.finalReason, "finalReason");
  const finalSolution = optionalText(body.finalSolution, "finalSolution");
  const initialReason = optionalText(body.initialReason, "initialReason");

  const savedRows = await supabaseRequest(`task2_opinions?session_id=eq.${encodeURIComponent(sessionId)}&select=initial_choice,initial_reason,ai_position,updated_at&limit=1`);
  const saved = savedRows?.[0] ?? null;
  if (saved?.initial_choice && body.initialChoice != null && body.initialChoice !== saved.initial_choice) {
    throw new HttpError(409, "이미 제출한 초기 의견과 일치하지 않습니다.");
  }
  const initialChoice = saved?.initial_choice ?? body.initialChoice ?? null;
  // 초기 의견은 선택과 함께 참가자 자신의 이유를 받습니다.
  if (!saved?.initial_choice && body.initialChoice != null && (initialReason ?? "").length < MIN_REASON_LENGTH) {
    throw new HttpError(400, `선택한 이유를 ${MIN_REASON_LENGTH}자 이상 작성해 주세요.`);
  }
  // AI 입장은 서버가 참가자 초기 선택의 반대로 정합니다. 브라우저가 보낸 값은 쓰지 않습니다.
  const aiPosition = initialChoice ? counterPosition(initialChoice) : null;

  if (body.complete) {
    if (!initialChoice) throw new HttpError(409, "초기 의견을 먼저 제출해 주세요.");
    if (!body.finalChoice) throw new HttpError(400, "최종 선택이 필요합니다.");
    if ((finalReason ?? "").length < MIN_REASON_LENGTH) throw new HttpError(400, `최종 판단의 이유를 ${MIN_REASON_LENGTH}자 이상 작성해 주세요.`);
    await assertMinimumTurns(sessionId);
  }

  await supabaseRequest("task2_opinions?on_conflict=session_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: definedOnly({
      session_id: sessionId,
      initial_choice: initialChoice ?? undefined,
      // 이미 제출한 초기 이유는 바꾸지 않습니다.
      initial_reason: saved?.initial_choice ? undefined : initialReason,
      ai_position: aiPosition ?? undefined,
      final_choice: body.finalChoice ?? undefined,
      final_reason: finalReason,
      final_solution: finalSolution,
      changed: initialChoice && body.finalChoice ? initialChoice !== body.finalChoice : undefined,
      updated_at: new Date().toISOString(),
    }),
  });
  return { aiPosition };
}

async function handle(request) {
  try {
    const body = await readJson(request);
    const sessionId = requireString(body.sessionId, "sessionId", { max: 80 });
    const taskCode = requireTaskCode(body.taskCode);
    const session = await findSession(sessionId);
    if (session.task_code !== taskCode) throw new HttpError(409, "세션의 과제 코드가 일치하지 않습니다.");
    if (session.status !== "active") throw new HttpError(409, "이미 제출이 끝난 연구 세션입니다. 결과를 다시 저장할 수 없습니다.");

    const extra = taskCode === "TASK_1_DESERT" ? await saveTask1(sessionId, body) : await saveTask2(sessionId, body);

    if (body.complete) {
      const completedAt = new Date().toISOString();
      await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&status=eq.active`, {
        method: "PATCH",
        prefer: "return=minimal",
        body: { status: "complete", current_stage: "complete", completed_at: completedAt, last_seen_at: completedAt },
      });
      if (taskCode === "TASK_1_DESERT") {
        await supabaseRequest(`participant_codes?session_id=eq.${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          prefer: "return=minimal",
          body: { status: "task_completed", completed_at: completedAt, last_seen_at: completedAt },
        });
      } else {
        await supabaseRequest(`participant_codes?task2_session_id=eq.${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          prefer: "return=minimal",
          body: { task2_status: "task_completed", task2_completed_at: completedAt, task2_last_seen_at: completedAt },
        });
      }
    }
    let next = {};
    if (body.complete) {
      // 배정된 순서에서 다음 과제(없으면 사후 설문)를 알려 줍니다.
      const column = taskCode === "TASK_1_DESERT" ? "session_id" : "task2_session_id";
      const codes = await supabaseRequest(`participant_codes?${column}=eq.${encodeURIComponent(sessionId)}&select=status,task2_status,task_plan&limit=1`);
      if (codes?.[0]) {
        const following = nextTask(codes[0]);
        next = { nextTask: following, nextPath: following ? taskPath(following) : null, postSurveyUrl: process.env.POST_SURVEY_URL || "" };
      }
    }
    return json({ saved: true, complete: Boolean(body.complete), ...(extra ?? {}), ...next });
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withErrorLog("result", handle);
