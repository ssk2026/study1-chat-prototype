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
      state.labels = (await api("labels")).labels;
    } catch (error) {
      toast(error.message);
    }
    route();
  }

  /* ---------------- 화면 전환 ---------------- */
  function route() {
    let view = (location.hash || "").slice(1) || (state.role === "admin" ? "compare" : "code");
    if (state.role === "admin" && (view === "code" || view === "review")) view = "compare";
    if (!["code", "review", "codebook", "compare", "consensus"].includes(view)) view = "code";
    $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
    $$(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
    if (view === "code") loadParticipants();
    if (view === "review") loadReview();
    if (view === "codebook") renderCodebook();
    if (view === "compare") loadSummary();
    if (view === "consensus") loadConsensusList();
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
      html += `<mark data-ids="${covering.map((c) => c.id).join(" ")}" class="${covering.length > 1 ? "multi" : ""}${focused ? " focus" : ""}${covering.some((c) => c.boundary) ? " boundary" : ""}" style="--label-color:${labelById(top.label_id).color}" title="${esc(names)}${covering.some((c) => c.boundary) ? " · 경계" : ""}">${piece}</mark>`;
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
    const counts = { participant: {}, ai: {} };
    for (const c of state.current.codings) counts[c.speaker][c.label_id] = (counts[c.speaker][c.label_id] ?? 0) + 1;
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
              <td><label class="small"><input type="checkbox" data-boundary-check="${c.id}"${c.boundary ? " checked" : ""} ${locked ? "disabled" : ""} /> 경계</label></td>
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
    try {
      if (flag) await api("updateCoding", { id: Number(flag.dataset.boundaryCheck), boundary: flag.checked });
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
      const [{ results, totals = [] }, { participants }] = await Promise.all([api("summary", { task }), api("participants")]);
      $("#compareTaskNote").textContent = `${task ? TASK_NAMES[task] : "과제 1 + 과제 2"}의 메시지만으로 계산합니다. '합계'는 참가자를 모두 합친 칸으로 계산한 값입니다(참가자별 kappa의 평균이 아님).`;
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
      const waiting = state.role === "coder" ? participants.filter((p) => p.myCompleted && p.completedCount < 2).map((p) => p.code) : [];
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
        return `<tr><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td><td class="num">${a.participant[l.id]}</td><td class="num">${b.participant[l.id]}</td><td class="num">${a.ai[l.id]}</td><td class="num">${b.ai[l.id]}</td><td class="num">${per.both ?? 0}</td><td class="num">${per.aOnly ?? 0}</td><td class="num">${per.bOnly ?? 0}</td><td class="num" title="${(per.both ?? 0) + (per.aOnly ?? 0) + (per.bOnly ?? 0) ? "" : "두 코더 모두 이 범주를 쓰지 않아 kappa를 계산할 수 없음"}">${(per.both ?? 0) + (per.aOnly ?? 0) + (per.bOnly ?? 0) ? num(per.kappa) : "-"}</td></tr>`;
      })
      .join("")}</tbody></table>`;
  }
  function tagList(items) {
    if (!items.length) return `<span class="muted">레이블 없음</span>`;
    return items
      .map((x) => {
        const l = labelById(x.labelId);
        const extra = `${x.boundary ? ` <span class="pill none">경계</span>` : ""}${x.memos?.length ? `<small class="tag-memo">메모: ${x.memos.map(esc).join(" / ")}</small>` : ""}`;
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
  // 메시지 단위로 합의합니다. 각 코더는 자기 근거만 고치고, 최종 결정은 둘 중 누구나 저장할 수 있습니다.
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
      else if (state.consensus && byCode.has(state.consensus.code)) showConsensus(state.consensus.code, { scroll: false });
    } catch (error) {
      toast(`합의 목록을 불러오지 못했습니다: ${error.message}`);
    }
  }
  $("#consensusRows").addEventListener("click", (e) => {
    const button = e.target.closest("[data-consensus]");
    if (button) showConsensus(button.dataset.consensus);
  });

  const isReadOnly = () => state.role !== "coder";
  const isMe = (coderId) => state.role === "coder" && String(state.coder?.id) === String(coderId);

  async function showConsensus(code, { scroll = true } = {}) {
    const box = $("#consensusDetail");
    box.innerHTML = `<p class="muted">불러오는 중…</p>`;
    try {
      const data = await api("consensus", { code });
      if (!data.ready) {
        state.consensus = null;
        box.innerHTML = `<p class="muted">${esc(data.message)}</p>`;
        return;
      }
      state.labels = data.labels;
      state.consensus = data;
      renderConsensus();
      if (scroll) box.scrollIntoView({ block: "start", behavior: "smooth" });
    } catch (error) {
      box.innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
    }
  }

  function consensusProgress(data) {
    const { disagreed, decided, pending } = data.progress;
    return `<div class="stat"><span>불일치 메시지</span><strong>${disagreed}</strong></div>
      <div class="stat"><span>합의 완료</span><strong>${decided}</strong></div>
      <div class="stat"><span>남은 메시지</span><strong>${pending}</strong></div>`;
  }
  function finalScoreTable(data) {
    const used = data.labels.filter((l) => l.active || data.finalScores.participant[l.id] || data.finalScores.ai[l.id]);
    return `<table class="grid"><thead><tr><th>범주</th><th>참가자 발화</th><th>AI 발화</th></tr></thead><tbody>${used
      .map((l) => `<tr><td><span class="dot" style="--label-color:${l.color}"></span>${esc(l.name)}</td><td class="num">${data.finalScores.participant[l.id] ?? 0}</td><td class="num">${data.finalScores.ai[l.id] ?? 0}</td></tr>`)
      .join("")}</tbody></table>
      <p class="muted small">메시지마다 범주별 개수(문장 수)를 더한 값입니다. 아직 합의하지 않은 메시지(${data.progress.pending}개)는 빠져 있습니다.</p>`;
  }

  function decisionLabels(item) {
    // 사용 중인 범주 + 이 메시지에서 코더가 쓴 범주 + 이미 결정된 범주 (기준표 순서)
    const used = new Set([...item.coders.flatMap((c) => c.labels.map((l) => l.labelId)), ...(item.decision?.labels ?? [])]);
    return state.labels.filter((l) => l.active || used.has(l.id));
  }
  function consensusCard(item) {
    const ro = isReadOnly();
    const status = `${item.countOnly ? `<span class="pill none">개수 차이</span> ` : ""}${item.status === "decided" ? `<span class="pill done">합의 완료</span>` : `<span class="pill active">미합의</span>`}`;
    const where = [TASK_NAMES[item.taskCode] ?? "", item.turn != null ? `${item.turn}턴` : "", item.role === "user" ? "참가자 발화" : item.opening ? "AI 첫 메시지" : "AI 발화"].filter(Boolean).join(" · ");
    const coders = item.coders
      .map((c) => {
        const mine = isMe(c.coderId);
        const note = mine
          ? `<textarea data-note="${item.messageId}" maxlength="2000" placeholder="이렇게 코딩한 근거를 적어 주세요. 칸을 벗어나면 저장됩니다.">${esc(c.rationale)}</textarea>`
          : c.rationale
            ? `<p class="note-text">${esc(c.rationale)}</p>`
            : `<p class="muted small">아직 근거를 적지 않았습니다.</p>`;
        return `<div class="col${mine ? " me" : ""}"><strong>${esc(coderName(c.coderId, c.name))}${mine ? " (나)" : ""}</strong>${tagList(c.labels)}<div class="note"><span>근거</span>${note}</div></div>`;
      })
      .join("");
    const chosen = item.decision?.counts ?? {};
    const checks = decisionLabels(item)
      .map(
        (l) =>
          `<label class="check${chosen[l.id] ? " on" : ""}" style="--label-color:${l.color}"><span class="dot"></span>${esc(l.name)}<input type="number" min="0" max="50" step="1" inputmode="numeric" data-count="${esc(l.id)}" value="${chosen[l.id] ?? 0}" aria-label="${esc(l.name)} 개수"${ro ? " disabled" : ""} /></label>`,
      )
      .join("");
    const decided = item.decision
      ? `<span class="muted small">${esc(coderName(item.decision.decidedBy, item.decision.decidedByName))} · ${esc(shortKst(item.decision.decidedAt))} 결정</span>`
      : `<span class="muted small">아직 결정하지 않았습니다.</span>`;
    const buttons = ro
      ? ""
      : `${item.decision ? `<button class="btn small" type="button" data-clear="${item.messageId}">결정 취소</button>` : ""}<button class="btn small primary" type="button" data-decide="${item.messageId}">${item.decision ? "결정 수정" : "최종 결정 저장"}</button>`;
    return `<article class="cons-card ${item.status}" data-msg="${item.messageId}">
      <div class="cons-meta"><span class="muted small">${esc(where)}</span>${status}</div>
      <div class="text">${esc(item.content)}</div>
      <div class="cols">${coders}</div>
      <div class="decision">
        <strong>최종 결정</strong>
        <div class="checks">${checks}</div>
        <p class="muted small">이 메시지에서 범주마다 몇 문장(개)인지 적으세요. 모두 0이면 '해당 없음'으로 결정됩니다.</p>
        <label class="field"><span>최종 근거</span><textarea data-final maxlength="2000" placeholder="논의한 내용과 최종 판단 근거"${ro ? " disabled" : ""}>${esc(item.decision?.rationale ?? "")}</textarea></label>
        <div class="foot">${decided}${buttons}</div>
      </div>
    </article>`;
  }
  function renderConsensus() {
    const data = state.consensus;
    const box = $("#consensusDetail");
    const onlyPending = state.consensusOnlyPending ?? false;
    const items = data.items.filter((i) => !onlyPending || i.status === "pending");
    box.innerHTML = `<div class="compare-detail">
      <div class="detail-head"><h2>${esc(data.code)} · ${data.coders.map((c) => esc(coderName(c.coderId, c.name))).join(" · ")}</h2>
        <label class="filter"><input type="checkbox" id="consensusOnlyPending"${onlyPending ? " checked" : ""} /> 남은 것만 보기</label></div>
      ${isReadOnly() ? `<p class="muted small">관리자는 보기만 할 수 있습니다. 근거와 최종 결정은 코더가 저장합니다.</p>` : ""}
      <div class="stat-row" id="consensusProgress">${consensusProgress(data)}</div>
      <h2>최종 점수</h2>
      <div id="consensusScores">${finalScoreTable(data)}</div>
      <h2>메시지 (${items.length})</h2>
      <div class="cons-list">${items.length ? items.map(consensusCard).join("") : `<p class="muted">${data.items.length ? "남은 메시지가 없습니다. 모두 합의했습니다." : "불일치한 메시지가 없습니다."}</p>`}</div>
    </div>`;
  }
  function refreshConsensus(data, messageId) {
    state.consensus = data;
    $("#consensusProgress").innerHTML = consensusProgress(data);
    $("#consensusScores").innerHTML = finalScoreTable(data);
    const item = data.items.find((i) => i.messageId === messageId);
    const card = $(`.cons-card[data-msg="${messageId}"]`);
    if (item && card) {
      // 다른 카드에 적고 있던 내용은 그대로 두고, 바뀐 카드만 다시 그립니다. 내 근거는 입력 중인 값을 유지합니다.
      const draft = card.querySelector("textarea[data-note]")?.value;
      card.outerHTML = consensusCard(item);
      const fresh = $(`.cons-card[data-msg="${messageId}"] textarea[data-note]`);
      if (fresh && draft != null) fresh.value = draft;
    } else card?.remove();
  }

  $("#consensusDetail").addEventListener("input", (e) => {
    const input = e.target.closest("input[data-count]");
    if (input) input.closest(".check").classList.toggle("on", Number(input.value) > 0);
  });
  $("#consensusDetail").addEventListener("change", async (e) => {
    if (e.target.id === "consensusOnlyPending") {
      state.consensusOnlyPending = e.target.checked;
      renderConsensus();
      return;
    }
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
  $("#consensusDetail").addEventListener("click", async (e) => {
    const decide = e.target.closest("[data-decide]");
    const clear = e.target.closest("[data-clear]");
    if (!(decide || clear) || !state.consensus) return;
    const button = decide || clear;
    const card = button.closest(".cons-card");
    const messageId = Number(card.dataset.msg);
    const code = state.consensus.code;
    if (decide) {
      const counts = {};
      for (const input of $$(".checks input[data-count]", card)) {
        const n = Number(input.value || 0);
        if (!Number.isInteger(n) || n < 0 || n > 50) {
          toast("개수는 0~50 사이 정수로 적어 주세요.");
          input.focus();
          return;
        }
        if (n) counts[input.dataset.count] = n;
      }
      const labels = Object.keys(counts);
      const rationale = card.querySelector("textarea[data-final]").value.trim();
      if (!rationale) {
        toast("최종 근거를 적어 주세요.");
        card.querySelector("textarea[data-final]").focus();
        return;
      }
      button.disabled = true;
      try {
        const data = await api("saveConsensusDecision", { code, messageId, counts, rationale });
        refreshConsensus(data, messageId);
        toast(labels.length ? `최종 결정: ${labels.map((id) => `${labelById(id).name}×${counts[id]}`).join(", ")}` : "최종 결정: 해당 없음");
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
      return;
    }
    if (!confirm("이 메시지의 최종 결정을 취소할까요? 최종 점수에서 빠집니다.")) return;
    button.disabled = true;
    try {
      const data = await api("clearConsensusDecision", { code, messageId });
      refreshConsensus(data, messageId);
      toast("최종 결정을 취소했습니다.");
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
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
