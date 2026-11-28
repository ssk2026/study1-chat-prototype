import { json } from "../lib/http.js";

// 참가자 화면용 공개 설정. /api/health 도 여기서 처리합니다 (vercel.json rewrite).
// Vercel Hobby 요금제는 배포당 서버 함수가 12개로 제한되어, 작은 함수 둘을 합쳤습니다.
export function GET(request) {
  if (new URL(request.url).searchParams.get("check") === "health") {
    return json({
      ok: true,
      configured: {
        openai: Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL),
        supabase: Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)),
        admin: Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 12),
        surveyWebhook: Boolean(process.env.SURVEY_WEBHOOK_SECRET && process.env.SURVEY_WEBHOOK_SECRET.length >= 16),
      },
      studyVersion: process.env.STUDY_VERSION ?? null,
      node: process.version,
    });
  }
  return json({
    consentVersion: process.env.CONSENT_VERSION || "consent-draft-v1",
    postSurveyUrl: process.env.POST_SURVEY_URL || "",
  });
}
