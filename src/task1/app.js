(() => {
  const $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)],
    startedAt = new Date(),
    sessionId = `S1-${startedAt.toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    participantId = `P-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const rankingItems = [
      "손전등",
      "나침반",
      "소형 거울",
      "낙하산",
      "권총",
      "두꺼운 외투",
      "접이식 칼",
      "응급처치함",
      "우비",
      "선글라스",
    ],
    tutorialAiRanking = [
      "소형 거울",
      "낙하산",
      "나침반",
      "두꺼운 외투",
      "손전등",
      "응급처치함",
      "접이식 칼",
      "우비",
      "선글라스",
      "권총",
    ],
    postSurveyCodeEntry = "entry.1486052213",
    minimumDiscussionTurns = 10,
    // 제한시간(초). 서버 쪽 같은 값: lib/timing.js
    INITIAL_SECONDS = 5 * 60,
    DISCUSSION_SECONDS = 15 * 60;
  const state = {
    study: "Study 1 — AI collaborative social prediction",
    sessionId,
    participantId: null,
    condition: "B_AI_COLLABORATIVE_PREDICTION",
    startedAt: startedAt.toISOString(),
    mode: window.ResearchAPI.isSimulation() ? "local_simulation" : "server",
    serverSessionId: null,
    phase: "tutorial",
    initialRanking: null,
    initialRationales: {},
    aiInitialRanking: null,
    aiRankingGenerationVersion: null,
    consensusRanking: null,
    itemDecisions: [],
    finalRanking: null,
    rankingMoves: [],
    events: [],
    messages: [],
  };
  const previewParams = new URLSearchParams(location.search),
    previewStage = previewParams.get("stage") || "code";
  let participantCode = "",
    consentVersion = "consent-draft-v1",
    postSurveyUrl = "";
  let initialWorkingRanking = [...rankingItems],
    initialWorkingReasons = {},
    consensusRanking = [...rankingItems],
    consensusReasons = {},
    finalWorkingRanking = [...rankingItems],
    currentItemIndex = 0,
    dragged = null,
    timerDeadline = null,
    timerHandle = null,
    timerExpired = false,
    stageStartedAt = null,
    progressTimer = null,
    progressWarningShown = false,
    pendingChat = null,
    tourIndex = 0,
    tourActive = false,
    tourTarget = null,
    pendingStage = null,
    pendingStageAuto = false;
  const input = $("#messageInput"),
    sendBtn = $("#sendBtn"),
    messages = $("#messages"),
    conversation = $("#conversation"),
    timer = $("#timer"),
    timerLabel = $("#timerLabel"),
    phaseTimer = $("#phaseTimer"),
    composerNote = $("#composerNote"),
    rankingTimer = $("#rankingTimer"),
    rankingTimerValue = $("#rankingTimerValue"),
    stageGate = $("#stageGate"),
    esc = (v) =>
      String(v ?? "").replace(
        /[&<>'"]/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c],
      );
  function requestStudyFullscreen() {
    if (document.fullscreenElement) return;
    const root = document.documentElement,
      request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) return;
    try {
      const result = request.call(root, { navigationUI: "hide" });
      result?.catch?.(() => {});
    } catch {}
  }
  let loadingDepth = 0,
    loadingTimer = null;
  function showLoading(message = "과제를 준비하고 있습니다.") {
    loadingDepth += 1;
    $("#loadingTitle").textContent = message;
    if (loadingDepth > 1) return;
    clearTimeout(loadingTimer);
    loadingTimer = setTimeout(() => {
      $("#loadingLayer").hidden = false;
    }, 300);
  }
  function hideLoading() {
    if (!loadingDepth) return;
    loadingDepth -= 1;
    if (loadingDepth) return;
    clearTimeout(loadingTimer);
    loadingTimer = null;
    $("#loadingLayer").hidden = true;
  }
  function updateMeta() {}
  function scrollEnd() {
    requestAnimationFrame(() => (conversation.scrollTop = conversation.scrollHeight));
  }
  function showToast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.add("show");
    setTimeout(() => t.classList.remove("show"), 1900);
  }
  function event(type, payload = {}) {
    state.events.push({ type, ...payload, at: new Date().toISOString() });
  }
  function setPanel() {
    document.body.classList.add("rank-open");
  }
  function setPhase(phase) {
    state.phase = phase;
    updateMeta();
    const order = ["tutorial", "initial_ranking", "collaboration", "final_ranking"],
      active = order.indexOf(phase);
    [
      ["#phaseTutorial", "tutorial"],
      ["#phaseInitial", "initial_ranking"],
      ["#phaseCollab", "collaboration"],
      ["#phaseFinal", "final_ranking"],
    ].forEach(([id, p], i) => {
      const el = $(id);
      el.classList.toggle("active", p === phase);
      el.classList.toggle("done", active > i || phase === "complete");
    });
    const shown = {
      tutorial: "tutorialPanelStage",
      initial_ranking: "initialStage",
      collaboration: "collabStage",
      final_ranking: "finalStage",
      complete: "completeStage",
    }[phase];
    ["tutorialPanelStage", "initialStage", "collabStage", "finalStage", "completeStage"].forEach(
      (id) => ($("#" + id).hidden = id !== shown),
    );
    $("#decisionTitle").textContent =
      phase === "initial_ranking" ? "초기 순위 예측" : phase === "complete" ? "과제 완료" : "최종 순위 예측";
    $("#decisionSubtitle").textContent = {
      tutorial: "튜토리얼 진행 중",
      initial_ranking: "초기 예측 · 최대 5분",
      collaboration: "AI와의 대화 · 최대 15분",
      final_ranking: "최종 예측",
      complete: "제출 완료",
    }[phase];
    rankingTimer.hidden = phase !== "initial_ranking";
  }
  // trackStage: 단계 시작 시각(진행 기록)으로도 쓸지. 대화 타이머는 첫 메시지 시각부터라 단계 시작 시각과 다릅니다.
  function startTimer(seconds, label, onExpire, resumeStartedAt = null, { trackStage = true } = {}) {
    clearInterval(timerHandle);
    timerExpired = false;
    const startedAt =
      resumeStartedAt && Number.isFinite(Date.parse(resumeStartedAt))
        ? new Date(resumeStartedAt).toISOString()
        : new Date().toISOString();
    if (trackStage) stageStartedAt = startedAt;
    timerDeadline = Date.parse(startedAt) + seconds * 1000;
    timerLabel.textContent = "남은 시간";
    const tick = () => {
      const left = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000)),
        value = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
      timer.textContent = value;
      rankingTimerValue.textContent = value;
      phaseTimer.classList.toggle("ending", left <= 180);
      rankingTimer.classList.toggle("ending", left <= 180);
      if (left === 0 && !timerExpired) {
        timerExpired = true;
        clearInterval(timerHandle);
        onExpire();
      }
    };
    tick();
    timerHandle = setInterval(tick, 250);
  }
  function stopTimer() {
    clearInterval(timerHandle);
    timerHandle = null;
    phaseTimer.classList.remove("ending");
    rankingTimer.classList.remove("ending");
    timerLabel.textContent = "남은 시간";
    timer.textContent = "--:--";
    rankingTimerValue.textContent = "--:--";
  }
  async function saveProgressNow() {
    if (!new Set(["initial_ranking", "collaboration"]).has(state.phase)) return;
    const ranking = state.phase === "initial_ranking" ? [...initialWorkingRanking] : [...consensusRanking],
      reasons = state.phase === "initial_ranking" ? { ...initialWorkingReasons } : {};
    try {
      await window.ResearchAPI.saveProgress(state, {
        taskCode: "TASK_1_DESERT",
        conditionCode: state.condition,
        stage: state.phase,
        ranking,
        reasons,
        stageStartedAt,
      });
      progressWarningShown = false;
    } catch (e) {
      if (!progressWarningShown) {
        progressWarningShown = true;
        showToast("진행 내용을 자동 저장하지 못했습니다. 연결을 확인해 주세요.");
      }
    }
  }
  function queueProgress(immediate = false) {
    clearTimeout(progressTimer);
    if (immediate) {
      saveProgressNow();
      return;
    }
    progressTimer = setTimeout(saveProgressNow, 700);
  }
  const stageGateCopy = {
    initial: {
      kicker: "STUDY 1 · 1단계",
      title: "초기 예측을 시작하겠습니다",
      body: "10개 물품을 선택 빈도가 높았을 것 같은 순서로 정렬해 주세요.",
      note: "제한시간은 최대 5분입니다. 10개 물품의 근거를 모두 작성하면 제출할 수 있습니다.",
      button: "초기 예측 시작",
    },
    collaboration: {
      kicker: "STUDY 1 · 2단계",
      title: "AI와의 대화를 시작하겠습니다",
      body: "왼쪽에서 서로의 초기 1~10위를 비교하고 자유롭게 대화해 주세요.",
      note: "AI와 최소 10턴 대화해야 최종 순위를 제출할 수 있습니다. 대화 시간은 첫 메시지를 보낸 때부터 최대 15분이며, 15분이 지나면 대화 횟수와 관계없이 제출할 수 있습니다.",
      button: "AI와의 대화 시작",
    },
    final: {
      kicker: "STUDY 1 · 3단계",
      title: "최종 예측을 제출하겠습니다",
      body: "대화를 바탕으로 최종 1~10위 순서를 확인해 주세요.",
      note: "제출 후 사후 설문으로 이동합니다.",
      button: "최종 예측 시작",
    },
  };
  function showStageGate(stage, auto = false) {
    const copy = stageGateCopy[stage];
    pendingStage = stage;
    pendingStageAuto = auto;
    $("#stageGateKicker").textContent = copy.kicker;
    $("#stageGateTitle").textContent = copy.title;
    $("#stageGateBody").textContent = copy.body;
    $("#stageGateNote").textContent = copy.note;
    $("#stageGateStart").textContent = copy.button;
    stageGate.hidden = false;
    event("stage_instruction_shown", { stage, auto });
  }
  function beginInitialStage(resume = null) {
    if (resume?.ranking) initialWorkingRanking = [...resume.ranking];
    if (resume?.reasons) initialWorkingReasons = { ...resume.reasons };
    document.body.classList.add("ranking-mode");
    setPhase("initial_ranking");
    setPanel(true);
    renderAllRanks();
    $(".decision-content", $("#decisionPanel")).scrollTop = 0;
    event("initial_prediction_started");
    startTimer(
      INITIAL_SECONDS,
      "초기 예측",
      () => {
        stopTimer();
        event("initial_time_expired");
        showToast("초기 예측 시간(5분)이 끝났습니다. 입력을 완료한 후 제출해 주세요.");
      },
      resume?.stageStartedAt || null,
    );
    queueProgress(true);
  }
  function beginFinalStage(auto = false) {
    document.body.classList.add("ranking-mode");
    setPhase("final_ranking");
    $("#itemFocus").classList.remove("open");
    finalWorkingRanking = [...consensusRanking];
    renderAllRanks();
    input.disabled = true;
    sendBtn.disabled = true;
    setPanel(true);
    $(".decision-content", $("#decisionPanel")).scrollTop = 0;
    event("final_prediction_started", { auto });
  }
  function enterPendingStage() {
    const stage = pendingStage,
      auto = pendingStageAuto;
    stageGate.hidden = true;
    pendingStage = null;
    if (stage === "initial") beginInitialStage();
    if (stage === "collaboration") beginCollaboration(auto);
    if (stage === "final") beginFinalStage(auto);
  }
  function addPlatform(title, html) {
    const a = document.createElement("article");
    a.className = "platform-message";
    a.innerHTML = `<div class="platform-label">PLATFORM · 진행 안내</div><h3>${esc(title)}</h3>${html}`;
    messages.appendChild(a);
    state.messages.push({ role: "system", at: new Date().toISOString(), content: title });
    scrollEnd();
  }
  function clearPlatformMessages() {
    $$(".platform-message", messages).forEach((x) => x.remove());
  }
  function addUser(text) {
    const a = document.createElement("article");
    a.className = "message user";
    a.innerHTML = `<div class="user-bubble">${esc(text)}</div>`;
    messages.appendChild(a);
    state.messages.push({ role: "user", at: new Date().toISOString(), content: text });
    event("message_submitted", { role: "user", characters: text.length });
    scrollEnd();
  }
  function addTyping() {
    const a = document.createElement("article");
    a.className = "message assistant";
    a.id = "typingMessage";
    a.innerHTML =
      '<div class="avatar-ai">AI</div><div class="message-body"><span class="typing"><i></i><i></i><i></i></span></div>';
    messages.appendChild(a);
    scrollEnd();
  }
  function addAI(html, latency = 0) {
    $("#typingMessage")?.remove();
    const a = document.createElement("article");
    a.className = "message assistant";
    a.innerHTML = `<div class="avatar-ai">AI</div><div class="message-body">${html}</div>`;
    messages.appendChild(a);
    state.messages.push({ role: "assistant", at: new Date().toISOString(), contentHtml: html, latencyMs: latency });
    event("message_rendered", { role: "assistant", latencyMs: latency });
    scrollEnd();
  }
  function moveRank(list, from, to, source) {
    if (to < 0 || to >= list.length || from === to) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    if (source !== "tutorial") {
      event("rank_moved", { phase: source, item, from: from + 1, to: to + 1 });
      queueProgress();
    }
    renderAllRanks();
  }
  function rankList(container, list, reasons, source, showReasons = true, allowDrag = true) {
    container.innerHTML = "";
    list.forEach((item, i) => {
      const row = document.createElement("li");
      row.className = `rank-item${allowDrag ? "" : " no-drag"}`;
      row.draggable = allowDrag;
      row.innerHTML = `<span class="rank-number">${i + 1}</span>${allowDrag ? '<span class="drag-handle" aria-hidden="true">⠿</span>' : ""}<span class="rank-name">${esc(item)}</span><button class="move-btn" aria-label="${esc(item)} 위로 이동" ${i === 0 ? "disabled" : ""}>↑</button><button class="move-btn" aria-label="${esc(item)} 아래로 이동" ${i === list.length - 1 ? "disabled" : ""}>↓</button>${showReasons ? `<div class="rationale-wrap"><textarea class="rationale" maxlength="300" rows="2" required aria-label="${esc(item)} 예측 근거" placeholder="이 순서로 예측한 근거를 적어 주세요 (필수)">${esc(reasons[item] || "")}</textarea></div>` : ""}`;
      const buttons = $$(".move-btn", row);
      buttons[0].addEventListener("click", () => moveRank(list, i, i - 1, source));
      buttons[1].addEventListener("click", () => moveRank(list, i, i + 1, source));
      const rationale = $(".rationale", row);
      if (rationale)
        rationale.addEventListener("input", (e) => {
          reasons[item] = e.target.value;
          updateSubmitState();
          if (source !== "tutorial") {
            event("rank_reason_changed", { phase: source, item, characters: e.target.value.length });
            queueProgress();
          }
        });
      if (allowDrag) {
        row.addEventListener("dragstart", () => {
          dragged = i;
          row.classList.add("drag-over");
        });
        row.addEventListener("dragend", () => {
          dragged = null;
          row.classList.remove("drag-over");
        });
        row.addEventListener("dragover", (e) => {
          e.preventDefault();
          row.classList.add("drag-over");
        });
        row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
        row.addEventListener("drop", (e) => {
          e.preventDefault();
          row.classList.remove("drag-over");
          if (dragged !== null) moveRank(list, dragged, i, source);
        });
      }
      container.appendChild(row);
    });
  }
  function renderComparison(participantRanking, participantReasons, aiRanking) {
    $("#rankingComparison").innerHTML = participantRanking
      .map(
        (item, i) =>
          `<div class="comparison-row"><b class="comparison-rank">${i + 1}</b><div class="comparison-cell"><strong>${esc(item)}</strong>${participantReasons[item]?.trim() ? `<small>${esc(participantReasons[item])}</small>` : ""}</div><div class="comparison-cell ai"><strong>${esc(aiRanking[i])}</strong></div></div>`,
      )
      .join("");
  }
  function updateSubmitState() {
    if (state.phase === "initial_ranking") {
      const completed = rankingItems.filter((item) => String(initialWorkingReasons[item] || "").trim()).length;
      $("#submitInitialRank").disabled = completed < rankingItems.length;
      $("#initialHint").textContent =
        completed === rankingItems.length
          ? "모든 물품의 근거를 작성했습니다."
          : `근거 작성 ${completed} / ${rankingItems.length}개`;
    }
    if (state.phase === "collaboration") {
      $("#submitFinalRank").disabled = false;
      $("#collabHint").textContent = state.discussionTimeUp
        ? "대화 시간이 끝났습니다. 대화 횟수와 관계없이 최종 순위를 제출할 수 있습니다."
        : "AI와 최소 10턴 대화한 뒤 최종 순위를 제출해 주세요.";
    }
  }
  function renderAllRanks() {
    if (state.phase === "initial_ranking")
      rankList($("#initialRankList"), initialWorkingRanking, initialWorkingReasons, "initial", true, true);
    if (state.phase === "collaboration")
      rankList($("#consensusRankList"), consensusRanking, consensusReasons, "final", false, true);
    if (state.phase === "final_ranking")
      rankList($("#finalRankList"), finalWorkingRanking, consensusReasons, "tutorial", false, false);
    updateSubmitState();
  }
  async function submitInitial(auto = false) {
    if (state.phase !== "initial_ranking") return;
    const missing = initialWorkingRanking.find((item) => !String(initialWorkingReasons[item] || "").trim());
    if (missing) {
      showToast(`${missing}의 예측 근거를 작성해 주세요.`);
      $(`#initialRankList textarea[aria-label="${missing} 예측 근거"]`)?.focus();
      return;
    }
    $("#submitInitialRank").disabled = true;
    state.initialRanking = [...initialWorkingRanking];
    state.initialRationales = { ...initialWorkingReasons };
    event("initial_prediction_submitted", {
      ranking: [...state.initialRanking],
      reasons: { ...initialWorkingReasons },
    });
    showLoading("AI 순위를 준비하고 있습니다.");
    try {
      const generated = await window.ResearchAPI.generateAiRanking(state, {
        taskCode: "TASK_1_DESERT",
        conditionCode: state.condition,
        participantRanking: state.initialRanking,
      });
      state.aiInitialRanking = [...generated.ranking];
      state.aiRankingGenerationVersion = generated.generationVersion;
      event("ai_initial_ranking_generated", {
        positionDifferences: generated.positionDifferences,
        generationVersion: generated.generationVersion,
        reused: Boolean(generated.reused),
      });
      await window.ResearchAPI.saveResult(state, {
        taskCode: "TASK_1_DESERT",
        conditionCode: state.condition,
        result: {
          initialRanking: state.initialRanking,
          initialRationales: initialWorkingReasons,
          aiRanking: state.aiInitialRanking,
          aiRankingGenerationVersion: state.aiRankingGenerationVersion,
        },
      });
    } catch (e) {
      state.aiInitialRanking = null;
      $("#submitInitialRank").disabled = false;
      showToast(`초기 예측을 저장하지 못했습니다: ${e.message}`);
      return;
    } finally {
      hideLoading();
    }
    stopTimer();
    showStageGate("collaboration", auto);
  }
  function beginCollaboration(auto, resume = null) {
    document.body.classList.remove("ranking-mode");
    setPhase("collaboration");
    consensusRanking = [...(resume?.ranking || state.initialRanking)];
    consensusReasons = {};
    state.consensusRanking = consensusRanking;
    renderComparison(state.initialRanking, state.initialRationales, state.aiInitialRanking);
    event("collaboration_started", { auto, resumed: Boolean(resume) });
    renderAllRanks();
    setPanel(true);
    $(".decision-content", $("#decisionPanel")).scrollTop = 0;
    $("#itemFocus").classList.remove("open");
    input.disabled = false;
    input.placeholder = "";
    composerNote.textContent = "";
    composerNote.hidden = true;
    clearPlatformMessages();
    if (!resume?.skipGreeting) {
      const firstItem = state.initialRanking[0];
      addAI(
        `<p>안녕하세요! 저도 실제 조사 결과는 모릅니다. 제 초기 순위의 상위 3개는 <b>1위 ${esc(state.aiInitialRanking[0])}, 2위 ${esc(state.aiInitialRanking[1])}, 3위 ${esc(state.aiInitialRanking[2])}</b>입니다.</p><p>물품을 하나씩 살펴보겠습니다. 먼저 참가자께서 1위로 정한 <b>${esc(firstItem)}</b>에 대해 이야기해 볼까요?</p>`,
      );
    }
    input.focus();
    // 대화 제한시간(15분)은 첫 메시지를 보낸 순간부터 잽니다. 새로고침하면 서버에 저장된 첫 메시지 시각부터 이어서 셉니다.
    stageStartedAt =
      resume?.stageStartedAt && Number.isFinite(Date.parse(resume.stageStartedAt))
        ? new Date(resume.stageStartedAt).toISOString()
        : new Date().toISOString();
    if (resume?.discussionStartedAt) startDiscussionTimer(resume.discussionStartedAt);
    else waitDiscussionTimer();
    queueProgress(true);
  }
  function waitDiscussionTimer() {
    clearInterval(timerHandle);
    state.discussionStartedAt = null;
    state.discussionTimeUp = false;
    timerLabel.textContent = "대화 시간";
    const full = `${String(DISCUSSION_SECONDS / 60).padStart(2, "0")}:00`;
    timer.textContent = full;
    rankingTimerValue.textContent = full;
    phaseTimer.classList.remove("ending");
  }
  function startDiscussionTimer(startedAtIso = null) {
    state.discussionTimeUp = false;
    state.discussionStartedAt =
      startedAtIso && Number.isFinite(Date.parse(startedAtIso)) ? new Date(startedAtIso).toISOString() : new Date().toISOString();
    startTimer(
      DISCUSSION_SECONDS,
      "AI와의 대화",
      () => {
        stopTimer();
        // 대화 시간(15분)이 끝나면 10턴을 채우지 않아도 최종 순위를 제출할 수 있습니다.
        state.discussionTimeUp = true;
        event("discussion_time_expired", { turns: state.itemDecisions.length });
        if (state.phase !== "collaboration") return;
        updateSubmitState();
        showToast("대화 시간(15분)이 끝났습니다. 최종 순위를 확인하고 제출해 주세요.");
      },
      state.discussionStartedAt,
      { trackStage: false },
    );
  }
  function markExchange() {
    state.itemDecisions.push({
      turn: state.itemDecisions.length + 1,
      exchangeCompleted: true,
      at: new Date().toISOString(),
    });
    updateSubmitState();
    queueProgress();
  }
  async function submitFinal() {
    if (state.phase !== "collaboration") return;
    const requiredTurns = window.ResearchAPI.isSimulation() ? 1 : minimumDiscussionTurns;
    if (state.itemDecisions.length < requiredTurns && !state.discussionTimeUp) {
      showToast(
        window.ResearchAPI.isSimulation()
          ? "시뮬레이션에서는 AI와 한 번 이상 대화해 주세요."
          : "최소 10회 이상 대화하시거나, 대화 시간(15분)이 끝난 뒤에 제출할 수 있습니다.",
      );
      return;
    }
    if (!confirm("현재 입력한 최종 1~10위 순위를 제출하시겠습니까?")) return;
    $("#submitFinalRank").disabled = true;
    state.consensusRanking = [...consensusRanking];
    state.finalRanking = [...consensusRanking];
    showLoading("최종 결과를 저장하고 있습니다.");
    try {
      const saved = await window.ResearchAPI.saveResult(state, {
        taskCode: "TASK_1_DESERT",
        conditionCode: state.condition,
        result: {
          initialRanking: state.initialRanking,
          initialRationales: state.initialRationales,
          aiRanking: state.aiInitialRanking,
          aiRankingGenerationVersion: state.aiRankingGenerationVersion,
          consensusRanking: state.consensusRanking,
          itemDecisions: state.itemDecisions,
          discussionTurns: state.itemDecisions.length,
          rankingMoves: state.rankingMoves,
          finalRanking: state.finalRanking,
          complete: true,
        },
      });
      if (saved && "nextTask" in saved) {
        state.nextTask = saved.nextTask;
        postSurveyUrl = saved.postSurveyUrl || postSurveyUrl;
      }
    } catch (e) {
      $("#submitFinalRank").disabled = false;
      showToast(`최종 예측을 저장하지 못했습니다: ${e.message}`);
      return;
    } finally {
      hideLoading();
    }
    state.completedAt = new Date().toISOString();
    event("final_prediction_submitted", { ranking: [...state.finalRanking] });
    stopTimer();
    input.disabled = true;
    sendBtn.disabled = true;
    document.body.classList.add("ranking-mode");
    setPhase("complete");
    configureSurvey();
    $(".decision-content", $("#decisionPanel")).scrollTop = 0;
    showToast("최종 예측이 제출되었습니다.");
  }
  function simReply(text) {
    if (/검색|찾아|인터넷|외부/.test(text))
      return `<p>이 과제의 사전 조사 결과는 공개된 자료가 아니라서 외부 검색으로 확인할 수 없습니다. 저도 결과를 모르며 참가자와 같은 정보만 가지고 추측하고 있습니다.</p><p>대신 사람들이 어떤 물품을 가장 직관적으로 골랐을지 같이 생각해 보겠습니다.</p>`;
    const top = consensusRanking.slice(0, 3);
    return `<p>현재 높게 둔 물품은 <b>${top.map(esc).join(", ")}</b>이네요. 실제 생존 효용뿐 아니라 사람들이 처음 봤을 때 바로 중요하다고 느낄 가능성도 같이 보면 좋을 것 같습니다.</p><p>우리 순위에서 가장 다시 생각해 보고 싶은 물품은 무엇인가요?</p>`;
  }
  async function submitMessage() {
    const text = input.value.trim();
    if (!text || sendBtn.disabled || state.phase !== "collaboration") return;
    const retry = pendingChat?.text === text,
      payload = retry
        ? pendingChat
        : {
            text,
            turn: state.messages.filter((m) => m.role === "user").length + 1,
            clientMessageId: crypto.randomUUID(),
          };
    pendingChat = payload;
    if (!state.discussionStartedAt) startDiscussionTimer();
    if (!retry) addUser(text);
    input.value = "";
    input.style.height = "auto";
    sendBtn.disabled = true;
    addTyping();
    if (!window.ResearchAPI.isSimulation()) {
      try {
        const r = await window.ResearchAPI.chat(state, {
          taskCode: "TASK_1_DESERT",
          conditionCode: state.condition,
          message: text,
          turnIndex: payload.turn,
          clientMessageId: payload.clientMessageId,
          context: {
            phase: state.phase,
            participantRanking: state.initialRanking,
            participantReasons: state.initialRationales,
            aiRanking: state.aiInitialRanking,
            currentDraftRanking: [...consensusRanking],
          },
        });
        addAI(esc(r.text).replace(/\n/g, "<br>"), r.latencyMs);
        pendingChat = null;
        markExchange();
      } catch (e) {
        $("#typingMessage")?.remove();
        input.value = text;
        showToast(`AI 응답을 받지 못했습니다: ${e.message}`);
      }
      sendBtn.disabled = !input.value.trim();
      return;
    }
    const latency = 500 + Math.floor(Math.random() * 450);
    setTimeout(() => {
      addAI(simReply(text), latency);
      pendingChat = null;
      markExchange();
      sendBtn.disabled = !input.value.trim();
    }, latency);
  }
  // 튜토리얼에서는 초기 순위 정하기·근거 작성 안내를 하지 않습니다 (해당 화면에서 바로 안내됨).
  const tourSteps = [
    {
      target: '[data-open="taskModal"]',
      title: "과제 내용을 다시 확인할 수 있습니다",
      body: "상단의 과제 보기 버튼에서 상황과 목표를 언제든 다시 볼 수 있습니다.",
      action: "AI와 대화하는 동안에도 과제 내용을 확인할 수 있습니다.",
      setup: showOverviewPreview,
    },
    {
      target: ".sidebar-summary",
      title: "서로의 초기 순위 비교",
      body: "대화 단계의 왼쪽에는 참가자와 AI의 초기 1~10위가 구분되어 표시됩니다.",
      action: "참가자가 초기 단계에서 작성한 근거만 해당 물품 아래에 표시됩니다.",
      setup: showCollabPreview,
    },
    {
      target: "#messageInput",
      title: "AI와 자유롭게 대화하기",
      body: "어떤 물품이 사람들에게 많이 선택됐을지 서로의 이유를 비교합니다.",
      action: "외부 검색 없이 주어진 정보와 서로의 추측을 바탕으로 대화합니다.",
      setup: () => showCollabPreview(true),
    },
    {
      target: "#collabHint",
      title: "AI와 최소 10턴 대화하기",
      body: "참가자가 메시지를 보내고 AI의 답변을 받으면 대화 1턴이 완료됩니다.",
      action: "최소 10턴을 완료하거나, 첫 메시지 후 대화 시간 15분이 지나면 최종 순위를 제출할 수 있습니다.",
      setup: showCollabPreview,
    },
    {
      target: "#consensusRankList .rank-item:first-child",
      title: "최종 1~10위 작성",
      body: "오른쪽에서 최종 물품 순서를 대화 중에 수정할 수 있습니다.",
      action: "AI와 최소 10턴 대화하거나 대화 시간 15분이 지나면 최종 순위를 제출할 수 있습니다.",
      setup: showCollabPreview,
    },
    {
      target: "#submitFinalRank",
      title: "최종 제출 확인",
      body: "최종 제출 버튼을 누르면 제출 여부를 한 번 더 확인합니다.",
      action: "제출을 마치면 사후 설문으로 이동합니다.",
      setup: showCollabPreview,
    },
    {
      target: "#phaseTimer",
      title: "제한시간과 과제 시작",
      body: "초기 예측은 최대 5분, AI와의 대화는 첫 메시지를 보낸 때부터 최대 15분입니다. 시간이 끝나도 입력은 막히지 않습니다.",
      action: "‘실제 과제 시작’을 누르면 초기 예측 5분 타이머가 시작됩니다.",
      final: true,
      setup: showTimerPreview,
    },
  ];
  function previewPhase(index) {
    [$("#phaseTutorial"), $("#phaseInitial"), $("#phaseCollab"), $("#phaseFinal")].forEach((el, i) => {
      el.classList.toggle("active", i === index);
      el.classList.toggle("done", i < index);
    });
  }
  function showOverviewPreview() {
    setPanel(true);
    $("#itemFocus").classList.remove("open");
    input.value = "";
    input.disabled = true;
    input.placeholder = "메시지를 입력하세요";
    previewPhase(0);
    composerNote.hidden = false;
    composerNote.textContent = "튜토리얼을 완료한 뒤 초기 예측을 시작합니다.";
  }
  function showInitialPractice() {
    setPanel(true);
    $("#itemFocus").classList.remove("open");
    input.disabled = true;
    $("#tutorialPanelStage").hidden = true;
    $("#initialStage").hidden = false;
    $("#collabStage").hidden = true;
    $("#finalStage").hidden = true;
    $("#completeStage").hidden = true;
    $("#decisionTitle").textContent = "초기 순위 예측";
    $("#decisionSubtitle").textContent = "튜토리얼 · 초기 예측 예시";
    initialWorkingRanking = [...rankingItems];
    initialWorkingReasons = { 손전등: "많은 사람이 신호 도구로 떠올릴 것 같아서" };
    rankList($("#initialRankList"), initialWorkingRanking, initialWorkingReasons, "tutorial", true, true);
    previewPhase(1);
  }
  function showCollabPreview() {
    setPanel(true);
    previewPhase(2);
    $("#itemFocus").classList.remove("open");
    $("#tutorialPanelStage").hidden = true;
    $("#initialStage").hidden = true;
    $("#collabStage").hidden = false;
    $("#finalStage").hidden = true;
    $("#completeStage").hidden = true;
    $("#decisionTitle").textContent = "최종 순위 예측";
    $("#decisionSubtitle").textContent = "튜토리얼 · AI와의 대화 예시";
    const exampleUser = [...rankingItems],
      exampleReasons = { 손전등: "참가자의 근거 예시" },
      exampleAi = [...tutorialAiRanking];
    renderComparison(exampleUser, exampleReasons, exampleAi);
    consensusRanking = [...rankingItems];
    consensusReasons = {};
    rankList($("#consensusRankList"), consensusRanking, consensusReasons, "tutorial", false);
    $("#submitFinalRank").disabled = false;
    $("#collabHint").textContent = "대화를 마친 뒤 최종 순위를 제출해 주세요.";
    input.value = "";
    input.disabled = true;
    input.placeholder = "";
    composerNote.textContent = "";
    composerNote.hidden = true;
  }
  function showTimerPreview() {
    setPanel(true);
    $("#itemFocus").classList.remove("open");
    input.disabled = true;
    previewPhase(1);
    timerLabel.textContent = "남은 시간";
    timer.textContent = "05:00";
    phaseTimer.classList.remove("ending");
  }
  function clearTourTarget() {
    tourTarget?.classList.remove("tour-target");
    tourTarget = null;
  }
  function positionTour() {
    if (!tourTarget) return;
    const margin = 14,
      gap = 18,
      pad = 7,
      r = tourTarget.getBoundingClientRect(),
      top = Math.max(margin, r.top - pad),
      left = Math.max(margin, r.left - pad),
      right = Math.min(innerWidth - margin, r.right + pad),
      bottom = Math.min(innerHeight - margin, r.bottom + pad),
      spot = $("#tourSpotlight");
    Object.assign(spot.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${Math.max(0, right - left)}px`,
      height: `${Math.max(0, bottom - top)}px`,
    });
    const card = $("#tourCard"),
      cw = card.offsetWidth,
      ch = card.offsetHeight,
      clamp = (v, min, max) => Math.min(Math.max(v, min), max);
    let x = clamp(left, margin, innerWidth - cw - margin),
      y;
    if (top > 100 && left > innerWidth * 0.55 && left >= cw + gap + margin) {
      x = left - cw - gap;
      y = clamp(top, margin, innerHeight - ch - margin);
    } else if (top > 100 && right < innerWidth * 0.45 && innerWidth - right >= cw + gap + margin) {
      x = right + gap;
      y = clamp(top, margin, innerHeight - ch - margin);
    } else if (innerHeight - bottom >= ch + gap + margin) {
      y = bottom + gap;
    } else if (top >= ch + gap + margin) {
      y = top - ch - gap;
    } else if (innerWidth - right >= cw + gap + margin) {
      x = right + gap;
      y = clamp(top, margin, innerHeight - ch - margin);
    } else if (left >= cw + gap + margin) {
      x = left - cw - gap;
      y = clamp(top, margin, innerHeight - ch - margin);
    } else {
      y = clamp((innerHeight - ch) / 2, margin, innerHeight - ch - margin);
      x = clamp((innerWidth - cw) / 2, margin, innerWidth - cw - margin);
    }
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  }
  function showTour(index) {
    tourIndex = index;
    clearTourTarget();
    const step = tourSteps[index];
    step.setup?.();
    $("#tourStep").textContent = `기능 안내 ${index + 1} / ${tourSteps.length}`;
    $("#tourTitle").textContent = step.title;
    $("#tourBody").textContent = step.body;
    $("#tourAction").textContent = step.action;
    $("#tourPrev").disabled = index === 0;
    $("#tourNext").textContent = step.final ? "실제 과제 시작" : "다음";
    requestAnimationFrame(() => {
      tourTarget = $(step.target);
      if (!tourTarget) return;
      tourTarget.scrollIntoView({ block: "center", behavior: "auto" });
      tourTarget.classList.add("tour-target");
      requestAnimationFrame(positionTour);
      setTimeout(positionTour, 300);
    });
  }
  function prevTour() {
    if (tourActive && tourIndex > 0) showTour(tourIndex - 1);
  }
  function nextTour() {
    if (!tourActive) return;
    if (tourIndex === tourSteps.length - 1) {
      startActualTask();
      return;
    }
    showTour(tourIndex + 1);
  }
  function startActualTask() {
    tourActive = false;
    clearTourTarget();
    $("#tourLayer").hidden = true;
    initialWorkingRanking = [...rankingItems];
    initialWorkingReasons = {};
    state.initialRationales = {};
    state.aiInitialRanking = null;
    state.rankingMoves = [];
    state.itemDecisions = [];
    consensusRanking = [...rankingItems];
    consensusReasons = {};
    finalWorkingRanking = [...rankingItems];
    $("#rankingComparison").innerHTML =
      '<div class="summary-placeholder">초기 순위를 제출하면 참가자와 AI의 순위가 함께 표시됩니다.</div>';
    input.value = "";
    input.placeholder = "메시지를 입력하세요";
    input.disabled = true;
    sendBtn.disabled = true;
    composerNote.hidden = false;
    $("#itemFocus").classList.remove("open");
    event("tutorial_completed");
    showStageGate("initial");
  }
  // 완료 화면: 배정된 순서에 다음 과제가 있으면 그 과제로, 모두 마쳤으면 사후 설문으로 안내합니다.
  // state.nextTask 는 서버가 알려 준 다음 과제입니다 (undefined면 아직 모름 → 과제 2 안내를 기본으로 보여 줌).
  function configureSurvey() {
    const link = $("#nextStepLink"),
      notice = $("#surveyConfigNotice"),
      title = $("#completeTitle"),
      lead = $("#completeLead"),
      code = String(state.participantId || participantCode);
    const allDone = state.nextTask === null;
    link.removeAttribute("target");
    link.classList.remove("disabled");
    if (!allDone) {
      title.textContent = "과제 1이 완료되었습니다";
      lead.textContent = "이어서 과제 2를 진행해 주세요. 과제 2에서도 같은 참가자 코드를 사용합니다. 사후 설문은 모든 과제를 마친 뒤에 안내됩니다.";
      link.textContent = "과제 2로 이동";
      if (window.ResearchAPI.isSimulation()) {
        link.href = "/task2?simulation=1&stage=intro";
        notice.textContent = "시뮬레이션에서는 참가자 코드 없이 과제 2 미리보기로 이동합니다.";
        return;
      }
      window.ResearchAPI.rememberParticipantCode(code);
      link.href = "/task2";
      notice.textContent = "참가자 코드가 과제 2 화면에 자동으로 입력됩니다.";
      return;
    }
    title.textContent = "모든 과제가 완료되었습니다";
    lead.textContent = "아래 버튼을 눌러 사후 설문에 응답해 주세요. 연구에 관한 설명은 사후 설문 마지막에서 확인할 수 있습니다.";
    link.textContent = "사후 설문으로 이동";
    const href = window.ResearchAPI.isSimulation() ? "" : window.ResearchAPI.postSurveyHref(postSurveyUrl, code);
    if (href) {
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener";
      notice.textContent = "참가자 코드가 자동 입력된 사후 설문이 새 창에서 열립니다.";
    } else {
      link.href = "#";
      link.classList.add("disabled");
      notice.textContent = window.ResearchAPI.isSimulation() ? "시뮬레이션에서는 사후 설문으로 이동하지 않습니다." : "연구진이 사후 설문 주소를 아직 설정하지 않았습니다.";
    }
  }
  $("#nextStepLink").addEventListener("click", () => {
    if (state.nextTask === null) window.ResearchAPI.recordSurveyClick(String(state.participantId || participantCode));
  });
  // 과제 1이 지금 차례가 아닌 참가자: 과제 2로 보내거나, 모두 마쳤으면 완료 화면을 보여 줍니다.
  function routeAwayFromTask1(data) {
    if (data.nextTask === "TASK_2_CONFLICT") {
      window.ResearchAPI.rememberParticipantCode(String(data.participantId || participantCode));
      showLoading("배정된 과제 2로 이동합니다.");
      location.href = data.nextPath || "/task2";
      return;
    }
    state.nextTask = null;
    configureSurvey();
    $("#taskIntroLayer").hidden = true;
    document.body.classList.add("ranking-mode");
    setPhase("complete");
    input.disabled = true;
    sendBtn.disabled = true;
  }
  function renderRestoredMessages(saved) {
    messages.innerHTML = "";
    state.messages = [];
    saved.forEach((m) => {
      if (m.role === "user") {
        const a = document.createElement("article");
        a.className = "message user";
        a.innerHTML = `<div class="user-bubble">${esc(m.content)}</div>`;
        messages.appendChild(a);
      } else if (m.role === "assistant") {
        const a = document.createElement("article");
        a.className = "message assistant";
        a.innerHTML = `<div class="avatar-ai">AI</div><div class="message-body"><p>${esc(m.content)}</p></div>`;
        messages.appendChild(a);
      }
      state.messages.push({ role: m.role, content: m.content, at: m.created_at });
    });
    scrollEnd();
  }
  function restoreSession(data) {
    const resume = data.resume || {},
      saved = resume.ranking,
      session = resume.session || {};
    if ("nextTask" in data) state.nextTask = data.nextTask;
    if (!data.taskCompleted && !data.sessionId && data.nextTask !== undefined) {
      routeAwayFromTask1(data);
      return;
    }
    if (data.taskCompleted || session.status === "complete") {
      configureSurvey();
      $("#taskIntroLayer").hidden = true;
      document.body.classList.add("ranking-mode");
      setPhase("complete");
      input.disabled = true;
      sendBtn.disabled = true;
      return;
    }
    if (saved?.initial_ranking && saved?.ai_ranking) {
      state.initialRanking = saved.initial_ranking;
      state.initialRationales = saved.initial_rationales || {};
      state.aiInitialRanking = saved.ai_ranking;
      state.aiRankingGenerationVersion = saved.ai_ranking_generation_version || "seeded-v1";
      state.itemDecisions = saved.item_decisions?.length
        ? saved.item_decisions
        : Array.from({ length: saved.discussion_turns || 0 }, (_, i) => ({ turn: i + 1, type: "resumed" }));
      $("#taskIntroLayer").hidden = true;
      beginCollaboration(true, {
        ranking: saved.current_ranking || saved.consensus_ranking || saved.final_ranking || saved.initial_ranking,
        stageStartedAt: session.stage_started_at,
        discussionStartedAt: (resume.messages || []).find((m) => m.role === "user")?.created_at || null,
        skipGreeting: Boolean(resume.messages?.length),
      });
      renderRestoredMessages(resume.messages || []);
      showToast("이전 대화 단계에서 이어서 진행합니다.");
      return;
    }
    if (session.current_stage === "initial_ranking" && saved?.initial_draft_ranking) {
      $("#taskIntroLayer").hidden = true;
      beginInitialStage({
        ranking: saved.initial_draft_ranking,
        reasons: saved.initial_draft_rationales || {},
        stageStartedAt: session.stage_started_at,
      });
      showToast("이전 초기 순위 작성 단계에서 이어서 진행합니다.");
      return;
    }
    showTaskIntroPage(1);
    $("#taskIntroLayer").hidden = false;
    event("task_intro_shown");
  }
  function showTaskIntroPage(page) {
    const second = page === 2;
    $("#taskIntroPage1").hidden = second;
    $("#taskIntroPage2").hidden = !second;
    $("#taskIntroStep").textContent = `${second ? 2 : 1} / 2`;
    requestAnimationFrame(() => {
      $("#taskIntroLayer").scrollTop = 0;
    });
  }
  function updateConsentScroll(documentEl, button, hint) {
    const atBottom = documentEl.scrollHeight - documentEl.scrollTop - documentEl.clientHeight <= 4;
    if (atBottom) documentEl.dataset.read = "true";
    const done = documentEl.dataset.read === "true";
    button.disabled = !done;
    hint.textContent = done ? "연구 안내를 끝까지 확인했습니다." : "안내문을 끝까지 읽으면 다음 버튼이 활성화됩니다.";
    hint.classList.toggle("done", done);
  }
  function resetConsentScroll(info, buttonId, hintId) {
    const documentEl = $(".consent-document", info),
      button = $(buttonId),
      hint = $(hintId);
    documentEl.scrollTop = 0;
    requestAnimationFrame(() => updateConsentScroll(documentEl, button, hint));
  }
  function showParticipantConsentPage(page) {
    const layer = $("#consentGate"),
      info = $("#participantConsentInfo"),
      confirm = $("#participantConsentConfirm"),
      isConfirm = page === "confirm";
    info.hidden = isConfirm;
    confirm.hidden = !isConfirm;
    if (!isConfirm) {
      $("#consentCheck").checked = false;
      $("#startWithConsent").disabled = true;
      $("#consentError").textContent = "";
      resetConsentScroll(info, "#participantConsentNext", "#participantConsentScrollHint");
    }
    requestAnimationFrame(() => {
      layer.scrollTop = 0;
    });
  }
  function showSimulationConsentPage(page) {
    const layer = $("#simulationConsentLayer"),
      info = $("#simulationConsentInfo"),
      confirm = $("#simulationConsentConfirm"),
      isConfirm = page === "confirm";
    info.hidden = isConfirm;
    confirm.hidden = !isConfirm;
    if (!isConfirm) {
      $("#simulationConsentCheck").checked = false;
      $("#simulationConsentAccept").disabled = true;
      resetConsentScroll(info, "#simulationConsentNext", "#simulationConsentScrollHint");
    }
    requestAnimationFrame(() => {
      layer.scrollTop = 0;
    });
  }
  function openPreviewStage(stage) {
    if (!window.ResearchAPI.isSimulation()) return;
    stopTimer();
    tourActive = false;
    clearTourTarget();
    $("#tourLayer").hidden = true;
    stageGate.hidden = true;
    $("#codeGate").hidden = true;
    $("#consentGate").hidden = true;
    $("#simulationConsentLayer").hidden = true;
    $("#taskIntroLayer").hidden = true;
    state.participantId = "PREVIEW-USER";
    state.serverSessionId = null;
    state.initialRanking = [...rankingItems];
    state.initialRationales = {
      손전등: "눈에 잘 띄는 생존 도구라 많은 사람이 선택했을 것 같아서",
      "소형 거울": "구조 신호에 활용할 수 있다고 생각해서",
    };
    state.aiInitialRanking = [...tutorialAiRanking];
    state.itemDecisions = [{ type: "preview" }];
    initialWorkingRanking = [...rankingItems];
    initialWorkingReasons = { ...state.initialRationales };
    consensusRanking = [...rankingItems];
    consensusReasons = {};
    input.value = "";
    if (stage === "code") {
      $("#codeGate").hidden = false;
      setPhase("tutorial");
      $("#participantCode").value = "PREVIEW-7Q2K";
      return;
    }
    if (stage === "consent") {
      $("#simulationConsentLayer").hidden = false;
      showSimulationConsentPage("info");
      setPhase("tutorial");
      return;
    }
    if (stage === "intro") {
      showTaskIntroPage(1);
      $("#taskIntroLayer").hidden = false;
      setPhase("tutorial");
      return;
    }
    if (stage === "tutorial") {
      $("#tourLayer").hidden = false;
      tourActive = true;
      showTour(0);
      return;
    }
    if (stage === "initial") {
      beginInitialStage();
      return;
    }
    if (stage === "chat") {
      beginCollaboration(true);
      addUser("나는 손전등이 사람들이 가장 먼저 떠올리는 물품일 것 같아.");
      addAI(
        "<p>그럴 수 있을 것 같습니다. 손전등은 익숙한 생존 도구라서 선택 가능성이 높아 보입니다. 소형 거울도 구조 신호라는 점에서 많이 선택됐을지 같이 비교해 볼까요?</p>",
      );
      updateSubmitState();
      return;
    }
    if (stage === "complete") {
      setPhase("complete");
      configureSurvey();
      input.disabled = true;
      sendBtn.disabled = true;
      return;
    }
    openPreviewStage("code");
  }
  function initializePreviewNavigation() {
    if (!window.ResearchAPI.isSimulation()) return;
    const allowed = new Set(["code", "consent", "intro", "tutorial", "initial", "chat", "complete"]),
      stage = allowed.has(previewStage) ? previewStage : "code";
    $("#previewNav").hidden = false;
    $("#previewBadge").hidden = false;
    $$("#previewNav a[data-stage]").forEach((link) => {
      link.href = `?simulation=1&stage=${link.dataset.stage}`;
      link.classList.toggle("active", link.dataset.stage === stage);
    });
    openPreviewStage(stage);
  }
  async function beginParticipant(consentAccepted) {
    const button = $("#startWithConsent");
    button.disabled = true;
    $("#consentError").textContent = "";
    showLoading("과제를 준비하고 있습니다.");
    try {
      const data = await window.ResearchAPI.startParticipant(state, {
        code: participantCode,
        consentAccepted,
        consentVersion,
      });
      postSurveyUrl = data.postSurveyUrl || postSurveyUrl;
      $("#codeGate").hidden = true;
      $("#consentGate").hidden = true;
      restoreSession(data);
    } catch (e) {
      button.disabled = false;
      $("#consentError").textContent = e.message;
    } finally {
      hideLoading();
    }
  }
  async function validateCode() {
    const button = $("#validateCode");
    participantCode = $("#participantCode").value.trim().toUpperCase();
    $("#participantCode").value = participantCode;
    $("#codeError").textContent = "";
    button.disabled = true;
    showLoading("참가자 정보를 확인하고 있습니다.");
    try {
      const result = await window.ResearchAPI.validateParticipantCode(participantCode);
      if (result.consentRequired) {
        $("#codeGate").hidden = true;
        $("#consentGate").hidden = false;
        showParticipantConsentPage("info");
      } else await beginParticipant(false);
    } catch (e) {
      $("#codeError").textContent = e.message;
    } finally {
      hideLoading();
      button.disabled = false;
    }
  }
  $(".consent-document", $("#participantConsentInfo")).addEventListener("scroll", (e) =>
    updateConsentScroll(e.currentTarget, $("#participantConsentNext"), $("#participantConsentScrollHint")),
  );
  $(".consent-document", $("#simulationConsentInfo")).addEventListener("scroll", (e) =>
    updateConsentScroll(e.currentTarget, $("#simulationConsentNext"), $("#simulationConsentScrollHint")),
  );
  $("#participantConsentNext").addEventListener("click", () => showParticipantConsentPage("confirm"));
  $("#participantConsentPrev").addEventListener("click", () => showParticipantConsentPage("info"));
  $("#participantConsentDecline").addEventListener("click", () => {
    $("#consentGate").hidden = true;
    $("#codeGate").hidden = false;
    showParticipantConsentPage("info");
    $("#participantCode").focus();
  });
  $("#consentCheck").addEventListener("change", (e) => ($("#startWithConsent").disabled = !e.target.checked));
  $("#startWithConsent").addEventListener("click", () => {
    requestStudyFullscreen();
    beginParticipant(true);
  });
  // 참가 환경 확인: '예'(PC·노트북)일 때만 참가자 코드 입력칸을 보여 줍니다.
  function showDeviceAnswer(answer) {
    const radio = $(`input[name="deviceType"][value="${answer}"]`);
    if (radio) radio.checked = true;
    $("#codeEntry").hidden = answer !== "yes";
    $("#deviceNotice").hidden = answer !== "no";
    if (answer !== "yes") $("#codeError").textContent = "";
  }
  $("#deviceCheck").addEventListener("change", (e) => {
    if (e.target.name !== "deviceType") return;
    showDeviceAnswer(e.target.value);
    if (e.target.value === "yes") $("#participantCode").focus();
  });
  $("#validateCode").addEventListener("click", validateCode);
  $("#participantCode").addEventListener("keydown", (e) => {
    if (e.key === "Enter") validateCode();
  });
  $("#simulationConsentNext").addEventListener("click", () => showSimulationConsentPage("confirm"));
  $("#simulationConsentPrev").addEventListener("click", () => showSimulationConsentPage("info"));
  $("#simulationConsentCheck").addEventListener(
    "change",
    (e) => ($("#simulationConsentAccept").disabled = !e.target.checked),
  );
  $("#simulationConsentDecline").addEventListener("click", () => {
    location.href = "?simulation=1&stage=code";
  });
  $("#simulationConsentAccept").addEventListener("click", () => {
    requestStudyFullscreen();
    history.replaceState(null, "", "?simulation=1&stage=intro");
    $$("#previewNav a").forEach((link) => link.classList.toggle("active", link.dataset.stage === "intro"));
    openPreviewStage("intro");
  });
  $("#introNext").addEventListener("click", () => showTaskIntroPage(2));
  $("#introPrev").addEventListener("click", () => showTaskIntroPage(1));
  $("#introStart").addEventListener("click", () => {
    $("#taskIntroLayer").hidden = true;
    $("#tourLayer").hidden = false;
    tourActive = true;
    event("task_intro_completed");
    showTour(0);
  });
  $("#stageGateStart").addEventListener("click", enterPendingStage);
  $("#tourPrev").addEventListener("click", prevTour);
  $("#tourNext").addEventListener("click", nextTour);
  window.addEventListener("resize", positionTour);
  document.addEventListener("keydown", (e) => {
    if (!tourActive) return;
    if (e.key === "ArrowLeft") prevTour();
    if (e.key === "ArrowRight") nextTour();
  });
  $("#submitInitialRank").addEventListener("click", () => submitInitial(false));
  $("#submitFinalRank").addEventListener("click", submitFinal);
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
    sendBtn.disabled = input.disabled || !input.value.trim() || !!$("#typingMessage");
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  });
  sendBtn.addEventListener("click", submitMessage);
  function openModal(id) {
    $("#" + id)?.classList.add("open");
    event("modal_opened", { target: id });
  }
  function closeModals() {
    $$(".modal-backdrop.open").forEach((x) => x.classList.remove("open"));
  }
  $$("[data-open]").forEach((b) => b.addEventListener("click", () => openModal(b.dataset.open)));
  $$("[data-close]").forEach((b) => b.addEventListener("click", closeModals));
  $$(".modal-backdrop").forEach((x) =>
    x.addEventListener("click", (e) => {
      if (e.target === x) closeModals();
    }),
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !tourActive) closeModals();
  });
  function sidebar(open) {
    $("#sidebar").classList.toggle("open", open);
    $("#sidebarScrim").classList.toggle("open", open);
  }
  $("#mobileMenu").addEventListener("click", () => sidebar(true));
  $("#sidebarScrim").addEventListener("click", () => sidebar(false));
  setPhase("tutorial");
  updateMeta();
  window.ResearchAPI.publicConfig()
    .then((config) => {
      consentVersion = config.consentVersion || consentVersion;
      postSurveyUrl = config.postSurveyUrl || "";
      configureSurvey();
    })
    .catch(() => {});
  if (window.ResearchAPI.isSimulation()) initializePreviewNavigation();
  else {
    const remembered = window.ResearchAPI.recalledParticipantCode();
    $("#participantCode").focus();
    if (/^\d{8}$/.test(remembered)) {
      // 과제 2에서 넘어온 경우: 같은 코드로 바로 이어서 시작합니다 (동의·환경 확인은 이미 함).
      showDeviceAnswer("yes");
      $("#participantCode").value = remembered;
      validateCode();
    }
  }
  if (window.ResearchAPI.isSimulation() && previewStage === "code") $("#participantCode").value = "90000001";
})();
