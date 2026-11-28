import { createHash, timingSafeEqual } from "node:crypto";
import { writeErrorLog } from "../lib/error-log.js";
import { errorResponse, HttpError, json, readJson } from "../lib/http.js";
import { supabaseRequest } from "../lib/supabase.js";

// 구글 폼(사후 설문 + 디브리핑) 제출 알림을 받습니다.
// 구글 폼에 붙인 Apps Script(docs/google-form-webhook.gs)가 { secret, code, responseId, submittedAt }를 보냅니다.
function sameSecret(given, expected) {
  const a = createHash("sha256").update(String(given ?? "")).digest();
  const b = createHash("sha256").update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request) {
  try {
    const expected = process.env.SURVEY_WEBHOOK_SECRET;
    if (!expected || expected.length < 16) throw new HttpError(503, "SURVEY_WEBHOOK_SECRET(16자 이상)이 서버에 설정되지 않았습니다.");
    const body = await readJson(request);
    if (!sameSecret(body.secret, expected)) throw new HttpError(401, "인증 값이 올바르지 않습니다.");

    const code = String(body.code ?? "").trim();
    const submittedAt = typeof body.submittedAt === "string" && !Number.isNaN(Date.parse(body.submittedAt)) ? new Date(body.submittedAt).toISOString() : new Date().toISOString();
    const responseId = typeof body.responseId === "string" ? body.responseId.slice(0, 200) : null;

    const rows = /^\d{8}$/.test(code) ? await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}&select=code,survey_completed_at&limit=1`) : [];
    if (!rows?.length) {
      // 코드가 비었거나 잘못 입력된 응답: 관리자 페이지 오류 기록에서 확인할 수 있게 남깁니다.
      await writeErrorLog({
        source: "server",
        level: "warning",
        endpoint: "survey-webhook",
        status: 404,
        message: `사후 설문 응답의 참가자 코드를 찾을 수 없습니다: '${code.slice(0, 20)}'`,
        detail: { responseId, submittedAt },
      });
      return json({ recorded: false, reason: "unknown_code" }, 404);
    }
    if (!rows[0].survey_completed_at) {
      await supabaseRequest(`participant_codes?code=eq.${encodeURIComponent(code)}`, {
        method: "PATCH",
        prefer: "return=minimal",
        body: { survey_completed_at: submittedAt, survey_completion_source: "google_form", survey_response_id: responseId },
      });
    }
    return json({ recorded: true, code });
  } catch (error) {
    return errorResponse(error);
  }
}
