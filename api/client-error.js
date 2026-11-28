import { writeErrorLog } from "../lib/error-log.js";
import { json, readJson } from "../lib/http.js";

// 참가자 화면에서 생긴 오류(요청 실패, 네트워크 끊김, 화면 스크립트 오류)를 기록합니다.
// 로그인 없이 호출되므로 값의 종류와 길이를 제한하고, 기록 실패는 조용히 무시합니다.
const KINDS = new Set(["request_failed", "network_error", "script_error", "unhandled_rejection"]);

export async function POST(request) {
  const body = await readJson(request).catch(() => null);
  if (!body || !KINDS.has(body.kind)) return json({ logged: false }, 400);
  await writeErrorLog({
    source: "client",
    level: body.kind === "request_failed" && Number(body.status) < 500 ? "warning" : "error",
    endpoint: typeof body.endpoint === "string" ? body.endpoint.replace(/^\/api\//, "") : null,
    status: Number.isInteger(body.status) ? body.status : null,
    message: typeof body.message === "string" ? body.message : body.kind,
    detail: {
      kind: body.kind,
      ...(typeof body.source === "string" ? { source: body.source.slice(0, 200) } : {}),
      ...(Number.isInteger(body.line) ? { line: body.line, column: body.column ?? null } : {}),
      ...(typeof body.stage === "string" ? { stage: body.stage.slice(0, 60) } : {}),
      ...(typeof body.clientMessageId === "string" ? { clientMessageId: body.clientMessageId.slice(0, 120) } : {}),
      ...(typeof body.occurredAt === "string" ? { occurredAt: body.occurredAt.slice(0, 40) } : {}),
    },
    participantCode: body.code,
    sessionId: body.sessionId,
    taskCode: body.taskCode,
    page: body.page,
    userAgent: request.headers.get("user-agent"),
  });
  return json({ logged: true });
}
