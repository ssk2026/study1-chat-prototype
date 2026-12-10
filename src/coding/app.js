(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const CODER_TOKEN = "study1.coderToken";
  const CODER_NAME = "study1.coderName";
  const ADMIN_TOKEN = "study1.adminToken";
  const TASK_NAMES = { TASK_1_DESERT: "과제 1 · 사막 생존", TASK_2_CONFLICT: "과제 2 · 자율주행 딜레마" };
  const SPEAKERS = { participant: "참가자", ai: "AI" };

  const state = {
    token: "",
    role: null, // "coder" | "admin"
    coder: null,
    labels: [],
    participants: [],
    current: null, // { code, messages, codings, completedAt }
    armed: null, // 레이블 id
    focusCoding: null,
    rangeEdit: null, // 근거 범위를 다시 지정할 코딩 id
  };

  /* ---------------- 공통 ---------------- */
  const store = {
    get(key) {
      try {
        return sessionStorage.getItem(key) || "";
      } catch {
        return "";
      }
    },
    set(key, value) {
      try {
        value ? sessionStorage.setItem(key, value) : sessionStorage.removeItem(key);
      } catch {}
    },
  };
  const esc = (v) =>
    String(v ?? "").replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);
  const kstFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const shortKst = (iso) => (iso ? kstFormat.format(new Date(iso)).slice(5, 16) : ""); // 예: 11-28 16:04
  const pct = (v) => (v == null ? "-" : `${Math.round(v * 1000) / 10}%`);
  const num = (v) => (v == null ? "-" : v.toFixed(3));
  let toastTimer;
  function toast(message) {
    const el = $("#toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }
  const labelById = (id) => state.labels.find((l) => l.id === id) ?? { id, name: id, color: "#888888", hotkey: null };
  const activeLabels = () => state.labels.filter((l) => l.active);
  // 코더는 이름으로 보여 주고, 이름이 없으면 번호로 보여 줍니다.
  const coderName = (id, name) => (name ? String(name) : `코더 ${id}`);

  async function api(action, payload = {}) {
    const response = await fetch("/api/coder", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && action !== "login") {
      logout(data.error || "다시 들어와 주세요.");
      throw new Error(data.error || "다시 들어와 주세요.");
    }
    if (!response.ok) throw new Error(data.error || `요청 실패 (${response.status})`);
    return data;
  }

  /* ---------------- 로그인 ---------------- */
  function logout(message = "") {
    store.set(CODER_TOKEN, "");
    store.set(CODER_NAME, "");
    state.token = "";
    state.role = null;
    $("#appView").hidden = true;
    $("#loginView").hidden = false;
    $("#loginError").textContent = message;
    $("#loginError").hidden = !message;
    $("#coderIdInput").focus();
  }
  $("#logoutBtn").addEventListener("click", () => {
    if (state.role === "admin") location.href = "/admin";
    else logout();
  });
  $("#coderIdInput").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "")));
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginSubmit").disabled = true;
    $("#loginError").hidden = true;
    try {
      const data = await api("login", { coderId: $("#coderIdInput").value.trim() });
      store.set(CODER_TOKEN, data.token);
      store.set(CODER_NAME, data.coder?.name ?? "");
      start("coder", data.token, data.coder);
    } catch (error) {
      $("#loginError").textContent = error.message;
      $("#loginError").hidden = false;
    } finally {
      $("#loginSubmit").disabled = false;
    }
  });

  async function start(role, token, coder = null) {
    state.role = role;
    state.token = token;
    state.coder = coder;
    $("#loginView").hidden = true;
    $("#appView").hidden = false;
    $("#whoAmI").textContent = role === "admin" ? "관리자 보기 (코딩 불가)" : coder?.name ? coder.name : `코더 ${coder?.id ?? ""}`;
    $("#logoutBtn").textContent = role === "admin" ? "관리자 페이지로" : "나가기";
    $$('.tabs a[data-view="code"], .tabs a[data-view="review"]').forEach((a) => (a.hidden = role === "admin"));
    try {
      const { labels, scope, inquiryLabel } = await api("labels");
      state.labels = labels;
      if (inquiryLabel) state.inquiryLabel = inquiryLabel;
      applyScope(scope);
    } catch (error) {
      toast(error.message);
    }
    route();
  }

  // 코딩 대상 과제(관리자 설정): 상단에 표시하고, 과제가 하나면 과제 필터를 숨깁니다.
  const SCOPE_NAMES = { TASK_1_DESERT: "과제 1만", TASK_2_CONFLICT: "과제 2만", ALL: "과제 1 + 과제 2" };
  function applyScope(scope = "TASK_1_DESERT") {
    state.scope = scope;
    const badge = $("#scopeBadge");
    badge.hidden = false;
    badge.textContent = `코딩 대상: ${SCOPE_NAMES[scope] ?? scope}`;
    const single = scope !== "ALL";
    for (const id of ["#compareTask", "#finalsTask"]) {
      const select = $(id);
      select.value = "";
      select.closest(".field").hidden = single;
    }
  }

  /* ---------------- 화면 전환 ---------------- */
  function route() {
    // #consensus/12345678 처럼 열어 둔 참가자를 주소에 남겨, 새로고침해도 합의 화면이 그대로 열립니다.
    // #consensus/12345678/메시지id 이면 그 메시지를 골라 둔 채로 엽니다 (최종 코딩 탭의 '합의 화면' 링크).
    const [hashView, hashCode, hashMessage] = (location.hash || "").slice(1).split("/");
    let view = hashView || (state.role === "admin" ? "compare" : "code");
    const wantMessage = /^-?\d+$/.test(hashMessage ?? "") ? Number(hashMessage) : null;
    if (view === "consensus" && /^\d{8}$/.test(hashCode ?? "")) {
      if (state.consensus?.code !== hashCode) {
        state.openConsensus = hashCode;
        cw.wantMessage = wantMessage;
      } else if (wantMessage != null && state.consensus.items.some((i) => i.messageId === wantMessage)) {
        cw.view = "all";
        cw.selected = wantMessage;
        setTimeout(() => (renderConsensus(), scrollToSelected("center")));
      }
    }
    if (state.role === "admin" && (view === "code" || view === "review")) view = "compare";
    if (!["code", "review", "codebook", "compare", "consensus", "finals"].includes(view)) view = "code";
    $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
    $$(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
    if (view === "code") loadParticipants();
    if (view === "review") loadReview();
    if (view === "codebook") renderCodebook();
    if (view === "compare") loadSummary();
    if (view === "consensus") loadConsensusList();
    if (view === "finals") loadFinals();
  }
  addEventListener("hashchange", () => state.role && route());

  /* ---------------- 코딩: 참가자 목록 ---------------- */
  async function loadParticipants() {
    try {
      state.participants = (await api("participants")).participants;
      renderParticipants();
      renderPalette();
    } catch (error) {
      toast(`참가자 목록을 불러오지 못했습니다: ${error.message}`);
    }
  }
  function participantStatus(p) {
    if (p.myCompleted) return p.completedCount >= 2 ? `<span class="pill ready">비교 가능</span>` : `<span class="pill done">완료</span>`;
    return p.myCodings ? `<span class="pill active">진행 중 · ${p.myCodings}</span>` : `<span class="pill none">미착수</span>`;
  }
  function renderParticipants() {
    const q = $("#participantSearch").value.trim();
    const list = state.participants.filter((p) => !q || p.code.includes(q));
    const item = (p) =>
      `<li><button type="button" data-code="${esc(p.code)}" class="${state.current?.code === p.code ? "current" : ""}"><span class="pcode">${esc(p.code)}</span>${participantStatus(p)}<small>대화 ${p.exchanges.task1 + p.exchanges.task2}턴</small></button></li>`;
    // 관리자가 코딩 차수(1차·2차…)를 정했으면 차수별로 묶어 보여 줍니다.
    const hasRounds = state.participants.some((p) => p.round != null);
    let html = "";
    if (hasRounds) {
      const groups = new Map();
      for (const p of list) groups.set(p.round ?? 0, [...(groups.get(p.round ?? 0) ?? []), p]);
      for (const round of [...groups.keys()].sort((a, b) => (a || 99) - (b || 99))) {
        const members = groups.get(round);
        const done = members.filter((p) => p.myCompleted).length;
        html += `<li class="round-head">${round ? `${round}차` : "차수 없음"}<span>${round ? `내 완료 ${done}/${members.length}` : `${members.length}명`}</span></li>${members.map(item).join("")}`;
      }
    } else html = list.map(item).join("");
    $("#participantList").innerHTML = list.length ? html : `<li class="muted small" style="padding:10px">코딩할 대화가 있는 참가자가 없습니다.</li>`;
  }
  $("#participantSearch").addEventListener("input", renderParticipants);
  $("#participantList").addEventListener("click", (e) => {
    const button = e.target.closest("button[data-code]");
    if (button) openConversation(button.dataset.code);
  });

  /* ---------------- 코딩: 대화 ---------------- */
  async function openConversation(code, { focus } = {}) {
    try {
      const data = await api("conversation", { code });
      state.labels = data.labels;
      state.current = { code: data.code, messages: data.messages, codings: data.codings, completedAt: data.completedAt };
      state.rangeEdit = null;
      state.focusCoding = focus ?? null;
      $("#conversationEmpty").hidden = true;
      $("#conversationBody").hidden = false;
      $("#convCode").textContent = data.code;
      renderConversation();
      renderParticipants();
      if (focus) document.querySelector(`mark[data-ids~="${focus}"]`)?.scrollIntoView({ block: "center" });
    } catch (error) {
      toast(`대화를 불러오지 못했습니다: ${error.message}`);
    }
  }

  // 코딩 범위 경계마다 잘라, 겹치는 코딩을 모두 표시합니다.
  // 순종(Y) 코딩에만 붙이는 '의견 탐색/질문' 표시 (민감도 분석용)
  const inquiryLabel = () => state.inquiryLabel ?? "yielding";
  const INQUIRY_NAME = "의견 탐색/질문";
  function highlighted(message, codings) {
    const text = message.content;
    const mine = codings.filter((c) => c.message_id === message.id);
    const cuts = new Set([0, text.length]);
    mine.forEach((c) => (cuts.add(c.start_offset), cuts.add(c.end_offset)));
    const points = [...cuts].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b);
    let html = "";
    for (let i = 0; i < points.length - 1; i += 1) {
      const [from, to] = [points[i], points[i + 1]];
      const piece = esc(text.slice(from, to));
      const covering = mine.filter((c) => c.start_offset <= from && c.end_offset >= to);
      if (!covering.length) {
        html += piece;
        continue;
      }
      const top = covering[covering.length - 1];
      const names = covering.map((c) => labelById(c.label_id).name).join(", ");
      const focused = covering.some((c) => c.id === state.focusCoding);
      html += `<mark data-ids="${covering.map((c) => c.id).join(" ")}" class="${covering.length > 1 ? "multi" : ""}${focused ? " focus" : ""}${covering.some((c) => c.boundary) ? " boundary" : ""}${covering.some((c) => c.inquiry) ? " inquiry" : ""}" style="--label-color:${labelById(top.label_id).color}" title="${esc(names)}${covering.some((c) => c.inquiry) ? ` · ${INQUIRY_NAME}` : ""}${covering.some((c) => c.boundary) ? " · 경계" : ""}">${piece}</mark>`;
    }
    return html;
  }

  function renderConversation() {
    const cur = state.current;
    const locked = Boolean(cur.completedAt);
    $("#conversationBody").classList.toggle("locked", locked);
    $("#lockedNote").hidden = !locked;
    let lastTask = null;
    $("#messages").innerHTML = cur.messages
      .map((m) => {
        const divider = m.task_code !== lastTask ? `<div class="task-divider">${esc(TASK_NAMES[m.task_code] ?? m.task_code)}</div>` : "";
        lastTask = m.task_code;
        const who = m.role === "user" ? "참가자" : "AI";
        return `${divider}<article class="msg ${m.role === "user" ? "user" : "assistant"}"><span class="msg-meta">${who}${m.opening ? " · 첫 메시지" : m.turn_index ? ` · ${m.turn_index}턴` : ""}</span><div class="msg-text" data-mid="${m.id}">${highlighted(m, cur.codings)}</div></article>`;
      })
      .join("");
    renderScores();
    renderCodingList();
    const button = $("#completeBtn");
    button.disabled = false;
    button.textContent = locked ? "완료 취소 (다시 수정하기)" : "이 참가자 코딩 완료";
    button.classList.toggle("primary", !locked);
    $("#resetBtn").disabled = !cur.codings.length && !locked;
    $("#completeHint").textContent = locked
      ? `${shortKst(cur.completedAt)}에 완료했습니다. 다른 코더도 완료하면 '일치율 비교'에서 볼 수 있습니다.`
      : "완료하면 다른 코더도 완료했을 때 일치율을 비교할 수 있습니다. 완료 후에는 취소하기 전까지 수정할 수 없습니다.";
  }

  function renderPalette() {
    $("#palette").innerHTML = activeLabels()
      .filter((l) => l.hotkey)
      .sort((a, b) => a.hotkey - b.hotkey)
      .map(
        (l) =>
          `<button type="button" class="label-btn${state.armed === l.id ? " armed" : ""}" data-label="${esc(l.id)}" style="--label-color:${l.color}" title="${esc(l.description)}"><kbd>${l.hotkey}</kbd><span>${esc(l.name)}</span></button>`,
      )
      .join("");
    const armed = state.armed && labelById(state.armed);
    $("#armedNote").textContent = state.rangeEdit
      ? "근거 범위 다시 지정: 같은 메시지에서 새 범위를 드래그하세요. (Esc 취소)"
      : armed
        ? `'${armed.name}' 선택됨: 문장을 드래그하면 바로 기록됩니다.`
        : "";
    document.body.classList.toggle("armed", Boolean(armed));
    if (armed) document.body.style.setProperty("--armed-color", armed.color);
  }
  $("#palette").addEventListener("click", (e) => {
    const button = e.target.closest("[data-label]");
    if (button) armOrApply(button.dataset.label, { toggle: true });
  });

  function renderScores() {
    // 메시지 단위: 한 메시지에 같은 레이블을 여러 번 드래그해도 1로 셉니다.
    const counts = { participant: {}, ai: {} };
    const seen = new Set();
    for (const c of state.current.codings) {
      const key = `${c.message_id}|${c.label_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts[c.speaker][c.label_id] = (counts[c.speaker][c.label_id] ?? 0) + 1;
    }
    const used = new Set(state.current.codings.map((c) => c.label_id));
    const rows = state.labels.filter((l) => l.active || used.has(l.id));
    $("#scoreTable").innerHTML =
      `<thead><tr><th>레이블</th><th>참가자</th><th>AI</th></tr></thead><tbody>` +
      rows
        .map(
          (l) =>
            `<tr><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td><td class="num">${counts.participant[l.id] ?? 0}</td><td class="num">${counts.ai[l.id] ?? 0}</td></tr>`,
        )
        .join("") +
      `</tbody>`;
  }

  function labelOptions(selected) {
    return state.labels
      .filter((l) => l.active || l.id === selected)
      .map((l) => `<option value="${esc(l.id)}"${l.id === selected ? " selected" : ""}>${l.hotkey ? `${l.hotkey}. ` : ""}${esc(l.name)}</option>`)
      .join("");
  }
  function renderCodingList() {
    const cur = state.current;
    const locked = Boolean(cur.completedAt);
    const order = new Map(cur.messages.map((m, i) => [m.id, i]));
    const list = [...cur.codings].sort((a, b) => order.get(a.message_id) - order.get(b.message_id) || a.start_offset - b.start_offset);
    $("#myCodingCount").textContent = `${list.length}개`;
    $("#codingList").innerHTML = list.length
      ? list
          .map((c) => {
            const l = labelById(c.label_id);
            const busy = locked || c.pending ? "disabled" : "";
            return `<li class="coding-item${state.focusCoding === c.id ? " focus" : ""}${c.boundary ? " boundary" : ""}" data-id="${c.id}" style="--label-color:${l.color}">
              <div class="row"><select data-relabel="${c.id}" ${busy} aria-label="레이블 바꾸기">${labelOptions(c.label_id)}</select><span class="muted small">${SPEAKERS[c.speaker]}${c.pending ? " · 저장 중…" : ""}</span></div>
              <q data-show="${c.id}" title="대화에서 위치 보기">${esc(c.quote)}</q>
              ${c.label_id === inquiryLabel() ? `<label class="inquiry-check${c.inquiry ? " on" : ""}" title="상대의 의견·판단 근거를 묻는 질문이면 체크 — 나중에 이 부분을 빼고도 분석합니다"><input type="checkbox" data-inquiry="${c.id}"${c.inquiry ? " checked" : ""} ${busy} /> ${INQUIRY_NAME}</label>` : ""}
              <textarea class="memo" data-memo="${c.id}" rows="1" maxlength="1000" placeholder="메모" aria-label="메모" ${busy}>${esc(c.memo ?? "")}</textarea>
              <div class="actions">
                <button class="btn small boundary-btn${c.boundary ? " on" : ""}" type="button" data-boundary="${c.id}" aria-pressed="${c.boundary ? "true" : "false"}" title="판단이 애매한 경계 사례로 표시" ${busy}>경계</button>
                <button class="btn small danger" type="button" data-delete="${c.id}" ${busy}>삭제</button>
              </div>
            </li>`;
          })
          .join("")
      : `<li class="muted small">아직 코딩이 없습니다.</li>`;
    $$("#codingList textarea[data-memo]").forEach((t) => {
      if (t.scrollHeight) t.style.height = `${t.scrollHeight + 2}px`;
    });
  }

  async function refreshCurrent(focus) {
    await openConversation(state.current.code, { focus });
    loadParticipantsQuiet();
  }
  async function loadParticipantsQuiet() {
    try {
      state.participants = (await api("participants")).participants;
      renderParticipants();
    } catch {}
  }
  // 저장이 끝나면 서버에서 전체를 다시 불러오지 않고, 화면에 있는 대화·목록만 고칩니다 (코딩 반영을 빠르게).
  const findCoding = (id) => state.current?.codings.find((c) => c.id === id);
  function bumpMyCodings(code, delta) {
    const p = state.participants.find((x) => x.code === code);
    if (!p) return;
    p.myCodings = Math.max(0, (p.myCodings ?? 0) + delta);
    renderParticipants();
  }

  $("#codingList").addEventListener("input", (e) => {
    const memo = e.target.closest("textarea[data-memo]");
    if (memo) {
      memo.style.height = "auto";
      memo.style.height = `${memo.scrollHeight}px`;
    }
  });
  $("#codingList").addEventListener("change", async (e) => {
    const inquiry = e.target.closest("input[data-inquiry]");
    if (inquiry) {
      const id = Number(inquiry.dataset.inquiry);
      const coding = findCoding(id);
      inquiry.disabled = true;
      try {
        await api("updateCoding", { id, inquiry: inquiry.checked });
        if (coding) coding.inquiry = inquiry.checked;
        toast(inquiry.checked ? `'${INQUIRY_NAME}'로 표시했습니다.` : `'${INQUIRY_NAME}' 표시를 뺐습니다.`);
      } catch (error) {
        toast(error.message);
      }
      renderConversation();
      return;
    }
    const memo = e.target.closest("textarea[data-memo]");
    if (memo) {
      const id = Number(memo.dataset.memo);
      try {
        await api("updateCoding", { id, memo: memo.value });
        const coding = findCoding(id);
        if (coding) coding.memo = memo.value;
        toast("메모를 저장했습니다.");
      } catch (error) {
        toast(`메모를 저장하지 못했습니다: ${error.message}`);
      }
      return;
    }
    const select = e.target.closest("select[data-relabel]");
    if (!select) return;
    try {
      const id = Number(select.dataset.relabel);
      await api("updateCoding", { id, labelId: select.value });
      const coding = findCoding(id);
      if (coding) coding.label_id = select.value;
      if (coding && select.value !== inquiryLabel()) coding.inquiry = false; // 순종이 아니면 서버도 표시를 뗍니다
      state.focusCoding = id;
      renderConversation();
      toast(`레이블을 '${labelById(select.value).name}'(으)로 바꿨습니다.`);
    } catch (error) {
      toast(error.message);
      renderCodingList();
    }
  });
  $("#codingList").addEventListener("click", async (e) => {
    const show = e.target.closest("[data-show]");
    const flag = e.target.closest("[data-boundary]");
    const del = e.target.closest("[data-delete]");
    if (show) {
      state.focusCoding = Number(show.dataset.show);
      renderConversation();
      document.querySelector(`mark[data-ids~="${state.focusCoding}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    if (flag) {
      const id = Number(flag.dataset.boundary);
      const coding = findCoding(id);
      if (!coding) return;
      const next = !coding.boundary;
      flag.disabled = true;
      try {
        await api("updateCoding", { id, boundary: next });
        coding.boundary = next;
        renderConversation();
        toast(next ? "경계 사례로 표시했습니다." : "경계 표시를 뺐습니다.");
      } catch (error) {
        flag.disabled = false;
        toast(error.message);
      }
    }
    if (del) {
      const id = Number(del.dataset.delete);
      const cur = state.current;
      del.disabled = true;
      try {
        await api("deleteCoding", { id });
        cur.codings = cur.codings.filter((c) => c.id !== id);
        if (state.current === cur) renderConversation();
        bumpMyCodings(cur.code, -1);
        toast("삭제했습니다.");
      } catch (error) {
        del.disabled = false;
        toast(error.message);
      }
    }
  });

  // 지금 드래그한 범위: 메시지 하나 안에서만 유효
  function currentSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const startBox = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest(".msg-text");
    const endBox = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement)?.closest(".msg-text");
    if (!startBox || startBox !== endBox) return startBox || endBox ? { error: "한 메시지 안에서만 드래그해 주세요." } : null;
    const offsetOf = (node, offset) => {
      const r = document.createRange();
      r.setStart(startBox, 0);
      r.setEnd(node, offset);
      return r.toString().length;
    };
    let start = offsetOf(range.startContainer, range.startOffset);
    let end = offsetOf(range.endContainer, range.endOffset);
    const text = startBox.textContent;
    while (start < end && /\s/.test(text[start])) start += 1; // 앞뒤 공백은 빼고 기록
    while (end > start && /\s/.test(text[end - 1])) end -= 1;
    if (end <= start) return null;
    return { messageId: Number(startBox.dataset.mid), start, end };
  }

  // 드래그하면 형광펜 표시를 바로 그리고, 저장은 뒤에서 합니다. 저장에 실패하면 표시를 거둡니다.
  let pendingSeq = 0;
  async function applyLabel(labelId, selection) {
    const cur = state.current;
    if (cur?.completedAt) return toast("코딩 완료 상태입니다. 수정하려면 '완료 취소'를 누르세요.");
    const message = cur?.messages.find((m) => m.id === selection.messageId);
    if (!message) return;
    const pending = {
      id: `pending-${(pendingSeq += 1)}`,
      pending: true,
      message_id: message.id,
      label_id: labelId,
      speaker: message.role === "user" ? "participant" : "ai",
      quote: message.content.slice(selection.start, selection.end),
      start_offset: selection.start,
      end_offset: selection.end,
      memo: "",
    };
    cur.codings.push(pending);
    getSelection().removeAllRanges();
    state.focusCoding = pending.id;
    renderConversation();
    try {
      const { coding } = await api("addCoding", { code: cur.code, messageId: selection.messageId, labelId, start: selection.start, end: selection.end });
      cur.codings = cur.codings.map((c) => (c === pending ? coding : c));
      if (state.focusCoding === pending.id) state.focusCoding = coding.id;
      bumpMyCodings(cur.code, 1);
      toast(`${SPEAKERS[coding.speaker]} · ${labelById(labelId).name} +1`);
    } catch (error) {
      cur.codings = cur.codings.filter((c) => c !== pending);
      toast(error.message);
    }
    if (state.current === cur) renderConversation();
  }
  async function applyRange(selection) {
    const coding = state.current.codings.find((c) => c.id === state.rangeEdit);
    if (!coding || coding.message_id !== selection.messageId) return toast("원래 코딩과 같은 메시지 안에서 드래그해 주세요.");
    try {
      await api("updateCoding", { id: coding.id, start: selection.start, end: selection.end });
      const message = state.current.messages.find((m) => m.id === coding.message_id);
      Object.assign(coding, { start_offset: selection.start, end_offset: selection.end, quote: message ? message.content.slice(selection.start, selection.end) : coding.quote });
      getSelection().removeAllRanges();
      state.rangeEdit = null;
      state.focusCoding = coding.id;
      renderPalette();
      renderConversation();
      toast("근거 범위를 바꿨습니다.");
    } catch (error) {
      toast(error.message);
    }
  }

  // 숫자 키는 항상 그 레이블을 선택 상태로 둡니다 (같은 키를 다시 눌러도 유지). 해제는 Esc 또는 레이블 버튼 다시 클릭.
  function armOrApply(labelId, { toggle = false } = {}) {
    if (!state.current) return toast("먼저 참가자를 고르세요.");
    const selection = currentSelection();
    if (selection?.error) return toast(selection.error);
    if (selection && !state.rangeEdit) return applyLabel(labelId, selection);
    state.armed = toggle && state.armed === labelId ? null : labelId;
    state.rangeEdit = null;
    renderPalette();
  }

  document.addEventListener("keydown", (e) => {
    if ($("#view-code").hidden || state.role !== "coder") return;
    if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      state.armed = null;
      state.rangeEdit = null;
      renderPalette();
      return;
    }
    const key = Number(e.key);
    if (!Number.isInteger(key) || key < 1 || key > 9) return;
    const label = activeLabels().find((l) => l.hotkey === key);
    if (!label) return;
    e.preventDefault();
    armOrApply(label.id);
  });

  $("#messages").addEventListener("mouseup", () => {
    setTimeout(() => {
      const selection = currentSelection();
      if (!selection) return;
      if (selection.error) return toast(selection.error);
      if (state.rangeEdit) return applyRange(selection);
      if (state.armed) applyLabel(state.armed, selection);
    }, 0);
  });
  $("#messages").addEventListener("click", (e) => {
    const mark = e.target.closest("mark[data-ids]");
    if (!mark || !getSelection().isCollapsed) return;
    const last = mark.dataset.ids.split(" ").pop();
    state.focusCoding = /^\d+$/.test(last) ? Number(last) : last; // 저장 중인 코딩은 임시 id(문자열)
    renderCodingList();
    $(`.coding-item[data-id="${state.focusCoding}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });

  $("#completeBtn").addEventListener("click", async () => {
    const cur = state.current;
    if (!cur) return;
    const completed = !cur.completedAt;
    try {
      await api("setComplete", { code: cur.code, completed });
      toast(completed ? `${cur.code} 코딩을 완료했습니다.` : `${cur.code} 완료를 취소했습니다. 다시 수정할 수 있습니다.`);
      await refreshCurrent();
    } catch (error) {
      toast(error.message);
    }
  });

  // 이 참가자에서 내 코딩만 모두 지웁니다(완료했으면 완료도 취소). 한 번 더 확인합니다.
  $("#resetBtn").addEventListener("click", async () => {
    const cur = state.current;
    if (!cur) return;
    const detail = `참가자 ${cur.code}에서 내가 한 코딩 ${cur.codings.length}개가 모두 삭제됩니다${cur.completedAt ? "(코딩 완료도 취소됩니다)" : ""}. 되돌릴 수 없습니다.\n다른 코더의 코딩과 다른 참가자는 그대로입니다.`;
    if (!confirm(`정말 초기화하시겠습니까?\n\n${detail}`)) return;
    const button = $("#resetBtn");
    button.disabled = true;
    try {
      const { deleted } = await api("resetCodings", { code: cur.code });
      state.focusCoding = null;
      toast(`${cur.code} 코딩을 초기화했습니다 (${deleted}개 삭제).`);
      await refreshCurrent();
    } catch (error) {
      button.disabled = false;
      toast(`초기화하지 못했습니다: ${error.message}`);
    }
  });

  /* ---------------- 내 코딩 검토 ---------------- */
  let reviewRows = [];
  let completedCodes = new Set();
  async function loadReview() {
    try {
      const [{ codings, labels }, { participants }] = await Promise.all([api("myCodings"), api("participants")]);
      state.labels = labels;
      reviewRows = codings;
      completedCodes = new Set(participants.filter((p) => p.myCompleted).map((p) => p.code));
      const codes = [...new Set(codings.map((c) => c.participant_code))].sort();
      const keep = $("#reviewCode").value;
      $("#reviewCode").innerHTML = `<option value="">모두</option>` + codes.map((c) => `<option${c === keep ? " selected" : ""}>${esc(c)}</option>`).join("");
      const keepLabel = $("#reviewLabel").value;
      $("#reviewLabel").innerHTML = `<option value="">모두</option>` + state.labels.map((l) => `<option value="${esc(l.id)}"${l.id === keepLabel ? " selected" : ""}>${esc(l.name)}</option>`).join("");
      renderReview();
    } catch (error) {
      toast(`내 코딩을 불러오지 못했습니다: ${error.message}`);
    }
  }
  function renderReview() {
    const code = $("#reviewCode").value,
      speaker = $("#reviewSpeaker").value,
      label = $("#reviewLabel").value;
    const rows = reviewRows.filter((c) => (!code || c.participant_code === code) && (!speaker || c.speaker === speaker) && (!label || c.label_id === label));
    $("#reviewRows").innerHTML = rows.length
      ? rows
          .map((c) => {
            const locked = completedCodes.has(c.participant_code);
            return `<tr>
              <td>${esc(c.participant_code)}${locked ? ` <span class="pill done">완료</span>` : ""}</td>
              <td>${esc(TASK_NAMES[c.task_code] ?? "")}</td>
              <td>${SPEAKERS[c.speaker]}</td>
              <td><select data-relabel="${c.id}" ${locked ? "disabled" : ""}>${labelOptions(c.label_id)}</select></td>
              <td class="quote">${esc(c.quote)}</td>
              <td><input data-memo="${c.id}" value="${esc(c.memo)}" placeholder="메모" ${locked ? "disabled" : ""} /></td>
              <td><label class="small"><input type="checkbox" data-boundary-check="${c.id}"${c.boundary ? " checked" : ""} ${locked ? "disabled" : ""} /> 경계</label>${c.label_id === inquiryLabel() ? `<br /><label class="small"><input type="checkbox" data-inquiry-check="${c.id}"${c.inquiry ? " checked" : ""} ${locked ? "disabled" : ""} /> ${INQUIRY_NAME}</label>` : ""}</td>
              <td><button class="btn small" type="button" data-open="${esc(c.participant_code)}" data-id="${c.id}">대화에서 보기</button></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="8" class="muted">조건에 맞는 코딩이 없습니다.</td></tr>`;
  }
  ["#reviewCode", "#reviewSpeaker", "#reviewLabel"].forEach((id) => $(id).addEventListener("change", renderReview));
  $("#reviewRows").addEventListener("change", async (e) => {
    const relabel = e.target.closest("select[data-relabel]");
    const memo = e.target.closest("input[data-memo]");
    const flag = e.target.closest("input[data-boundary-check]");
    const inquiry = e.target.closest("input[data-inquiry-check]");
    try {
      if (flag) await api("updateCoding", { id: Number(flag.dataset.boundaryCheck), boundary: flag.checked });
      if (inquiry) await api("updateCoding", { id: Number(inquiry.dataset.inquiryCheck), inquiry: inquiry.checked });
      if (relabel) await api("updateCoding", { id: Number(relabel.dataset.relabel), labelId: relabel.value });
      if (memo) await api("updateCoding", { id: Number(memo.dataset.memo), memo: memo.value });
      toast("저장했습니다.");
      await loadReview();
    } catch (error) {
      toast(error.message);
      await loadReview();
    }
  });
  $("#reviewRows").addEventListener("click", (e) => {
    const open = e.target.closest("[data-open]");
    if (!open) return;
    location.hash = "#code";
    setTimeout(() => openConversation(open.dataset.open, { focus: Number(open.dataset.id) }), 0);
  });

  /* ---------------- 코딩 기준표 ---------------- */
  function labelCard(l) {
    const key = l.id ? esc(l.id) : "new";
    return `<form class="label-card" data-card="${key}" style="--label-color:${l.color || "#147c64"}">
      <div class="two">
        <label class="field"><span>이름</span><input name="name" value="${esc(l.name)}" maxlength="40" required /></label>
        <label class="field"><span>단축키</span><select name="hotkey"><option value="">없음</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option${l.hotkey === n ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="field"><span>색</span><input name="color" type="color" value="${esc(l.color || "#147c64")}" /></label>
      </div>
      <label class="field"><span>정의 (판단 기준)</span><textarea name="description" maxlength="2000">${esc(l.description)}</textarea></label>
      <label class="field"><span>예시</span><textarea name="examples" maxlength="2000">${esc(l.examples)}</textarea></label>
      <div class="foot">
        <label><input type="checkbox" name="active" ${l.active !== false ? "checked" : ""} /> 사용 중</label>
        <span class="muted small">${l.updated_by ? `${shortKst(l.updated_at)} · ${esc(l.updated_by.replace("coder:", "코더 "))} 수정` : ""}</span>
        <button class="btn primary small" type="submit">저장</button>
      </div>
    </form>`;
  }
  function renderCodebook(extraNew = false) {
    $("#codebook").innerHTML = state.labels.map(labelCard).join("") + (extraNew ? labelCard({ name: "", color: "#6b7280", active: true }) : "");
  }
  $("#addLabel").addEventListener("click", () => {
    renderCodebook(true);
    $('[data-card="new"] input[name="name"]')?.focus();
  });
  $("#codebook").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target.closest("form[data-card]");
    const data = new FormData(form);
    const label = {
      id: form.dataset.card === "new" ? undefined : form.dataset.card,
      name: data.get("name"),
      hotkey: data.get("hotkey") ? Number(data.get("hotkey")) : null,
      color: data.get("color"),
      description: data.get("description"),
      examples: data.get("examples"),
      active: data.get("active") === "on",
    };
    try {
      const result = await api("saveLabel", { label });
      state.labels = result.labels;
      renderCodebook();
      toast(`'${label.name}' 레이블을 저장했습니다.`);
    } catch (error) {
      toast(error.message);
    }
  });

  /* ---------------- 일치율 비교 ---------------- */
  async function loadSummary() {
    try {
      const task = $("#compareTask").value;
      // 'participants'는 모든 대화 메시지를 세느라 무거워서, 안내 문구에 필요한 값은 summary가 함께 돌려줍니다.
      const { results, totals = [], waiting = [] } = await api("summary", { task });
      $("#compareTaskNote").textContent = `${task ? TASK_NAMES[task] : state.scope && state.scope !== "ALL" ? TASK_NAMES[state.scope] : "과제 1 + 과제 2"}의 메시지만으로 계산합니다. '합계'는 참가자를 모두 합친 칸으로 계산한 값입니다(참가자별 kappa의 평균이 아님).`;
      const totalRows = results.length
        ? totals
            .map(
              (t) =>
                `<tr class="total-row"><td><strong>합계</strong> <span class="muted small">${t.participants}명</span></td><td>${esc(coderName(t.coderA, t.nameA))} · ${esc(coderName(t.coderB, t.nameB))}</td><td class="num">${pct(t.agreement)}</td><td class="num">${num(t.kappa)}</td><td class="num">${pct(t.positiveAgreement)}</td><td class="num">${t.agreedMessages}</td><td class="num">${t.disagreedMessages}</td><td></td></tr>`,
            )
            .join("")
        : "";
      $("#summaryRows").innerHTML = results.length
        ? totalRows +
          results
            .map(
              (r) =>
                `<tr><td><strong>${esc(r.code)}</strong></td><td>${esc(coderName(r.coderA, r.nameA))} · ${esc(coderName(r.coderB, r.nameB))}</td><td class="num">${pct(r.agreement)}</td><td class="num">${num(r.kappa)}</td><td class="num">${pct(r.positiveAgreement)}</td><td class="num">${r.agreedMessages}</td><td class="num">${r.disagreedMessages}</td><td><button class="btn small" type="button" data-compare="${esc(r.code)}">자세히</button></td></tr>`,
            )
            .join("")
        : `<tr><td colspan="8" class="muted">${task ? "이 과제에서 " : ""}아직 두 코더가 모두 완료한 참가자가 없습니다.</td></tr>`;
      $("#waitingNote").textContent = waiting.length ? `내가 완료했지만 다른 코더가 아직 완료하지 않은 참가자: ${waiting.join(", ")}` : "";
    } catch (error) {
      toast(`일치율을 불러오지 못했습니다: ${error.message}`);
    }
  }
  $("#summaryRows").addEventListener("click", (e) => {
    const button = e.target.closest("[data-compare]");
    if (button) showCompare(button.dataset.compare);
  });
  $("#compareTask").addEventListener("change", () => {
    loadSummary();
    // 열어 둔 참가자 상세도 같은 과제 기준으로 다시 보여 줍니다.
    if (state.compareCode) showCompare(state.compareCode, { scroll: false });
  });

  function scoreCompare(pair, labels, names = {}) {
    const used = labels.filter((l) => l.id in pair.scores.coderA.participant);
    const a = esc(coderName(pair.coderA, names[pair.coderA]));
    const b = esc(coderName(pair.coderB, names[pair.coderB]));
    return `<table class="grid"><thead><tr><th>레이블</th><th>참가자 · ${a}</th><th>참가자 · ${b}</th><th>AI · ${a}</th><th>AI · ${b}</th><th>일치 메시지</th><th>${a}만</th><th>${b}만</th><th>kappa</th></tr></thead><tbody>${used
      .map((l) => {
        const per = pair.perLabel.find((x) => x.labelId === l.id) ?? {};
        const a = pair.scores.coderA, b = pair.scores.coderB;
        const kappaCell = (p) => `<td class="num" title="${(p.both ?? 0) + (p.aOnly ?? 0) + (p.bOnly ?? 0) ? "" : "두 코더 모두 이 범주를 쓰지 않아 kappa를 계산할 수 없음"}">${(p.both ?? 0) + (p.aOnly ?? 0) + (p.bOnly ?? 0) ? num(p.kappa) : "-"}</td>`;
        const row = `<tr><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td><td class="num">${a.participant[l.id]}</td><td class="num">${b.participant[l.id]}</td><td class="num">${a.ai[l.id]}</td><td class="num">${b.ai[l.id]}</td><td class="num">${per.both ?? 0}</td><td class="num">${per.aOnly ?? 0}</td><td class="num">${per.bOnly ?? 0}</td>${kappaCell(per)}</tr>`;
        // 순종 아래: 의견 탐색/질문으로 표시한 코딩을 뺀 값 (전체 일치율에는 안 들어감)
        const ex = l.id === inquiryLabel() ? (pair.perLabelExtra ?? []).find((x) => x.baseLabelId === l.id) : null;
        return ex
          ? `${row}<tr class="sub-row" title="'${INQUIRY_NAME}'로 표시한 순종 코딩을 뺀 값입니다. 전체 일치율·kappa에는 들어가지 않습니다."><td>└ 의견탐색 제외</td><td colspan="4" class="muted small">민감도 분석용</td><td class="num">${ex.both}</td><td class="num">${ex.aOnly}</td><td class="num">${ex.bOnly}</td>${kappaCell(ex)}</tr>`
          : row;
      })
      .join("")}</tbody></table>`;
  }
  function tagList(items) {
    if (!items.length) return `<span class="muted">레이블 없음</span>`;
    return items
      .map((x) => {
        const l = labelById(x.labelId);
        const extra = `${x.inquiry ? ` <span class="pill inquiry">${INQUIRY_NAME}${x.inquiry < x.quotes.length ? ` ${x.inquiry}/${x.quotes.length}` : ""}</span>` : ""}${x.boundary ? ` <span class="pill none">경계</span>` : ""}${x.memos?.length ? `<small class="tag-memo">메모: ${x.memos.map(esc).join(" / ")}</small>` : ""}`;
        return `<span class="tag" style="--label-color:${l.color}"><strong style="display:inline;color:inherit">${esc(l.name)}${x.quotes.length > 1 ? ` ×${x.quotes.length}` : ""}</strong> · ${x.quotes.map((q) => `“${esc(q)}”`).join(" / ")}${extra}</span>`;
      })
      .join("");
  }
  async function showCompare(code, { scroll = true } = {}) {
    const box = $("#compareDetail");
    const task = $("#compareTask").value;
    state.compareCode = code;
    box.innerHTML = `<p class="muted">불러오는 중…</p>`;
    try {
      const data = await api("compare", { code, task });
      if (!data.ready) {
        box.innerHTML = `<p class="muted">${esc(data.message)}</p>`;
        return;
      }
      state.labels = data.labels;
      const names = data.coderNames ?? {};
      const nameOf = (id) => esc(coderName(id, names[id]));
      box.innerHTML = data.pairs
        .map(
          (pair) => `<div class="compare-detail">
          <div class="detail-head"><h2>${esc(code)} · ${nameOf(pair.coderA)} vs ${nameOf(pair.coderB)} <span class="pill none">${esc(task ? TASK_NAMES[task] : "전체")}</span></h2>${pair.disagreements.length ? `<button class="btn small primary" type="button" data-to-consensus="${esc(code)}">불일치 합의하러 가기</button>` : ""}</div>
          <div class="stat-row">
            <div class="stat"><span>전체 일치율 (메시지×레이블 ${pair.units.cells}칸)</span><strong>${pct(pair.overall.agreement)}</strong></div>
            <div class="stat"><span>Cohen's kappa</span><strong>${num(pair.overall.kappa)}</strong></div>
            <div class="stat"><span>코딩한 칸만의 일치율</span><strong>${pct(pair.overall.positiveAgreement)}</strong></div>
            <div class="stat"><span>코딩된 메시지 일치 / 불일치</span><strong>${pair.codedMessages.agreed} / ${pair.codedMessages.disagreed}</strong></div>
          </div>
          ${scoreCompare(pair, data.labels, names)}
          <h2>불일치 메시지 (${pair.disagreements.length})</h2>
          ${
            pair.disagreements.length
              ? pair.disagreements
                  .map(
                    (d) => `<div class="diff">
                <div class="muted small">${esc(TASK_NAMES[d.taskCode] ?? "")} · ${d.role === "user" ? "참가자" : "AI"} 발화</div>
                <div class="text">${esc(d.content)}</div>
                <div class="cols"><div class="col"><strong>${nameOf(pair.coderA)}</strong>${tagList(d.coderA)}</div><div class="col"><strong>${nameOf(pair.coderB)}</strong>${tagList(d.coderB)}</div></div>
              </div>`,
                  )
                  .join("")
              : `<p class="muted">불일치한 메시지가 없습니다.</p>`
          }
        </div>`,
        )
        .join("");
      if (scroll) box.scrollIntoView({ block: "start", behavior: "smooth" });
    } catch (error) {
      box.innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
    }
  }

  $("#compareDetail").addEventListener("click", (e) => {
    const button = e.target.closest("[data-to-consensus]");
    if (!button) return;
    state.openConsensus = button.dataset.toConsensus;
    location.hash = "#consensus";
  });

  /* ---------------- 불일치 합의 ---------------- */
  // 참가자를 열면 대화 전체를 두 코더의 채팅창으로 나란히 보여 주고, 오른쪽 패널에서 메시지별 최종 개수를 정합니다.
  // 일치한 메시지도 최종 값을 고칠 수 있습니다(일치→수정). 각 코더는 자기 근거만 고치고, 최종 결정은 둘 중 누구나 저장합니다.
  const KIND = {
    agreed: { text: "일치", cls: "grey" },
    modified: { text: "일치→수정", cls: "blue" },
    resolved: { text: "불일치→합의", cls: "ok" },
    pending: { text: "미합의", cls: "warn" },
  };
  const isReadOnly = () => state.role !== "coder";
  const isMe = (coderId) => state.role === "coder" && String(state.coder?.id) === String(coderId);
  const cw = { view: "all", task: "", selected: null, drafts: new Map(), wantMessage: null };

  async function loadConsensusList() {
    try {
      const { results } = await api("summary");
      const byCode = new Map();
      for (const r of results) {
        const entry = byCode.get(r.code) ?? { code: r.code, coders: new Map(), disagreed: 0, decided: 0 };
        entry.coders.set(r.coderA, r.nameA);
        entry.coders.set(r.coderB, r.nameB);
        entry.disagreed = Math.max(entry.disagreed, r.consensus?.disagreed ?? 0);
        entry.decided = Math.max(entry.decided, r.consensus?.decided ?? 0);
        byCode.set(r.code, entry);
      }
      const rows = [...byCode.values()];
      $("#consensusRows").innerHTML = rows.length
        ? rows
            .map((r) => {
              const left = r.disagreed - r.decided;
              const status = !r.disagreed ? `<span class="pill ready">불일치 없음</span>` : left ? `<span class="pill active">${left}</span>` : `<span class="pill done">모두 합의</span>`;
              return `<tr><td><strong>${esc(r.code)}</strong></td><td>${[...r.coders].map(([id, name]) => esc(coderName(id, name))).join(" · ")}</td><td class="num">${r.disagreed}</td><td class="num">${r.decided}</td><td>${status}</td><td><button class="btn small" type="button" data-consensus="${esc(r.code)}">열기</button></td></tr>`;
            })
            .join("")
        : `<tr><td colspan="6" class="muted">아직 두 코더가 모두 완료한 참가자가 없습니다.</td></tr>`;
      const wanted = state.openConsensus;
      state.openConsensus = null;
      if (wanted) showConsensus(wanted);
    } catch (error) {
      toast(`합의 목록을 불러오지 못했습니다: ${error.message}`);
    }
  }
  $("#consensusRows").addEventListener("click", (e) => {
    const button = e.target.closest("[data-consensus]");
    if (button) showConsensus(button.dataset.consensus);
  });

  function closeConsensus() {
    state.consensus = null;
    if (location.hash.startsWith("#consensus/")) history.replaceState(null, "", "#consensus");
    $("#view-consensus").classList.remove("working");
    $("#consensusWork").hidden = true;
    $("#consensusList").hidden = false;
    loadConsensusList();
  }

  // 오류·안내는 표 아래에만 두면 목록이 길 때 보이지 않으므로 알림으로도 띄우고 그 자리로 스크롤합니다.
  function consensusNotice(html, text) {
    const msg = $("#consensusMsg");
    msg.innerHTML = html;
    toast(text);
    msg.scrollIntoView({ block: "nearest" });
  }
  async function showConsensus(code) {
    const button = $(`button[data-consensus="${code}"]`);
    if (button) {
      button.disabled = true;
      button.textContent = "불러오는 중…";
    }
    $("#consensusMsg").innerHTML = "";
    try {
      const data = await api("consensus", { code });
      if (!data.ready) {
        consensusNotice(`<p class="muted">${esc(data.code)}: ${esc(data.message)}</p>`, `${data.code}: ${data.message}`);
        return;
      }
      state.labels = data.labels;
      state.consensus = data;
      cw.view = "all";
      cw.task = "";
      cw.drafts = new Map();
      const first = data.items.find((i) => i.kind === "pending") ?? data.items.find((i) => !i.agreed) ?? data.items[0];
      const want = cw.wantMessage;
      cw.wantMessage = null;
      cw.selected = want != null && data.items.some((i) => i.messageId === want) ? want : (first?.messageId ?? null);
      $("#consensusList").hidden = true;
      $("#consensusWork").hidden = false;
      $("#view-consensus").classList.add("working");
      renderConsensus();
      scrollToSelected("center");
      if (location.hash !== `#consensus/${data.code}`) history.replaceState(null, "", `#consensus/${data.code}`);
    } catch (error) {
      consensusNotice(`<p class="form-error">${esc(code)} 합의 화면을 열지 못했습니다: ${esc(error.message)}</p>`, `합의 화면을 열지 못했습니다: ${error.message}`);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "열기";
      }
    }
  }

  // 나를 왼쪽에, 다른 코더를 오른쪽에
  function laneCoders() {
    return [...state.consensus.coders].sort((a, b) => Number(isMe(b.coderId)) - Number(isMe(a.coderId))).slice(0, 2);
  }
  const coderIn = (item, coderId) => item.coders.find((c) => c.coderId === coderId) ?? { coderId, counts: {}, labels: [], spans: [], rationale: "" };
  const LANE_COLORS = ["#2f6fdb", "#8a3ffc"];
  const countsText = (counts, inquiryOnly = false) => {
    const ids = Object.entries(counts ?? {}).filter(([, n]) => n).map(([id]) => id);
    return ids.length ? ids.map((id) => `${labelById(id).name}${id === inquiryLabel() && inquiryOnly ? "(의견탐색)" : ""}`).join(", ") : "해당 없음";
  };
  // 순종의 의견탐색 여부 표시: 모두 의견탐색 ○ / 일반 순종 포함 – / 순종 없음 빈칸
  const inquiryMark = (v) => (v === true ? "○" : v === false ? `<span class="muted">–</span>` : "");
  function diffText(item) {
    const [a, b] = laneCoders().map((c) => coderIn(item, c.coderId));
    const ids = [...new Set([...Object.keys(a.counts), ...Object.keys(b?.counts ?? {})])];
    const lines = ids
      .filter((id) => Boolean(a.counts[id]) !== Boolean(b?.counts[id]))
      .map((id) => `${labelById(id).name} ${a.counts[id] ? "○" : "×"}:${b?.counts[id] ? "○" : "×"}`);
    // 둘 다 순종이지만 '의견 탐색/질문만'인지가 다름
    if (b && a.inquiryOnly != null && b.inquiryOnly != null && a.inquiryOnly !== b.inquiryOnly) lines.push(`의견탐색 ${a.inquiryOnly ? "○" : "×"}:${b.inquiryOnly ? "○" : "×"}`);
    return lines.join("<br>");
  }
  const whereText = (item) =>
    [TASK_NAMES[item.taskCode] ?? "", item.opening ? "첫 메시지" : item.turn != null ? `${item.turn}턴` : "", item.role === "user" ? "참가자 발화" : "AI 발화"].filter(Boolean).join(" · ");

  function visibleItems() {
    const data = state.consensus;
    return data.items.filter((i) => {
      if (cw.task && i.taskCode !== cw.task) return false;
      if (cw.view === "disagreed") return !i.agreed;
      if (cw.view === "pending") return i.kind === "pending";
      if (cw.view === "modified") return i.kind === "modified";
      return true;
    });
  }

  function laneHtml(item, coder, other) {
    const who = item.role === "user" ? "참가자" : "AI";
    const meta = `${who}${item.opening ? " · 첫 메시지" : item.turn != null ? ` · ${item.turn}턴` : ""}`;
    const tags = coder.labels
      .map((l) => {
        const color = labelById(l.labelId).color;
        const isY = l.labelId === inquiryLabel();
        const diff = !other.counts[l.labelId] || (isY && other.inquiryOnly != null && Boolean(coder.inquiryOnly) !== Boolean(other.inquiryOnly));
        const inq = isY && l.inquiry ? ` <small class="inq" title="${INQUIRY_NAME}로 표시한 드래그${l.inquiry < l.count ? ` (${l.count}개 중 ${l.inquiry}개 — 일반 순종이 섞여 있어 의견탐색 제외 계산에서도 순종 1)` : ""}">의견탐색${l.inquiry < l.count ? ` ${l.inquiry}/${l.count}` : ""}</small>` : "";
        return `<span class="cw-tag${diff ? " diff" : ""}" style="--label-color:${color}">${esc(labelById(l.labelId).name)}${l.count > 1 ? ` <small class="muted" title="같은 범주를 ${l.count}번 드래그했지만 메시지 단위라 1로 셉니다">드래그 ${l.count}</small>` : ""}${inq}${l.boundary ? ` <small>경계</small>` : ""}</span>`;
      })
      .join("");
    return `<div class="cw-lane"><div class="msg ${item.role === "user" ? "user" : "assistant"}"><span class="msg-meta">${meta}</span><div class="msg-text">${highlighted({ id: item.messageId, content: item.content }, coder.spans)}</div>${tags ? `<div class="cw-tags">${tags}</div>` : ""}</div></div>`;
  }

  function stateHtml(item) {
    const k = KIND[item.kind];
    let why = "";
    if (item.kind === "pending") why = diffText(item) || "범주 다름";
    else if (item.kind === "resolved") why = `최종<br>${esc(countsText(item.decision.counts, item.decision.inquiryOnly))}`;
    else if (item.kind === "modified") why = `원래 ${esc(countsText(item.coders[0].counts, item.coders[0].inquiryOnly))}<br>→ ${esc(countsText(item.decision.counts, item.decision.inquiryOnly))}`;
    else why = Object.keys(item.coders[0]?.counts ?? {}).length ? esc(countsText(item.coders[0].counts, item.coders[0].inquiryOnly)) : "코딩 없음";
    const hist = item.history?.length ? `<small class="cw-hist">이력 ${item.history.length}</small>` : "";
    return `<div class="cw-state"><span class="pill ${k.cls}">${k.text}</span><span>${why}</span>${hist}</div>`;
  }

  function convHtml() {
    const data = state.consensus;
    const lanes = laneCoders();
    const items = visibleItems();
    const head = `<div class="cw-colhead">${lanes
      .map((c, i) => `<div><i style="background:${LANE_COLORS[i]}"></i>${esc(coderName(c.coderId, c.name))}의 코딩${isMe(c.coderId) ? " <small>(나)</small>" : ""}</div>`)
      .join("")}<div class="center"><small>상태</small></div></div>`;
    if (!items.length) return `${head}<p class="muted cw-empty">이 보기에 해당하는 메시지가 없습니다.</p>`;
    let lastTask = null;
    const rows = items
      .map((item) => {
        const divider = item.taskCode !== lastTask ? `<div class="task-divider">${esc(TASK_NAMES[item.taskCode] ?? item.taskCode)}</div>` : "";
        lastTask = item.taskCode;
        const [a, b] = lanes.map((c) => coderIn(item, c.coderId));
        return `${divider}<div class="cw-row ${item.kind}${item.messageId === cw.selected ? " selected" : ""}" data-row="${item.messageId}">${laneHtml(item, a, b ?? a)}${b ? laneHtml(item, b, a) : ""}${stateHtml(item)}</div>`;
      })
      .join("");
    return head + rows;
  }

  function subbarHtml() {
    const data = state.consensus;
    const scoped = data.items.filter((i) => !cw.task || i.taskCode === cw.task);
    const disagreed = scoped.filter((i) => !i.agreed).length;
    const pending = scoped.filter((i) => i.kind === "pending").length;
    const modified = scoped.filter((i) => i.kind === "modified").length;
    const done = disagreed - pending;
    const tasks = [...new Set(data.items.map((i) => i.taskCode))];
    const seg = (key, value, text) => `<button type="button" data-cw-${key}="${value}" class="${cw[key] === value ? "on" : ""}">${text}</button>`;
    return `<button class="btn ghost small" type="button" data-cw-back>← 참가자 목록</button>
      <h1>${esc(data.code)}</h1>
      <div class="seg">${seg("view", "all", "전체 대화")}${seg("view", "disagreed", `불일치만 (${disagreed})`)}${seg("view", "pending", `미합의만 (${pending})`)}${seg("view", "modified", `일치→수정 (${modified})`)}</div>
      ${tasks.length > 1 ? `<div class="seg">${seg("task", "", "과제 전체")}${tasks.map((t, i) => seg("task", t, `과제 ${i + 1}`)).join("")}</div>` : ""}
      <div class="cw-progress">불일치 합의 ${done} / ${disagreed}<div class="bar"><span style="width:${disagreed ? Math.round((done / disagreed) * 100) : 100}%"></span></div></div>`;
  }

  function draftFor(item) {
    if (cw.drafts.has(item.messageId)) return cw.drafts.get(item.messageId);
    return {
      // 범주는 같고 의견탐색 여부만 다르면 그 범주를 미리 체크해 둡니다.
      counts: { ...(item.decision?.counts ?? (item.agreed || item.disagreeReason === "inquiry" ? item.coders[0]?.counts : {}) ?? {}) },
      inquiryOnly: Boolean(item.decision ? item.decision.inquiryOnly : item.agreed && item.coders[0]?.inquiryOnly),
      rationale: item.decision?.rationale ?? "",
    };
  }

  function historyHtml(item) {
    if (!item.history?.length) return `<p class="muted small">아직 수정 이력이 없습니다.</p>`;
    return `<ol class="cw-history">${[...item.history]
      .reverse()
      .map((h) => {
        const who = esc(coderName(h.by, h.byName));
        const what =
          h.action === "clear"
            ? `결정 취소 <span class="muted">(${esc(countsText(h.previousCounts, h.previousInquiryOnly))} → 원래 값)</span>`
            : h.previousCounts
              ? `수정 <span class="muted">${esc(countsText(h.previousCounts, h.previousInquiryOnly))}</span> → <strong>${esc(countsText(h.counts, h.inquiryOnly))}</strong>`
              : `결정 <strong>${esc(countsText(h.counts, h.inquiryOnly))}</strong>`;
        const why = h.action === "clear" ? (h.previousRationale ? `<span class="muted">이전 근거: ${esc(h.previousRationale)}</span>` : "") : h.rationale ? `<span>${esc(h.rationale)}</span>` : "";
        return `<li><div class="muted small">${esc(shortKst(h.at))} · ${who}</div><div>${what}</div>${why}</li>`;
      })
      .join("")}</ol>`;
  }

  function finalScoreTable(data) {
    const used = data.labels.filter((l) => l.active || data.finalScores.participant[l.id] || data.finalScores.ai[l.id]);
    return `<table class="grid"><thead><tr><th>범주</th><th>참가자</th><th>AI</th></tr></thead><tbody>${used
      .map((l) => `<tr><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td><td class="num">${data.finalScores.participant[l.id] ?? 0}</td><td class="num">${data.finalScores.ai[l.id] ?? 0}</td></tr>${l.id === inquiryLabel() ? exInquiryRow(data.finalScores) : ""}`)
      .join("")}</tbody></table>
      <p class="muted small">그 범주가 붙은 메시지 수입니다(한 메시지에서는 1번만 셈). 미합의 메시지(${data.progress.pending}개)는 빠져 있습니다.</p>`;
  }

  // '순종 (의견탐색 제외)' 행: 의견 탐색/질문만인 메시지를 뺀 순종 메시지 수
  const exInquiryId = () => `${inquiryLabel()}#ex`;
  const exInquiryRow = (scores) =>
    `<tr class="sub-row"><td>└ ${esc(labelById(inquiryLabel()).name)} (의견탐색 제외)</td><td class="num">${scores.participant[exInquiryId()] ?? 0}</td><td class="num">${scores.ai[exInquiryId()] ?? 0}</td></tr>`;

  function decisionLabels(item) {
    // 사용 중인 범주 + 이 메시지에서 코더가 쓴 범주 + 이미 결정된 범주 (기준표 순서)
    const used = new Set([...item.coders.flatMap((c) => c.labels.map((l) => l.labelId)), ...(item.decision?.labels ?? [])]);
    return state.labels.filter((l) => l.active || used.has(l.id));
  }

  function sideHtml() {
    const data = state.consensus;
    const item = data.items.find((i) => i.messageId === cw.selected);
    const nav = navTargets();
    const disagreedList = data.items.filter((i) => !i.agreed && (!cw.task || i.taskCode === cw.task));
    const pos = disagreedList.findIndex((i) => i.messageId === cw.selected);
    const head = `<div class="cw-side-head"><button class="btn small" type="button" data-nav="prev"${nav.prev == null ? " disabled" : ""}>↑ 이전 불일치</button><h2>${item ? (pos >= 0 ? `불일치 ${pos + 1} / ${disagreedList.length}` : "일치 메시지") : "메시지 선택"}</h2><button class="btn small" type="button" data-nav="next"${nav.next == null ? " disabled" : ""}>다음 불일치 ↓</button></div>`;
    const scores = `<details class="sec"><summary>최종 점수 (참가자 전체)</summary>${finalScoreTable(data)}</details>`;
    if (!item) return `${head}<div class="cw-side-body"><p class="muted">왼쪽에서 메시지를 누르세요.</p>${scores}</div>`;
    const ro = isReadOnly();
    const lanes = laneCoders();
    const coders = lanes.map((c) => coderIn(item, c.coderId));
    const draft = draftFor(item);
    const idx = data.items.indexOf(item);
    const prev = data.items[idx - 1];
    const ctx = prev && prev.taskCode === item.taskCode ? `<div class="cw-ctx">직전 ${prev.role === "user" ? "참가자" : "AI"}: ${esc(prev.content.length > 140 ? `${prev.content.slice(0, 140)}…` : prev.content)}</div>` : "";
    const rows = decisionLabels(item)
      .map((l) => {
        const vals = coders.map((c) => Boolean(c.counts[l.id]));
        const differ = vals.some((v) => v !== vals[0]);
        const on = Boolean(draft.counts[l.id]);
        const row = `<tr class="${differ ? "differ" : ""}"><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td>${vals.map((v) => `<td class="num">${v ? "○" : "<span class=\"muted\">–</span>"}</td>`).join("")}<td><label class="cw-check${on ? " on" : ""}" style="--label-color:${l.color}"><input type="checkbox" data-pick="${esc(l.id)}"${on ? " checked" : ""}${ro ? " disabled" : ""} aria-label="${esc(l.name)} 최종 포함" /></label></td></tr>`;
        if (l.id !== inquiryLabel()) return row;
        // 순종 아래: '의견 탐색/질문만'인지 (의견탐색 제외 분석에서 이 메시지의 순종을 뺄지)
        const inq = coders.map((c) => c.inquiryOnly);
        const inqDiffer = inq.every((v) => v != null) && inq.some((v) => v !== inq[0]);
        const inqOn = on && draft.inquiryOnly;
        return `${row}<tr class="sub-row${inqDiffer ? " differ" : ""}"><td title="이 메시지의 순종이 모두 상대의 의견·판단 근거를 묻는 질문이면 체크">└ ${INQUIRY_NAME}만</td>${inq.map((v) => `<td class="num">${inquiryMark(v)}</td>`).join("")}<td><label class="cw-check${inqOn ? " on" : ""}" style="--label-color:#7c3aed"><input type="checkbox" data-pick-inquiry${inqOn ? " checked" : ""}${ro || !on ? " disabled" : ""} aria-label="${INQUIRY_NAME}만" /></label></td></tr>`;
      })
      .join("");
    const notes = coders
      .map((c, i) => {
        const mine = isMe(c.coderId);
        const extras = c.labels
          .filter((l) => l.boundary || l.inquiry || l.memos?.length)
          .map((l) => `<div class="small">${esc(labelById(l.labelId).name)}${l.inquiry ? ` <span class="pill inquiry">${INQUIRY_NAME}${l.inquiry < l.count ? ` ${l.inquiry}/${l.count}` : ""}</span>` : ""}${l.boundary ? ` <span class="pill none">경계</span>` : ""}${l.memos?.length ? ` 메모: ${l.memos.map(esc).join(" / ")}` : ""}</div>`)
          .join("");
        const body = mine
          ? `<textarea data-note="${item.messageId}" maxlength="2000" placeholder="이렇게 코딩한 근거. 칸을 벗어나면 저장됩니다.">${esc(c.rationale)}</textarea>`
          : c.rationale
            ? `<p class="note-text">${esc(c.rationale)}</p>`
            : `<p class="muted small">근거를 적지 않았습니다.</p>`;
        return `<div class="cw-note"><div class="n"><i style="background:${LANE_COLORS[i]}"></i>${esc(coderName(c.coderId, lanes[i].name))}${mine ? " (나)" : ""}</div>${body}${extras}</div>`;
      })
      .join("");
    const k = KIND[item.kind];
    const decided = item.decision
      ? `<p class="muted small">${esc(coderName(item.decision.decidedBy, item.decision.decidedByName))} · ${esc(shortKst(item.decision.decidedAt))} 결정</p>`
      : item.agreed
        ? `<p class="muted small">두 코더가 일치해 이 값이 그대로 최종 값입니다. 논의 후 바꾸려면 최종 범주를 고치고 근거를 적어 저장하세요.</p>`
        : "";
    const buttons = ro
      ? ""
      : `<div class="cw-foot">${item.decision ? `<button class="btn small" type="button" data-clear>결정 취소 (원래 값으로)</button>` : "<span></span>"}<button class="btn primary" type="button" data-decide>${item.decision ? "수정 저장" : "저장"}하고 다음 ↓</button></div>`;
    return `${head}<div class="cw-side-body">
      <div class="sec"><h3>${esc(whereText(item))} <span class="pill ${k.cls}">${k.text}</span></h3>${ctx}</div>
      ${ro ? `<p class="muted small">관리자는 보기만 할 수 있습니다. 근거와 최종 결정은 코더가 저장합니다.</p>` : ""}
      <div class="sec"><h3>범주별 비교와 최종 범주 (메시지 단위: 있음/없음)</h3>
        <table class="cw-table"><thead><tr><th>범주</th>${lanes.map((c, i) => `<th style="color:${LANE_COLORS[i]}">${esc(coderName(c.coderId, c.name))}</th>`).join("")}<th>최종</th></tr></thead><tbody>${rows}</tbody></table>
        ${ro ? "" : `<div class="cw-copy">${lanes.map((c, i) => `<button class="btn small" type="button" data-copy="${i}">${esc(coderName(c.coderId, c.name))} 값으로</button>`).join("")}</div>`}
      </div>
      <div class="sec"><h3>각자의 근거</h3>${notes}</div>
      <div class="sec"><h3>최종 근거</h3>
        <textarea data-final maxlength="2000" placeholder="논의한 내용과 최종 판단 근거"${ro ? " disabled" : ""}>${esc(draft.rationale)}</textarea>
        ${decided}${buttons}
        <p class="muted small">모두 0이면 '해당 없음'으로 결정됩니다. '${INQUIRY_NAME}만'은 순종을 골랐을 때만 정할 수 있습니다.</p>
      </div>
      <div class="sec"><h3>수정 이력${item.history?.length ? ` (${item.history.length})` : ""}</h3>${historyHtml(item)}</div>
      ${scores}
    </div>`;
  }

  // 이전/다음 불일치 (현재 과제 필터 안에서)
  function navTargets() {
    const items = state.consensus.items.filter((i) => !cw.task || i.taskCode === cw.task);
    const idx = items.findIndex((i) => i.messageId === cw.selected);
    const before = items.slice(0, Math.max(idx, 0)).reverse();
    const after = idx < 0 ? items : items.slice(idx + 1);
    return { prev: before.find((i) => !i.agreed)?.messageId ?? null, next: after.find((i) => !i.agreed)?.messageId ?? null, nextPending: after.find((i) => i.kind === "pending")?.messageId ?? null };
  }

  function renderConsensus() {
    $("#cwSubbar").innerHTML = subbarHtml();
    $("#cwConv").innerHTML = convHtml();
    $("#cwSide").innerHTML = sideHtml();
  }
  function renderSide() {
    const side = $("#cwSide");
    const top = side.scrollTop;
    side.innerHTML = sideHtml();
    side.scrollTop = top;
  }
  function select(messageId, { scroll = false } = {}) {
    cw.selected = messageId;
    $$("#cwConv .cw-row.selected").forEach((r) => r.classList.remove("selected"));
    $(`#cwConv .cw-row[data-row="${messageId}"]`)?.classList.add("selected");
    $("#cwSide").innerHTML = sideHtml();
    $("#cwSide").scrollTop = 0;
    if (scroll) scrollToSelected();
  }
  function scrollToSelected(block = "nearest") {
    $(`#cwConv .cw-row[data-row="${cw.selected}"]`)?.scrollIntoView({ block, behavior: block === "center" ? "auto" : "smooth" });
  }
  function saveDraft() {
    const item = state.consensus?.items.find((i) => i.messageId === cw.selected);
    if (!item) return null;
    const draft = draftFor(item);
    cw.drafts.set(item.messageId, draft);
    return draft;
  }

  $("#cwSubbar").addEventListener("click", (e) => {
    if (e.target.closest("[data-cw-back]")) return closeConsensus();
    const view = e.target.closest("[data-cw-view]");
    const task = e.target.closest("[data-cw-task]");
    if (!view && !task) return;
    if (view) cw.view = view.dataset.cwView;
    if (task) cw.task = task.dataset.cwTask;
    renderConsensus();
    scrollToSelected("center");
  });

  $("#cwConv").addEventListener("click", (e) => {
    if (String(getSelection?.() ?? "").length) return; // 글자를 고르는 중이면 선택을 바꾸지 않습니다
    const row = e.target.closest(".cw-row");
    if (row) select(Number(row.dataset.row));
  });

  $("#cwSide").addEventListener("input", (e) => {
    if (e.target.matches("textarea[data-final]")) {
      const draft = saveDraft();
      if (draft) draft.rationale = e.target.value;
    }
  });
  $("#cwSide").addEventListener("change", async (e) => {
    const note = e.target.closest("textarea[data-note]");
    if (!note || !state.consensus) return;
    const messageId = Number(note.dataset.note);
    try {
      await api("saveConsensusNote", { code: state.consensus.code, messageId, rationale: note.value });
      const me = state.consensus.items.find((i) => i.messageId === messageId)?.coders.find((c) => isMe(c.coderId));
      if (me) me.rationale = note.value;
      toast("근거를 저장했습니다.");
    } catch (error) {
      toast(`근거를 저장하지 못했습니다: ${error.message}`);
    }
  });
  $("#cwSide").addEventListener("click", async (e) => {
    const data = state.consensus;
    if (!data) return;
    const nav = e.target.closest("[data-nav]");
    if (nav) {
      const target = navTargets()[nav.dataset.nav];
      if (target != null) {
        if (!visibleItems().some((i) => i.messageId === target)) {
          cw.view = "all";
          renderConsensus();
        }
        select(target, { scroll: true });
      }
      return;
    }
    const item = data.items.find((i) => i.messageId === cw.selected);
    if (!item) return;
    const pickInquiry = e.target.closest("input[data-pick-inquiry]");
    if (pickInquiry) {
      saveDraft().inquiryOnly = pickInquiry.checked;
      pickInquiry.closest(".cw-check").classList.toggle("on", pickInquiry.checked);
      return;
    }
    const pick = e.target.closest("input[data-pick]");
    if (pick) {
      const draft = saveDraft();
      if (pick.checked) draft.counts[pick.dataset.pick] = 1;
      else delete draft.counts[pick.dataset.pick];
      pick.closest(".cw-check").classList.toggle("on", pick.checked);
      if (pick.dataset.pick === inquiryLabel()) renderSide(); // 의견탐색 칸 켜고 끄기
      return;
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const draft = saveDraft();
      const source = coderIn(item, laneCoders()[Number(copy.dataset.copy)].coderId);
      draft.counts = { ...source.counts };
      draft.inquiryOnly = Boolean(source.inquiryOnly);
      renderSide();
      return;
    }
    const decide = e.target.closest("[data-decide]");
    const clear = e.target.closest("[data-clear]");
    if (!decide && !clear) return;
    const button = decide || clear;
    const code = data.code;
    const messageId = item.messageId;
    if (decide) {
      const draft = draftFor(item);
      const rationale = $("#cwSide textarea[data-final]").value.trim();
      if (!rationale) {
        toast("최종 근거를 적어 주세요.");
        $("#cwSide textarea[data-final]").focus();
        return;
      }
      const counts = Object.fromEntries(Object.entries(draft.counts).filter(([, n]) => n > 0));
      const inquiryOnly = Boolean(counts[inquiryLabel()] && draft.inquiryOnly);
      button.disabled = true;
      try {
        const next = navTargets().nextPending ?? navTargets().next;
        const fresh = await api("saveConsensusDecision", { code, messageId, counts, inquiryOnly, rationale });
        cw.drafts.delete(messageId);
        state.consensus = fresh;
        toast(`최종 결정: ${countsText(counts, inquiryOnly)}`);
        if (next != null && !visibleItems().some((i) => i.messageId === next)) cw.view = "all";
        if (next != null) cw.selected = next;
        renderConsensus();
        scrollToSelected();
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
      return;
    }
    const back = item.agreed ? "두 코더가 일치했던 원래 값으로 돌아갑니다." : "이 메시지는 다시 미합의가 되고 최종 점수에서 빠집니다.";
    if (!confirm(`이 메시지의 최종 결정을 취소할까요? ${back}`)) return;
    button.disabled = true;
    try {
      const fresh = await api("clearConsensusDecision", { code, messageId });
      cw.drafts.delete(messageId);
      state.consensus = fresh;
      renderConsensus();
      toast("최종 결정을 취소했습니다.");
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
  });


  /* ---------------- 최종 코딩 ---------------- */
  // 메시지별 최종 범주와 근거를 모아 봅니다. 기본은 합의·수정한 메시지(근거가 있는 것)만.
  const fin = { data: null };
  const kindPill = (kind) => `<span class="pill ${KIND[kind].cls}">${KIND[kind].text}</span>`;
  const labelChips = (counts, inquiryOnly = false) => {
    const ids = Object.keys(counts ?? {}).filter((id) => counts[id]);
    return ids.length
      ? ids
          .map((id) => `<span class="cw-tag" style="--label-color:${labelById(id).color}">${esc(labelById(id).name)}${id === inquiryLabel() && inquiryOnly ? ` <small class="inq" title="순종이 모두 ${INQUIRY_NAME} — 의견탐색 제외 분석에서는 빠집니다">의견탐색</small>` : ""}</span>`)
          .join(" ")
      : `<span class="muted small">해당 없음</span>`;
  };

  async function loadFinals() {
    $("#finalsRows").innerHTML = `<tr><td colspan="8" class="muted">불러오는 중…</td></tr>`;
    try {
      const data = await api("finals");
      fin.data = data;
      state.labels = data.labels;
      const code = $("#finalsCode");
      const keep = code.value;
      code.innerHTML = `<option value="">전체 참가자 (${data.codes.length}명)</option>${data.codes.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}`;
      if (data.codes.includes(keep)) code.value = keep;
      const label = $("#finalsLabel");
      const keepLabel = label.value;
      label.innerHTML = `<option value="">전체 범주</option>${data.labels.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("")}`;
      label.value = keepLabel;
      renderFinals();
    } catch (error) {
      $("#finalsRows").innerHTML = `<tr><td colspan="8" class="form-error">최종 코딩을 불러오지 못했습니다: ${esc(error.message)}</td></tr>`;
      toast(`최종 코딩을 불러오지 못했습니다: ${error.message}`);
    }
  }

  function renderFinals() {
    const data = fin.data;
    if (!data) return;
    const code = $("#finalsCode").value;
    const task = $("#finalsTask").value;
    const kind = $("#finalsKind").value;
    const label = $("#finalsLabel").value;
    const q = $("#finalsSearch").value.trim().toLowerCase();
    const scoped = data.rows.filter((r) => (!code || r.code === code) && (!task || r.taskCode === task));
    const rows = scoped.filter((r) => {
      if (kind === "decided" ? !r.decision : kind && r.kind !== kind) return false;
      if (label && !r.finalCounts?.[label]) return false;
      if (q && !`${r.content}\n${r.decision?.rationale ?? ""}\n${r.coders.map((c) => c.rationale).join("\n")}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const n = (k) => scoped.filter((r) => r.kind === k).length;
    $("#finalsStats").innerHTML = `<div class="stat"><span>메시지</span><strong>${scoped.length}</strong></div>
      <div class="stat"><span>일치</span><strong>${n("agreed")}</strong></div>
      <div class="stat"><span>불일치→합의</span><strong>${n("resolved")}</strong></div>
      <div class="stat"><span>일치→수정</span><strong>${n("modified")}</strong></div>
      <div class="stat"><span>미합의</span><strong>${n("pending")}</strong></div>`;
    $("#finalsScores").innerHTML = code ? finalsScoreTable(scoped) : "";
    const name = (id) => esc(coderName(id, data.coderNames[id]));
    $("#finalsRows").innerHTML = rows.length
      ? rows
          .map((r) => {
            const where = `${esc(TASK_NAMES[r.taskCode] ?? r.taskCode)}<br>${r.opening ? "첫 메시지" : `${r.turn}턴`} · ${r.role === "user" ? "참가자" : "AI"}`;
            const coders = r.coders.map((c) => `<div class="fin-coder"><b>${name(c.coderId)}</b> ${labelChips(c.counts, c.inquiryOnly)}${c.rationale ? `<div class="muted small">${esc(c.rationale)}</div>` : ""}</div>`).join("");
            const why = r.decision ? esc(r.decision.rationale) : r.kind === "agreed" ? `<span class="muted small">두 코더 일치 (근거 없음)</span>` : `<span class="muted small">아직 합의하지 않음</span>`;
            const who = r.decision ? `${esc(coderName(r.decision.decidedBy, r.decision.decidedByName))}<br><span class="muted small">${esc(shortKst(r.decision.decidedAt))}</span>` : "";
            const hist = r.history?.length ? `<details class="fin-hist"><summary>이력 ${r.history.length}</summary>${historyHtml(r)}</details>` : "";
            return `<tr class="fin-row ${r.kind}">
              <td><strong>${esc(r.code)}</strong></td>
              <td class="small">${where}</td>
              <td><div class="fin-text" title="눌러서 펼치기">${esc(r.content)}</div></td>
              <td>${coders}</td>
              <td>${r.finalCounts ? labelChips(r.finalCounts, r.finalInquiryOnly) : `<span class="muted small">-</span>`}</td>
              <td>${kindPill(r.kind)}</td>
              <td class="fin-why">${why}${hist}</td>
              <td class="small">${who}<br><a class="btn small" href="#consensus/${esc(r.code)}/${r.messageId}">합의 화면</a></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="8" class="muted">${data.rows.length ? "조건에 맞는 메시지가 없습니다." : "아직 두 코더가 모두 완료한 참가자가 없습니다."}</td></tr>`;
    $("#finalsCount").textContent = `${rows.length}개 메시지`;
  }

  function finalsScoreTable(rows) {
    const score = { user: {}, ai: {} };
    for (const r of rows) {
      const side = score[r.role === "user" ? "user" : "ai"];
      for (const [id, v] of Object.entries(r.finalCounts ?? {})) if (v) side[id] = (side[id] ?? 0) + 1;
      if (r.finalCountsExInquiry?.[inquiryLabel()]) side[exInquiryId()] = (side[exInquiryId()] ?? 0) + 1;
    }
    const pending = rows.filter((r) => r.kind === "pending").length;
    // 순종 바로 뒤에 '순종 (의견탐색 제외)' 열
    const used = state.labels
      .filter((l) => l.active || score.user[l.id] || score.ai[l.id])
      .flatMap((l) => (l.id === inquiryLabel() ? [l, { id: exInquiryId(), name: `${l.name} (의견탐색 제외)`, color: l.color, ex: true }] : [l]));
    return `<table class="grid fin-score"><thead><tr><th>최종 점수</th>${used.map((l) => `<th${l.ex ? ` class="muted"` : ""}><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</th>`).join("")}</tr></thead><tbody>
      <tr><td>참가자 발화</td>${used.map((l) => `<td class="num">${score.user[l.id] ?? 0}</td>`).join("")}</tr>
      <tr><td>AI 발화</td>${used.map((l) => `<td class="num">${score.ai[l.id] ?? 0}</td>`).join("")}</tr></tbody></table>
      <p class="muted small">범주가 붙은 메시지 수입니다.${pending ? ` 미합의 메시지 ${pending}개는 빠져 있습니다.` : ""}</p>`;
  }

  ["#finalsCode", "#finalsTask", "#finalsKind", "#finalsLabel"].forEach((sel) => $(sel).addEventListener("change", renderFinals));
  $("#finalsSearch").addEventListener("input", renderFinals);
  $("#finalsRows").addEventListener("click", (e) => {
    const text = e.target.closest(".fin-text");
    if (text) text.classList.toggle("open");
  });

  /* ---------------- 시작 ---------------- */
  const coderToken = store.get(CODER_TOKEN);
  const adminToken = store.get(ADMIN_TOKEN);
  if (coderToken) {
    state.token = coderToken;
    api("participants")
      .then(() => {
        let coderId = "";
        try {
          coderId = JSON.parse(atob(coderToken.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).coderId;
        } catch {}
        start("coder", coderToken, { id: coderId, name: store.get(CODER_NAME) });
      })
      .catch(() => {});
  } else if (adminToken && /admin/.test(location.search)) {
    start("admin", adminToken);
  } else logout();
})();
