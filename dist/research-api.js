(() => {
  const localHosts = new Set(["localhost", "127.0.0.1", ""]);
  const params = new URLSearchParams(location.search);
  const simulation = params.get("simulation") === "1" || localHosts.has(location.hostname);

  // ---- 오류 보고: 서버가 기록하지 못하는 오류(네트워크 끊김, 응답 시간 초과, 화면 스크립트 오류)만 보냅니다 ----
  const errorContext = { code: null, sessionId: null, taskCode: null };
  let reportedCount = 0;
  const reportedMessages = new Set();
  function rememberContext(state, taskCode) {
    if (state?.participantId && /^\d{8}$/.test(String(state.participantId))) errorContext.code = String(state.participantId);
    if (state?.serverSessionId) errorContext.sessionId = state.serverSessionId;
    if (taskCode) errorContext.taskCode = taskCode;
  }
  function reportError(kind, info = {}) {
    if (simulation || reportedCount >= 20) return;
    const key = `${kind}|${info.endpoint ?? ""}|${info.message ?? ""}`;
    if (reportedMessages.has(key)) return;
    reportedMessages.add(key);
    reportedCount += 1;
    try {
      fetch("/api/client-error", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, ...errorContext, page: location.pathname, occurredAt: new Date().toISOString(), ...info }),
      }).catch(() => {});
    } catch {}
  }
  window.addEventListener("error", (event) => {
    reportError("script_error", { message: String(event.message || "스크립트 오류").slice(0, 500), source: event.filename, line: event.lineno, column: event.colno });
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportError("unhandled_rejection", { message: String(event.reason?.message || event.reason || "처리되지 않은 오류").slice(0, 500) });
  });

  // 보고할 때 요청 본문에서 참가자 코드·세션 ID만 꺼냅니다 (대화 등 다른 내용은 보내지 않음).
  function idsFrom(options) {
    try {
      const body = JSON.parse(options.body || "{}");
      return {
        ...(/^\d{8}$/.test(String(body.code ?? "")) ? { code: String(body.code) } : {}),
        ...(typeof body.sessionId === "string" ? { sessionId: body.sessionId } : {}),
        ...(typeof body.taskCode === "string" ? { taskCode: body.taskCode } : {}),
      };
    } catch {
      return {};
    }
  }
  async function request(path, options = {}) {
    let response;
    try {
      response = await fetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
      });
    } catch (error) {
      reportError("network_error", { endpoint: path, message: String(error?.message || "네트워크 오류").slice(0, 300), ...idsFrom(options) });
      throw new Error("네트워크 연결이 끊겼습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      // 본문에 error가 없으면 우리 서버 코드가 응답하지 못한 경우(시간 초과 등)라 서버 기록이 없습니다.
      if (!data?.error) reportError("request_failed", { endpoint: path, status: response.status, message: `서버 응답 없음 (HTTP ${response.status})`, ...idsFrom(options) });
      throw new Error(data?.error || `서버 요청 실패 (${response.status})`);
    }
    return data ?? {};
  }

  function htmlToText(html) {
    const node = document.createElement("div");
    node.innerHTML = html;
    return node.textContent?.trim() ?? "";
  }

  function historyFrom(messages) {
    return messages.slice(-16).flatMap((message) => {
      if (!new Set(["user", "assistant"]).has(message.role)) return [];
      const content = typeof message.content === "string"
        ? message.content
        : typeof message.contentHtml === "string" ? htmlToText(message.contentHtml) : "";
      return content ? [{ role: message.role, content }] : [];
    });
  }

  function localContrastingRanking(participantRanking, seed) {
    let hash = 2166136261;
    for (const char of `${seed}|${participantRanking.join("|")}`) {
      hash ^= char.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    let value = hash >>> 0;
    const random = () => {
      value += 0x6D2B79F5;
      let mixed = value;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = [...participantRanking];
      for (let index = candidate.length - 1; index > 0; index -= 1) {
        const target = Math.floor(random() * (index + 1));
        [candidate[index], candidate[target]] = [candidate[target], candidate[index]];
      }
      const differences = candidate.filter((item, index) => item !== participantRanking[index]).length;
      if (differences >= 5) return { ranking: candidate, positionDifferences: differences, generationVersion: "seeded-v1-local" };
    }
    const ranking = participantRanking.map((_, index) => participantRanking[(index + 1) % participantRanking.length]);
    return { ranking, positionDifferences: participantRanking.length, generationVersion: "seeded-v1-local" };
  }

  async function ensureSession(state, { taskCode, conditionCode }) {
    rememberContext(state, taskCode);
    if (simulation) return null;
    if (state.serverSessionId) return state.serverSessionId;
    const data = await request("/api/session", {
      method: "POST",
      body: JSON.stringify({
        clientSessionId: state.sessionId,
        participantId: state.participantId,
        taskCode,
        conditionCode,
        metadata: {
          userAgent: navigator.userAgent,
          viewport: { width: innerWidth, height: innerHeight },
          clientStartedAt: state.startedAt,
        },
      }),
    });
    state.serverSessionId = data.sessionId;
    return data.sessionId;
  }

  async function publicConfig() {
    if (simulation && localHosts.has(location.hostname)) return { consentVersion: "consent-draft-v1", postSurveyUrl: "" };
    return request("/api/public-config");
  }

  async function validateParticipantCode(code, { taskCode = "TASK_1_DESERT" } = {}) {
    if (simulation) return { valid: true, consentRequired: taskCode === "TASK_1_DESERT", resumeAvailable: false, taskCompleted: false };
    return request("/api/participant", { method: "POST", body: JSON.stringify({ action: "validate", code, taskCode }) });
  }

  async function startParticipant(state, { code, consentAccepted, consentVersion, taskCode = "TASK_1_DESERT" }) {
    if (simulation) {
      state.participantId = code || "TEST-CODE";
      return { sessionId: null, participantId: state.participantId, taskCompleted: false, resume: null, postSurveyUrl: "" };
    }
    const data = await request("/api/participant", { method: "POST", body: JSON.stringify({ action: "start", code, consentAccepted, consentVersion, taskCode }) });
    state.serverSessionId = data.sessionId;
    state.participantId = data.participantId;
    rememberContext(state, taskCode);
    return data;
  }

  async function chat(state, { taskCode, conditionCode, message, context, turnIndex, clientMessageId = crypto.randomUUID() }) {
    const sessionId = await ensureSession(state, { taskCode, conditionCode });
    rememberContext(state, taskCode);
    return request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        sessionId,
        clientMessageId,
        taskCode,
        message,
        context,
        turnIndex,
      }),
    });
  }

  async function saveProgress(state, { taskCode, conditionCode, stage, ranking, reasons, stageStartedAt }) {
    if (simulation) return { saved: false, simulation: true };
    const sessionId = await ensureSession(state, { taskCode, conditionCode });
    return request("/api/progress", {
      method: "POST",
      body: JSON.stringify({ sessionId, stage, ranking, reasons, stageStartedAt }),
    });
  }

  async function generateAiRanking(state, { taskCode, conditionCode, participantRanking }) {
    if (simulation) return localContrastingRanking(participantRanking, state.sessionId);
    const sessionId = await ensureSession(state, { taskCode, conditionCode });
    return request("/api/ranking", {
      method: "POST",
      body: JSON.stringify({ sessionId, participantRanking }),
    });
  }

  async function saveResult(state, { taskCode, conditionCode, result }) {
    if (simulation) return { saved: false, simulation: true };
    const sessionId = await ensureSession(state, { taskCode, conditionCode });
    return request("/api/result", {
      method: "POST",
      body: JSON.stringify({ sessionId, taskCode, ...result }),
    });
  }

  async function logEvent(state, { taskCode, conditionCode, eventType, payload = {} }) {
    if (simulation) return;
    const sessionId = await ensureSession(state, { taskCode, conditionCode });
    await request("/api/event", {
      method: "POST",
      body: JSON.stringify({ sessionId, eventType, payload, occurredAt: new Date().toISOString() }),
    });
  }

  // 사후 설문(구글 폼) 주소에 참가자 코드를 자동 입력합니다. 과제 1·2가 같은 규칙을 씁니다.
  const POST_SURVEY_CODE_ENTRY = "entry.1486052213";
  function postSurveyHref(baseUrl, code) {
    if (!baseUrl) return "";
    try {
      const url = new URL(baseUrl);
      url.searchParams.set(POST_SURVEY_CODE_ENTRY, /^\d{8}$/.test(String(code)) ? String(code) : "11111111");
      return url.toString();
    } catch {
      return baseUrl;
    }
  }

  // 과제 1을 마친 참가자 코드를 과제 2 화면에 미리 채워 넣기 위해 같은 탭에 잠시 보관합니다.
  const HANDOFF_KEY = "study1.participantCode";
  function rememberParticipantCode(code) {
    try { sessionStorage.setItem(HANDOFF_KEY, String(code)); } catch {}
  }
  function recalledParticipantCode() {
    try { return sessionStorage.getItem(HANDOFF_KEY) || ""; } catch { return ""; }
  }

  // 사후 설문 링크를 누른 시각을 기록합니다 (페이지를 떠나도 전송되도록 keepalive).
  function recordSurveyClick(code) {
    if (simulation || !/^\d{8}$/.test(String(code))) return;
    try {
      fetch("/api/participant", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "surveyClicked", code: String(code) }),
      }).catch(() => {});
    } catch {}
  }

  window.ResearchAPI = {
    recordSurveyClick,
    reportError,
    postSurveyHref,
    rememberParticipantCode,
    recalledParticipantCode,
    isSimulation: () => simulation,
    ensureSession,
    publicConfig,
    validateParticipantCode,
    startParticipant,
    historyFrom,
    chat,
    saveProgress,
    generateAiRanking,
    saveResult,
    logEvent,
  };
})();
