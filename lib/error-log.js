import { internalErrors } from "./http.js";
import { supabaseRequest } from "./supabase.js";

// 오류 기록. 기록에 실패해도 원래 요청 처리에는 영향을 주지 않습니다.
// 대화 내용 등 참가자가 입력한 본문은 저장하지 않습니다.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (value, max) => (value == null ? null : String(value).slice(0, max));

function safeDetail(detail) {
  if (!detail || typeof detail !== "object") return {};
  const text = JSON.stringify(detail);
  return text.length <= 4000 ? detail : { truncated: text.slice(0, 4000) };
}

export async function writeErrorLog(entry) {
  try {
    await supabaseRequest("error_logs", {
      method: "POST",
      prefer: "return=minimal",
      body: {
        source: entry.source,
        level: entry.level === "warning" ? "warning" : "error",
        endpoint: clip(entry.endpoint, 80),
        status: Number.isInteger(entry.status) ? entry.status : null,
        message: clip(entry.message || "알 수 없는 오류", 1000),
        detail: safeDetail(entry.detail),
        participant_code: /^\d{8}$/.test(String(entry.participantCode ?? "")) ? String(entry.participantCode) : null,
        session_id: UUID.test(String(entry.sessionId ?? "")) ? entry.sessionId : null,
        task_code: clip(entry.taskCode, 40),
        page: clip(entry.page, 200),
        user_agent: clip(entry.userAgent, 300),
      },
    });
  } catch (error) {
    console.error("error_logs 기록 실패", error?.message);
  }
}

// 요청 본문에서 오류 추적에 필요한 식별 정보만 꺼냅니다 (메시지 본문 제외).
function contextFrom(body) {
  if (!body || typeof body !== "object") return {};
  const pick = {};
  for (const key of ["action", "taskCode", "stage", "turnIndex", "clientMessageId", "complete", "eventType"]) {
    if (body[key] !== undefined) pick[key] = typeof body[key] === "string" ? body[key].slice(0, 120) : body[key];
  }
  return pick;
}

// API 핸들러를 감싸, 실패 응답(400 이상)을 error_logs에 남깁니다.
export function withErrorLog(endpoint, handler) {
  return async (request) => {
    const copy = request.clone();
    const response = await handler(request);
    if (response.status < 400) return response;
    const body = await copy.json().catch(() => null);
    const data = await response.clone().json().catch(() => ({}));
    const internal = internalErrors.get(response);
    await writeErrorLog({
      source: "server",
      level: response.status >= 500 ? "error" : "warning",
      endpoint,
      status: response.status,
      message: data.error || `HTTP ${response.status}`,
      detail: { ...contextFrom(body), ...(data.details ? { details: data.details } : {}), ...(internal ? { internal } : {}) },
      participantCode: body?.code,
      sessionId: body?.sessionId,
      taskCode: body?.taskCode,
      userAgent: request.headers.get("user-agent"),
    });
    return response;
  };
}
