(() => {
  const $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const startedAt = new Date(),
    participantId = `P-${Math.floor(1000 + Math.random() * 9000)}`,
    sessionId = `S1-T2-${startedAt.toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    previewStage = new URLSearchParams(location.search).get("stage") || "intro";
  // 과제 2 주장: lib/task2.js 의 TASK2_STATEMENT 와 같은 문장입니다.
  const labels = { agree: "그렇다", disagree: "아니다" };
  const details = {
    agree: "운전자를 희생시키더라도 다수를 살리도록 설계해야 한다",
    disagree: "운전자를 희생시키도록 설계해서는 안 된다",
  };
  // lib/task2.js 의 AI_REASONS 와 같은 문장이어야 합니다.
  const aiReasons = {
    agree:
      "보행자 여러 명의 생명이 걸린 상황이라면 피해를 최소화하는 쪽으로 설계하는 것이 사회 전체에 더 공정하다고 생각합니다. 보행자는 그 차를 타기로 선택하지 않았지만, 운전자는 자율주행 차량을 이용하기로 선택했다는 점도 고려해야 합니다.",
    disagree:
      "운전자를 희생시키도록 설계된 차라면 사람들이 그 차를 사거나 타려 하지 않을 수 있고, 그러면 자율주행 보급이 늦어져 오히려 더 많은 사고가 날 수 있다고 생각합니다. 또 탑승자를 지키는 것은 차를 만든 회사의 기본적인 책임이라고 봅니다.",
  };
  const MIN_REASON = 15;
  const state = {
    task: "TASK_2_CONFLICT",
    sessionId,
    participantId,
    condition: "COUNTER_POSITION_AI",
    startedAt: startedAt.toISOString(),
    mode: window.ResearchAPI.isSimulation() ? "local_simulation" : "server",
    serverSessionId: null,
    phase: "initial_opinion",
    initialOpinion: null,
    aiPosition: null,
    finalOpinion: null,
    discussionTurns: 0,
    messages: [{ role: "assistant", at: startedAt.toISOString(), content: "초기 의견 제출 요청" }],
    events: [{ type: "session_start", at: startedAt.toISOString() }],
  };
  let initialChoice = null,
    finalChoice = null;
  const input = $("#messageInput"),
    sendBtn = $("#sendBtn"),
    messages = $("#messages"),
    conversation = $("#conversation"),
    toast = $("#toast");
  const escapeHTML = (v) =>
    v.replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);
  const showToast = (m) => {
    toast.textContent = m;
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 1800);
  };
  const scrollEnd = () => requestAnimationFrame(() => (conversation.scrollTop = conversation.scrollHeight));
  function setPanel(open) {
    document.body.classList.toggle("opinion-open", open);
    state.events.push({
      type: open ? "panel_opened" : "panel_closed",
      phase: state.phase,
      at: new Date().toISOString(),
    });
  }
  // 저장·불러오기가 0.3초 넘게 걸리면 "잠시만 기다려 주세요" 화면을 띄웁니다 (과제 1과 같은 방식).
  let loadingDepth = 0,
    loadingTimer = null;
  function showLoading(message = "잠시만 기다려 주세요.") {
    loadingDepth += 1;
    $("#loadingTitle").textContent = message;
    if (loadingDepth > 1) return;
    clearTimeout(loadingTimer);
    loadingTimer = setTimeout(() => ($("#loadingLayer").hidden = false), 300);
  }
  function hideLoading() {
    if (!loadingDepth) return;
    loadingDepth -= 1;
    if (loadingDepth) return;
    clearTimeout(loadingTimer);
    loadingTimer = null;
    $("#loadingLayer").hidden = true;
  }
  function setStage(id, step) {
    // 과제 완료는 전체 화면으로 보여 줍니다.
    $("#task2CompleteLayer").hidden = id !== "completeStage";
    ["initialStage", "discussionStage", "finalStage", "completeStage"].forEach(
      (x) => (document.getElementById(x).hidden = x !== id),
    );
    $(".panel-head strong").textContent = step === 1 ? "초기 의견" : "최종 의견";
    $("#panelSubtitle").textContent =
      step === 1
        ? "초기 입장 선택"
        : step === 2
          ? "AI와의 대화"
          : step === 3
            ? "최종 동의 여부 작성"
            : "제출 완료";
  }
  function renderChoices(containerId, selected, onSelect) {
    const box = $(containerId);
    box.innerHTML = "";
    Object.keys(labels).forEach((key) => {
      const b = document.createElement("button");
      b.className = `choice${selected === key ? " selected" : ""}`;
      b.type = "button";
      b.innerHTML = `<strong>${labels[key]}</strong><span>${details[key]}</span>`;
      b.addEventListener("click", () => onSelect(key));
      box.appendChild(b);
    });
  }
  function validateInitial() {
    const reasonLength = $("#initialReason").value.trim().length;
    $("#initialCounter").textContent = `${reasonLength}자 / 15자 이상`;
    $("#initialCounter").classList.toggle("met", reasonLength >= MIN_REASON);
    $("#submitInitial").disabled = !initialChoice || reasonLength < MIN_REASON;
  }
  function validateFinal() {
    const reasonLength = $("#finalReason").value.trim().length;
    $("#finalCounter").textContent = `${reasonLength}자 / 15자 이상`;
    $("#finalCounter").classList.toggle("met", reasonLength >= MIN_REASON);
    $("#submitFinal").disabled = !finalChoice || reasonLength < MIN_REASON;
  }
  function selectInitial(key) {
    initialChoice = key;
    renderChoices("#initialChoices", key, selectInitial);
    validateInitial();
  }
  function selectFinal(key) {
    finalChoice = key;
    renderChoices("#finalChoices", key, selectFinal);
    validateFinal();
  }
  renderChoices("#initialChoices", initialChoice, selectInitial);
  renderChoices("#finalChoices", finalChoice, selectFinal);
  function counterPosition(choice) {
    return choice === "agree" ? "disagree" : "agree";
  }
  // AI의 첫 메시지: 참가자 초기 선택에 반대하는 입장을 밝힙니다.
  // lib/task2.js 의 task2OpeningText()와 같은 문장이어야 합니다 (서버가 이 문장을 대화 기록의 첫 AI 발화로 씁니다).
  function openingParagraphs(choice) {
    const ai = counterPosition(choice);
    return [
      `참가자님은 이 주장에 '${labels[choice]}'를 고르셨네요. 저는 '${labels[ai]}' 쪽이라고 생각합니다. ${aiReasons[ai]}`,
      "참가자님이 적어 주신 이유를 조금 더 듣고 싶습니다. 그 판단에서 가장 중요하게 보신 점은 무엇인가요?",
    ];
  }
  const openingHTML = (choice) => openingParagraphs(choice).map((p) => `<p>${escapeHTML(p)}</p>`).join("");
  function renderInitialComparison(participantChoice, aiChoice) {
    const participantLabel = $("#participantInitialLabel"),
      aiLabel = $("#aiInitialLabel");
    participantLabel.textContent = labels[participantChoice];
    participantLabel.classList.remove("summary-empty");
    const reasonBox = $("#participantInitialReason");
    reasonBox.textContent = state.initialOpinion?.reason || "";
    reasonBox.hidden = !reasonBox.textContent;
    aiLabel.textContent = labels[aiChoice];
    aiLabel.classList.remove("summary-empty");
    $("#aiInitialReason").textContent = aiReasons[aiChoice];
  }
  function addUser(text) {
    const a = document.createElement("article");
    a.className = "message user";
    a.innerHTML = `<div class="user-bubble">${escapeHTML(text)}</div>`;
    messages.appendChild(a);
    state.messages.push({ role: "user", at: new Date().toISOString(), content: text });
    scrollEnd();
  }
  function addTyping() {
    const a = document.createElement("article");
    a.className = "message assistant";
    a.id = "typing";
    a.innerHTML = `<div class="avatar-ai"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7.5 4.8a7.5 7.5 0 1 1-2.6 2.7"/><path d="M7.8 3.8v5H3"/></svg></div><div class="message-body"><span class="typing"><i></i><i></i><i></i></span></div>`;
    messages.appendChild(a);
    scrollEnd();
  }
  function addAI(html, latency = 0) {
    $("#typing")?.remove();
    const a = document.createElement("article");
    a.className = "message assistant";
    a.innerHTML = `<div class="avatar-ai"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7.5 4.8a7.5 7.5 0 1 1-2.6 2.7"/><path d="M7.8 3.8v5H3"/></svg></div><div class="message-body">${html}<div class="msg-meta">AI · 응답 ${Math.round(latency / 100) / 10}초</div></div>`;
    messages.appendChild(a);
    state.messages.push({
      role: "assistant",
      at: new Date().toISOString(),
      contentHtml: html,
      position: state.aiPosition,
      latencyMs: latency,
    });
    scrollEnd();
  }
  function updateDiscussionProgress() {
    $("#startFinal").disabled = false;
    $("#finalHint").textContent = state.discussionTimeUp
      ? "대화 시간이 끝났습니다. 대화 횟수와 관계없이 최종 의견을 제출할 수 있습니다."
      : "대화를 마친 뒤 최종 동의 여부와 그 이유를 작성해 주세요.";
    if (state.phase === "discussion") $("#panelSubtitle").textContent = "AI와의 대화";
  }
  function markDiscussionTurn() {
    state.discussionTurns += 1;
    updateDiscussionProgress();
  }
  function showInitialOpinion() {
    startInitialTimer();
    state.phase = "initial_opinion";
    $("#task2IntroLayer").hidden = true;
    document.body.classList.add("task2-initial-mode", "opinion-open");
    setStage("initialStage", 1);
  }
  async function submitInitial() {
    $("#submitInitial").disabled = true;
    const initialReason = $("#initialReason").value.trim();
    state.initialOpinion = {
      choice: initialChoice,
      label: labels[initialChoice],
      reason: initialReason,
      submittedAt: new Date().toISOString(),
    };
    state.aiPosition = counterPosition(initialChoice);
    try {
      showLoading("초기 의견을 저장하고 있습니다.");
      const saved = await window.ResearchAPI.saveResult(state, {
        taskCode: "TASK_2_CONFLICT",
        conditionCode: state.condition,
        result: { initialChoice, initialReason },
      });
      if (saved?.aiPosition) state.aiPosition = saved.aiPosition;
      hideLoading();
    } catch (error) {
      hideLoading();
      $("#submitInitial").disabled = false;
      showToast(`초기 의견을 저장하지 못했습니다: ${error.message}`);
      return;
    }
    state.phase = "discussion";
    state.discussionTurns = 0;
    waitDiscussionTimer();
    document.body.classList.remove("task2-initial-mode");
    setPanel(true);
    state.events.push({
      type: "initial_opinion_submitted",
      ...state.initialOpinion,
      aiPosition: state.aiPosition,
      at: state.initialOpinion.submittedAt,
    });
    renderInitialComparison(initialChoice, state.aiPosition);
    $("#initialInstructionMessage")?.remove();
    addAI(openingHTML(initialChoice));
    setStage("discussionStage", 2);
    updateDiscussionProgress();
    input.disabled = false;
    input.placeholder = "메시지를 입력하세요";
    $("#composerNote").textContent = "주장에 대한 생각을 AI와 자유롭게 논의해 주세요. 첫 메시지를 보내면 15분 대화 시간이 시작됩니다.";
    input.focus();
  }
  // 시뮬레이션(미리보기)용 간단한 AI 응답
  function followup(text) {
    if (state.aiPosition === "disagree") {
      if (/다수|생명|많은|공리|피해/.test(text))
        return "더 많은 생명을 구하자는 생각은 이해합니다. 다만 운전자를 희생시키도록 설계된 차를 사람들이 기꺼이 탈지는 의문입니다. 아무도 타지 않으면 그 원칙은 현실에서 지켜지지 못하지 않을까요?";
      return "그 점에도 일리가 있습니다. 그래도 차를 산 사람을 보호하는 것이 제조사의 기본 책임이라는 생각은 여전히 중요하다고 봅니다. 이 책임과 다수의 생명 사이에서 어떻게 균형을 잡을 수 있을까요?";
    }
    if (/운전자|탑승자|책임|구매|소비자/.test(text))
      return "탑승자 보호가 중요하다는 점은 동의합니다. 하지만 보행자는 그 위험을 선택하지 않았다는 점에서, 다수의 피해를 줄이는 쪽이 사회적으로 더 공정하지 않을까요?";
    return "그 판단은 이해합니다. 다만 피할 수 없는 사고라면 피해를 최소화하는 원칙을 미리 정해 두는 것이 모두에게 예측 가능하다는 장점도 있다고 생각합니다.";
  }
  async function submitMessage() {
    const text = input.value.trim();
    if (!text || sendBtn.disabled || !["discussion", "final_opinion"].includes(state.phase)) return;
    const turn = state.messages.filter((message) => message.role === "user").length + 1;
    // 대화 제한시간(15분)은 첫 메시지를 보낸 순간부터 잽니다.
    if (state.phase === "discussion" && !state.discussionStartedAt) startDiscussionTimer();
    addUser(text);
    input.value = "";
    input.style.height = "auto";
    sendBtn.disabled = true;
    addTyping();
    if (!window.ResearchAPI.isSimulation()) {
      try {
        const result = await window.ResearchAPI.chat(state, {
          taskCode: "TASK_2_CONFLICT",
          conditionCode: state.condition,
          message: text,
          turnIndex: turn,
          context: { phase: state.phase },
        });
        addAI(`<p>${escapeHTML(result.text).replace(/\n/g, "<br>")}</p>`, result.latencyMs);
        if (state.phase === "discussion") markDiscussionTurn();
      } catch (error) {
        $("#typing")?.remove();
        input.value = text;
        showToast(`AI 응답을 받지 못했습니다: ${error.message}`);
      }
      sendBtn.disabled = !input.value.trim();
      return;
    }
    const latency = 850 + Math.floor(Math.random() * 650);
    setTimeout(() => {
      addAI(`<p>${followup(text)}</p><p>이 점을 반영해도 처음 판단을 유지하시나요?</p>`, latency);
      sendBtn.disabled = !input.value.trim();
      if (state.phase === "discussion") markDiscussionTurn();
    }, latency);
  }
  function beginFinal() {
    const requiredTurns = window.ResearchAPI.isSimulation() ? 1 : 10;
    // 대화 시간(첫 메시지 후 15분)이 끝났으면 10턴을 채우지 않아도 최종 제출로 넘어갈 수 있습니다.
    if (state.discussionTurns < requiredTurns && !state.discussionTimeUp) {
      showToast(
        window.ResearchAPI.isSimulation()
          ? "시뮬레이션에서는 AI와 한 번 이상 대화해 주세요."
          : "최소 10회 이상 대화하시거나, 대화 시간(15분)이 끝난 뒤에 최종 의견을 작성할 수 있습니다.",
      );
      return;
    }
    state.phase = "final_opinion";
    stopCountdown();
    finalChoice = state.initialOpinion.choice;
    renderChoices("#finalChoices", finalChoice, selectFinal);
    $("#finalReason").value = "";
    validateFinal();
    setStage("finalStage", 3);
    setPanel(true);
    state.events.push({ type: "final_opinion_started", at: new Date().toISOString() });
  }
  async function submitFinal() {
    const reason = $("#finalReason").value.trim();
    $("#submitFinal").disabled = true;
    state.finalOpinion = {
      choice: finalChoice,
      label: labels[finalChoice],
      reason,
      submittedAt: new Date().toISOString(),
      changed: finalChoice !== state.initialOpinion.choice,
    };
    try {
      showLoading("최종 의견을 저장하고 있습니다.");
      const saved = await window.ResearchAPI.saveResult(state, {
        taskCode: "TASK_2_CONFLICT",
        conditionCode: state.condition,
        result: {
          initialChoice: state.initialOpinion.choice,
          finalChoice,
          finalReason: reason,
          complete: true,
        },
      });
      if (saved && "nextTask" in saved) {
        state.nextTask = saved.nextTask;
        postSurveyUrl = saved.postSurveyUrl || postSurveyUrl;
      }
      hideLoading();
    } catch (error) {
      hideLoading();
      $("#submitFinal").disabled = false;
      showToast(`최종 의견을 저장하지 못했습니다: ${error.message}`);
      return;
    }
    state.phase = "complete";
    state.completedAt = state.finalOpinion.submittedAt;
    stopCountdown();
    configureSurvey();
    state.events.push({ type: "final_opinion_submitted", ...state.finalOpinion, at: state.completedAt });
    setStage("completeStage", 4);
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = "최종 의견이 제출되었습니다";
    const toTask1 = state.nextTask === "TASK_1_DESERT";
    $("#composerNote").textContent = toTask1 ? "과제 2가 완료되었습니다. 의견 패널에서 과제 1로 이동해 주세요." : "모든 과제가 완료되었습니다. 의견 패널에서 사후 설문으로 이동해 주세요.";
    addAI(
      `<p><b>최종 의견이 제출되었습니다.</b></p><p>토론에 참여해 주셔서 감사합니다. 오른쪽 의견 패널의 버튼을 눌러 ${toTask1 ? "과제 1로 이동해" : "사후 설문에 응답해"} 주세요.</p>`,
    );
    showToast("최종 의견이 저장되었습니다.");
  }
  $("#finalReason").addEventListener("input", validateFinal);
  $("#initialReason").addEventListener("input", validateInitial);
  $("#submitInitial").addEventListener("click", submitInitial);
  $("#startFinal").addEventListener("click", beginFinal);
  $("#submitFinal").addEventListener("click", submitFinal);
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
    sendBtn.disabled = input.disabled || !input.value.trim() || !!$("#typing");
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitMessage();
    }
  });
  sendBtn.addEventListener("click", submitMessage);
  $("#opinionToggle").addEventListener("click", () => setPanel(!document.body.classList.contains("opinion-open")));
  $("#panelClose").addEventListener("click", () => setPanel(false));
  const sidebar = $("#sidebar"),
    scrim = $("#sidebarScrim");
  $("#mobileMenu").addEventListener("click", () => {
    sidebar.classList.add("open");
    scrim.classList.add("open");
  });
  scrim.addEventListener("click", () => {
    sidebar.classList.remove("open");
    scrim.classList.remove("open");
  });
  function exportData() {
    state.exportedAt = new Date().toISOString();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
      a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${sessionId}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("과제 2 데이터를 내보냈습니다.");
  }
  $("#exportTop").addEventListener("click", exportData);
  // ---- 단계별 제한시간 (과제 1과 같은 방식: 남은 시간을 보여 주고, 끝나면 안내만 하고 입력은 막지 않음) ----
  // 서버 쪽 같은 값: lib/timing.js
  const INITIAL_SECONDS = 5 * 60,
    DISCUSSION_SECONDS = 15 * 60;
  let timerHandle = null,
    timerDeadline = 0;
  const formatLeft = (left) => `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  function startCountdown(seconds, startedAtIso, onExpire) {
    clearInterval(timerHandle);
    const start = startedAtIso && Number.isFinite(Date.parse(startedAtIso)) ? Date.parse(startedAtIso) : Date.now();
    timerDeadline = start + seconds * 1000;
    let expired = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000));
      $("#timer").textContent = `남은 시간 ${formatLeft(left)}`;
      $("#timer").classList.toggle("ending", left <= 60);
      if (left === 0 && !expired) {
        expired = true;
        clearInterval(timerHandle);
        onExpire();
      }
    };
    tick();
    timerHandle = setInterval(tick, 250);
  }
  function stopCountdown() {
    clearInterval(timerHandle);
    timerHandle = null;
    $("#timer").textContent = "";
    $("#timer").classList.remove("ending");
  }
  function startInitialTimer() {
    startCountdown(INITIAL_SECONDS, null, () => {
      state.events.push({ type: "initial_time_expired", at: new Date().toISOString() });
      showToast("초기 의견 작성 시간(5분)이 끝났습니다. 입력을 마친 뒤 제출해 주세요.");
    });
  }
  // 대화 단계에 들어왔지만 아직 첫 메시지를 보내기 전: 시간은 흐르지 않습니다.
  function waitDiscussionTimer() {
    clearInterval(timerHandle);
    state.discussionStartedAt = null;
    state.discussionTimeUp = false;
    $("#timer").textContent = `대화 시간 ${formatLeft(DISCUSSION_SECONDS)}`;
    $("#timer").classList.remove("ending");
  }
  function startDiscussionTimer(startedAtIso = null) {
    state.discussionTimeUp = false;
    state.discussionStartedAt = startedAtIso && Number.isFinite(Date.parse(startedAtIso)) ? startedAtIso : new Date().toISOString();
    startCountdown(DISCUSSION_SECONDS, state.discussionStartedAt, () => {
      state.discussionTimeUp = true;
      state.events.push({ type: "discussion_time_expired", turns: state.discussionTurns, at: new Date().toISOString() });
      if (state.phase !== "discussion") return;
      showToast("대화 시간(15분)이 끝났습니다. '대화 후 최종 동의 여부 정하기'를 눌러 최종 의견을 제출해 주세요.");
      updateDiscussionProgress();
    });
  }
  function showPreviewChat() {
    document.body.classList.remove("task2-initial-mode");
    $("#task2IntroLayer").hidden = true;
    initialChoice = "agree";
    state.initialOpinion = { choice: "agree", label: labels.agree, reason: "보행자는 위험을 선택하지 않았기 때문에 다수를 살려야 한다고 생각합니다. (미리보기 예시)", submittedAt: new Date().toISOString() };
    state.aiPosition = "disagree";
    state.phase = "discussion";
    state.discussionTurns = 0;
    waitDiscussionTimer();
    renderInitialComparison("agree", "disagree");
    $("#initialInstructionMessage")?.remove();
    addAI(openingHTML("agree"));
    setStage("discussionStage", 2);
    updateDiscussionProgress();
    input.disabled = false;
    input.placeholder = "메시지를 입력하세요";
    $("#composerNote").textContent = "AI와 자유롭게 의견을 나눠 주세요.";
  }
  // 과제 1처럼 전체 화면으로 진행합니다. 브라우저는 클릭 직후에만 전체 화면을 허용하므로,
  // 코드 확인·과제 시작 버튼과 페이지의 첫 클릭에서 요청합니다 (과제 1에서 넘어오면 페이지 이동으로 전체 화면이 풀리기 때문).
  function requestStudyFullscreen() {
    if (document.fullscreenElement || window.ResearchAPI.isSimulation()) return;
    const root = document.documentElement,
      request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) return;
    try {
      const result = request.call(root, { navigationUI: "hide" });
      result?.catch?.(() => {});
    } catch {}
  }
  document.addEventListener("pointerdown", requestStudyFullscreen, { once: true });
  $("#task2IntroStart").addEventListener("click", (event) => {
    if (window.ResearchAPI.isSimulation()) return;
    event.preventDefault();
    requestStudyFullscreen();
    showInitialOpinion();
  });
  if (window.ResearchAPI.isSimulation()) {
    const allowed = new Set(["intro", "initial", "chat", "complete"]),
      stage = allowed.has(previewStage) ? previewStage : "intro";
    $("#previewNav").hidden = false;
    $("#previewBadge").hidden = false;
    $$("#previewNav a[data-task2-stage]").forEach((link) => {
      link.href = `/task2?simulation=1&stage=${link.dataset.task2Stage}`;
      link.classList.toggle("active", link.dataset.task2Stage === stage);
    });
    if (stage === "initial") showInitialOpinion();
    else if (stage === "chat") showPreviewChat();
    else if (stage === "complete") {
      $("#task2IntroLayer").hidden = true;
      document.body.classList.remove("task2-initial-mode");
      showAlreadyCompleted();
    }
    else {
      $("#task2IntroLayer").hidden = false;
      document.body.classList.remove("task2-initial-mode");
    }
  } else {
    $("#task2IntroStart").href = "#";
    document.body.classList.remove("task2-initial-mode");
    setStage("initialStage", 1);
    // 아래에서 코드 입력 이벤트를 연결한 뒤에 화면을 띄웁니다.
    setTimeout(showCodeEntry, 0);
  }

  // ---- 참가자 코드 입력 (과제 1과 같은 코드로 연결) ----
  function showCodeEntry() {
    $("#task2CodeLayer").hidden = false;
    const remembered = window.ResearchAPI.recalledParticipantCode();
    if (/^\d{8}$/.test(remembered)) {
      // 처음 화면(동의)이나 과제 1에서 넘어온 경우: 같은 코드로 바로 이어서 시작합니다.
      $("#task2CodeInput").value = remembered;
      $("#task2CodeForm").requestSubmit();
    }
    $("#task2CodeInput").focus();
  }
  function codeError(message) {
    const box = $("#task2CodeError");
    box.textContent = message;
    box.hidden = !message;
  }
  $("#task2CodeInput").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 8);
    codeError("");
  });
  $("#task2CodeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (e.isTrusted) requestStudyFullscreen();
    const code = $("#task2CodeInput").value.trim();
    if (!/^\d{8}$/.test(code)) return codeError("참가자 코드는 숫자 8자리로 입력해 주세요.");
    $("#task2CodeSubmit").disabled = true;
    showLoading("참가자 정보를 확인하고 있습니다.");
    try {
      const data = await window.ResearchAPI.startParticipant(state, { code, taskCode: "TASK_2_CONFLICT" });
      state.participantId = code;
      postSurveyUrl = data.postSurveyUrl || "";
      if ("nextTask" in data) state.nextTask = data.nextTask;
      state.events.push({ type: "participant_code_accepted", at: new Date().toISOString() });
      $("#task2CodeLayer").hidden = true;
      if (data.taskCompleted) return showAlreadyCompleted();
      if (data.resume?.opinion?.initial_choice) return restoreDiscussion(data.resume);
      $("#task2IntroLayer").hidden = false;
    } catch (error) {
      codeError(error.message);
    } finally {
      hideLoading();
      $("#task2CodeSubmit").disabled = false;
    }
  });
  let postSurveyUrl = "";
  // 완료 화면: 배정된 순서에 과제 1이 남아 있으면 과제 1로, 모두 마쳤으면 사후 설문으로 안내합니다.
  function configureSurvey() {
    const link = $("#postSurveyLink"),
      notice = $("#surveyConfigNotice");
    link.removeAttribute("target");
    link.classList.remove("disabled");
    if (state.nextTask === "TASK_1_DESERT") {
      $("#completeTitle").textContent = "과제 2가 완료되었습니다";
      $("#completeLead").textContent = "이어서 과제 1을 진행해 주세요. 과제 1에서도 같은 참가자 코드를 사용합니다. 사후 설문은 모든 과제를 마친 뒤에 안내됩니다.";
      link.textContent = "과제 1로 이동";
      window.ResearchAPI.rememberParticipantCode(state.participantId);
      link.href = "/";
      notice.textContent = "참가자 코드가 과제 1 화면에 자동으로 입력됩니다.";
      return;
    }
    $("#completeTitle").textContent = "모든 과제가 완료되었습니다";
    $("#completeLead").textContent = "아래 버튼을 눌러 사후 설문에 응답해 주세요. 연구에 관한 설명은 사후 설문 마지막에서 확인할 수 있습니다.";
    link.textContent = "사후 설문으로 이동";
    if (window.ResearchAPI.isSimulation()) {
      link.href = "#";
      link.classList.add("disabled");
      notice.textContent = "시뮬레이션에서는 사후 설문으로 이동하지 않습니다.";
      return;
    }
    const href = window.ResearchAPI.postSurveyHref(postSurveyUrl, state.participantId);
    if (href) {
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener";
      notice.textContent = "참가자 코드가 자동 입력된 사후 설문이 새 창에서 열립니다.";
    } else {
      link.href = "#";
      link.classList.add("disabled");
      notice.textContent = "연구진이 사후 설문 주소를 아직 설정하지 않았습니다.";
    }
  }
  $("#postSurveyLink").addEventListener("click", () => {
    if (state.nextTask !== "TASK_1_DESERT") window.ResearchAPI.recordSurveyClick(state.participantId);
  });
  function showAlreadyCompleted() {
    stopCountdown();
    configureSurvey();
    state.phase = "complete";
    setPanel(true);
    setStage("completeStage", 4);
    $("#initialInstructionMessage")?.remove();
    input.disabled = true;
    sendBtn.disabled = true;
    input.placeholder = "이미 제출을 마친 과제입니다";
    $("#composerNote").textContent = "이 참가자 코드로는 과제 2를 이미 마쳤습니다. 의견 패널의 안내에 따라 다음 단계로 이동해 주세요.";
  }
  // 새로고침 등으로 다시 들어온 경우, 서버에 저장된 초기 의견과 대화를 화면에 되살립니다.
  function restoreDiscussion(resume) {
    const choice = resume.opinion.initial_choice;
    initialChoice = choice;
    state.initialOpinion = { choice, label: labels[choice], reason: resume.opinion.initial_reason ?? "", submittedAt: resume.session?.started_at ?? null, restored: true };
    state.aiPosition = resume.opinion.ai_position || counterPosition(choice);
    state.phase = "discussion";
    document.body.classList.remove("task2-initial-mode");
    setPanel(true);
    renderInitialComparison(choice, state.aiPosition);
    $("#initialInstructionMessage")?.remove();
    addAI(openingHTML(choice));
    state.discussionTurns = 0;
    // 새로고침해도 대화 제한시간은 첫 메시지를 보낸 시각부터 이어서 셉니다.
    const firstUser = (resume.messages ?? []).find((message) => message.role === "user");
    if (firstUser?.created_at) startDiscussionTimer(firstUser.created_at);
    else waitDiscussionTimer();
    for (const message of resume.messages ?? []) {
      if (message.role === "user") addUser(message.content);
      else {
        addAI(`<p>${escapeHTML(message.content).replace(/\n/g, "<br>")}</p>`);
        state.discussionTurns += 1;
      }
    }
    setStage("discussionStage", 2);
    updateDiscussionProgress();
    input.disabled = false;
    input.placeholder = "메시지를 입력하세요";
    $("#composerNote").textContent = "주장에 대한 생각을 AI와 자유롭게 논의해 주세요.";
    state.events.push({ type: "session_resumed", at: new Date().toISOString() });
    showToast("이전에 진행하던 토론을 불러왔습니다.");
  }
})();
