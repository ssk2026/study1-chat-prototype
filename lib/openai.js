import { HttpError } from "./http.js";

function extractOutputText(data) {
  return (data.output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === "output_text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n")
    .trim();
}

const REASONING_EFFORTS = new Set(["none", "minimal", "low", "medium", "high"]);
const RETRY_MAX_OUTPUT_TOKENS = 4000;
const TOTAL_BUDGET_MS = 52_000; // Vercel 함수 제한(60초) 안에서 재시도까지 끝냅니다.

// 빈 응답 진단 정보 (대화 내용은 넣지 않음)
function emptyInfo(data) {
  return {
    responseStatus: data?.status ?? null,
    incompleteReason: data?.incomplete_details?.reason ?? null,
    outputTokens: data?.usage?.output_tokens ?? null,
    reasoningTokens: data?.usage?.output_tokens_details?.reasoning_tokens ?? null,
  };
}
// 추론(reasoning) 모델이면 출력 토큰 한도를 생각하는 데 다 써서 글이 비어 오는 일이 있습니다.
const usedReasoning = (data) =>
  (data?.output ?? []).some((item) => item.type === "reasoning") || (data?.usage?.output_tokens_details?.reasoning_tokens ?? 0) > 0;

export async function createModelResponse({ instructions, input, clientRequestId }) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  if (!apiKey || !model) throw new HttpError(503, "OpenAI 서버 환경변수가 설정되지 않았습니다.");

  const maxOutputTokens = Math.min(4000, Math.max(100, Number.parseInt(process.env.OPENAI_MAX_OUTPUT_TOKENS || "600", 10) || 600));
  const temperatureValue = process.env.OPENAI_TEMPERATURE;
  const temperature = temperatureValue === undefined || temperatureValue === "" ? null : Number(temperatureValue);
  const effortValue = (process.env.OPENAI_REASONING_EFFORT || "").trim().toLowerCase();
  const reasoningEffort = REASONING_EFFORTS.has(effortValue) ? effortValue : null;
  const deadline = Date.now() + TOTAL_BUDGET_MS;

  async function call({ maxTokens, effort }) {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(clientRequestId ? { "X-Client-Request-Id": clientRequestId } : {}),
      },
      body: JSON.stringify({
        model,
        instructions,
        input,
        store: false,
        max_output_tokens: maxTokens,
        ...(effort ? { reasoning: { effort } } : {}),
        ...(Number.isFinite(temperature) ? { temperature } : {}),
      }),
      signal: AbortSignal.timeout(Math.max(1000, Math.min(45_000, deadline - Date.now()))),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new HttpError(502, "OpenAI 응답 생성이 실패했습니다.", {
        status: response.status,
        requestId: response.headers.get("x-request-id"),
        message: data?.error?.message ?? null,
      });
    }
    return { response, data, text: extractOutputText(data) };
  }

  let result = await call({ maxTokens: maxOutputTokens, effort: reasoningEffort });
  const first = result;
  // 글이 비어 오면 한 번 더: 토큰 한도를 넉넉히 늘리고, 추론 모델이면 생각을 짧게 하도록 합니다.
  if (!result.text && deadline - Date.now() > 10_000) {
    result = await call({
      maxTokens: Math.max(maxOutputTokens, RETRY_MAX_OUTPUT_TOKENS),
      effort: usedReasoning(first.data) ? reasoningEffort === "none" || reasoningEffort === "minimal" ? reasoningEffort : "low" : reasoningEffort,
    });
  }
  if (!result.text) {
    throw new HttpError(502, "OpenAI가 빈 응답을 반환했습니다.", {
      first: emptyInfo(first.data),
      ...(result !== first ? { retry: emptyInfo(result.data) } : {}),
      requestId: result.response.headers.get("x-request-id"),
    });
  }
  return {
    text: result.text,
    responseId: result.data.id ?? null,
    requestId: result.response.headers.get("x-request-id"),
    model,
    usage: result.data.usage ?? null,
    ...(result !== first ? { retried: true } : {}),
  };
}
