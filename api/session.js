import { withErrorLog } from "../lib/error-log.js";
import { errorResponse, HttpError, json, readJson, requireString, requireTaskCode } from "../lib/http.js";
import { supabaseRequest } from "../lib/supabase.js";

// 같은 clientSessionId로 다시 호출되면 기존 세션을 그대로 돌려줍니다.
// 이미 끝난 세션을 다시 active로 바꾸지 않습니다.
async function handle(request) {
  try {
    const body = await readJson(request);
    const clientSessionId = requireString(body.clientSessionId, "clientSessionId", { max: 120 });
    const participantId = requireString(body.participantId, "participantId", { max: 80 });
    const taskCode = requireTaskCode(body.taskCode);
    const conditionCode = requireString(body.conditionCode, "conditionCode", { max: 120 });

    const existing = await supabaseRequest(`sessions?client_session_id=eq.${encodeURIComponent(clientSessionId)}&select=id,task_code,status&limit=1`);
    if (existing?.length) {
      const session = existing[0];
      if (session.task_code !== taskCode) throw new HttpError(409, "세션의 과제 코드가 일치하지 않습니다.");
      if (session.status !== "active") throw new HttpError(409, "이미 종료된 연구 세션입니다.");
      return json({ sessionId: session.id, clientSessionId, taskCode });
    }

    const rows = await supabaseRequest("sessions?on_conflict=client_session_id", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: {
        client_session_id: clientSessionId,
        participant_id: participantId,
        task_code: taskCode,
        condition_code: conditionCode,
        status: "active",
        study_version: process.env.STUDY_VERSION ?? "unversioned",
        metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : {},
      },
    });
    if (!rows?.[0]?.id) throw new HttpError(409, "세션을 만드는 중 충돌이 발생했습니다. 다시 시도해 주세요.");
    return json({ sessionId: rows[0].id, clientSessionId, taskCode }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withErrorLog("session", handle);
