(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const PLAN_LABELS = { "1-2": "과제 1 → 과제 2", "2-1": "과제 2 → 과제 1", 1: "과제 1만", 2: "과제 2만" };
  const TASK_NAMES = { TASK_1_DESERT: "과제 1 (사막 생존)", TASK_2_CONFLICT: "과제 2 (자율주행 딜레마)" };
  // agree/disagree: 자율주행 주제, man/woman/equal: 이전 반려견 주제 기록
  const CHOICE_LABELS = { agree: "그렇다", disagree: "아니다", man: "남자 A", woman: "여자 B", equal: "비슷함" };
  const TOKEN_KEY = "study1.adminToken";
  const STAT_ORDER = ["전체", "시작 전", "동의함 · 과제 시작 전", "진행 중", "과제 완료 · 설문 전", "사후 설문 완료"];
  const SOURCE_LABELS = { server: "서버", client: "참가자 화면" };
  const SURVEY_SOURCES = { google_form: "구글 폼", admin: "관리자 표시" };

  const state = { participants: [], selected: new Set(), token: readToken() };

  /* ---------- 공통 ---------- */
  function readToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  }
  function writeToken(token) {
    state.token = token;
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {}
  }
  const esc = (v) =>
    String(v ?? "").replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);
  const kstFormat = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const kst = (iso) => (iso ? kstFormat.format(new Date(iso)) : "");
  const shortKst = (iso) => (iso ? kst(iso).slice(5, 16) : "-");
  const minutes = (sec) => (sec == null ? "" : Math.round((sec / 60) * 10) / 10);
  const duration = (sec) => (sec == null ? "" : `${Math.floor(sec / 60)}분 ${String(sec % 60).padStart(2, "0")}초`);
  let toastTimer;
  function toast(message) {
    const el = $("#toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
  }

  async function api(action, payload = {}) {
    const response = await fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && action !== "login") {
      showLogin(data.error || "다시 로그인해 주세요.");
      throw new Error(data.error || "로그인이 필요합니다.");
    }
    if (!response.ok) throw new Error(data.error || `요청 실패 (${response.status})`);
    return data;
  }

  /* ---------- 로그인 ---------- */
  function showLogin(message = "") {
    writeToken("");
    $("#appView").hidden = true;
    closeDrawer();
    $("#loginView").hidden = false;
    $("#loginError").textContent = message;
    $("#loginError").hidden = !message;
    $("#adminPassword").value = "";
    $("#adminPassword").focus();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("#loginSubmit");
    button.disabled = true;
    $("#loginError").hidden = true;
    try {
      const { token } = await api("login", { password: $("#adminPassword").value });
      writeToken(token);
      enterApp();
    } catch (error) {
      $("#loginError").textContent = error.message;
      $("#loginError").hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  $("#logoutBtn").addEventListener("click", () => showLogin());

  /* ---------- 목록 ---------- */
  function fillPlanSelect(select, { withAll = false } = {}) {
    select.innerHTML =
      (withAll ? `<option value="">모두</option>` : "") +
      Object.entries(PLAN_LABELS)
        .map(([value, label]) => `<option value="${value}">${label}</option>`)
        .join("");
  }
  fillPlanSelect($("#planFilter"), { withAll: true });
  fillPlanSelect($("#bulkPlan"));
  fillPlanSelect($("#createPlan"));

  async function load() {
    $("#refreshBtn").disabled = true;
    try {
      const data = await api("list");
      state.participants = data.participants;
      const known = new Set(state.participants.map((p) => p.code));
      state.selected = new Set([...state.selected].filter((c) => known.has(c)));
      $("#refreshedAt").textContent = `${shortKst(data.generatedAt)} 기준`;
      render();
    } catch (error) {
      if (!$("#appView").hidden) toast(`목록을 불러오지 못했습니다: ${error.message}`);
    } finally {
      $("#refreshBtn").disabled = false;
    }
  }
  $("#refreshBtn").addEventListener("click", () => {
    load();
    loadErrors();
    if (location.hash === "#coding") {
      loadCoders();
      loadRounds();
    }
  });

  // 참가자 구분: 같은 숫자 8개 코드(예: 11111111)는 관리자 테스트 (서버의 isTestCode와 같은 규칙)
  const isTest = (p) => p.test ?? /^(\d)\1{7}$/.test(p.code);
  function inGroup(p, group = $("#groupFilter").value) {
    return group === "all" || (group === "test" ? isTest(p) : !isTest(p));
  }
  function grouped() {
    return state.participants.filter((p) => inGroup(p));
  }
  // 시작 시각: 먼저 시작한 과제 (없으면 동의 시각). 완료 시각: 배정된 과제를 모두 마친 시각.
  function startedAt(p) {
    return [p.task1.startedAt, p.task2.startedAt].filter(Boolean).sort()[0] ?? p.consentedAt ?? null;
  }
  function completedAt(p) {
    if (p.nextTask || !(p.task1.startedAt || p.task2.startedAt) || p.overall === "참여 중단") return null;
    return [p.task1.completedAt, p.task2.completedAt].filter(Boolean).sort().pop() ?? null;
  }
  function sortRows(rows) {
    const order = $("#sortOrder").value;
    if (order === "code") return rows.sort((a, b) => a.code.localeCompare(b.code));
    const timeOf = order.startsWith("completed") ? completedAt : startedAt;
    const dir = order.endsWith("asc") ? 1 : -1;
    // 시각이 없는 참가자(아직 시작·완료 전)는 항상 맨 뒤
    return rows.sort((a, b) => {
      const ta = timeOf(a), tb = timeOf(b);
      if (ta === tb) return a.code.localeCompare(b.code);
      if (!ta) return 1;
      if (!tb) return -1;
      return (ta < tb ? -1 : 1) * dir;
    });
  }

  function visible() {
    const query = $("#searchInput").value.trim();
    const status = $("#statusFilter").value;
    const plan = $("#planFilter").value;
    const errorsOnly = $("#errorFilter").checked;
    return sortRows(grouped().filter(
      (p) =>
        (!query || p.code.includes(query)) &&
        (!status || p.overall === status) &&
        (!plan || p.plan === plan) &&
        (!errorsOnly || p.errors.count > 0),
    ));
  }

  function pill(status) {
    const kind =
      {
        완료: "done",
        "사후 설문 완료": "done",
        "진행 중": "active",
        "과제 완료 · 설문 전": "active",
        "시작 전": "waiting",
        "동의함 · 과제 시작 전": "waiting",
        "참여 중단": "danger",
        "설문 이동함": "active",
        오류: "danger",
        경고: "waiting",
      }[status] || "none";
    return `<span class="pill ${kind}">${esc(status)}</span>`;
  }
  function taskCell(task) {
    if (!task.assigned) return pill("미배정");
    const detail =
      task.status === "완료"
        ? `소요 ${duration(task.durationSec)}`
        : task.status === "진행 중"
          ? `${shortKst(task.startedAt)} 시작${task.stage ? ` · ${esc(task.stage)}` : ""}`
          : `${task.order}번째 과제`;
    return `<div class="task-cell">${pill(task.status)}<small>${detail}</small></div>`;
  }

  function surveyCell(survey) {
    if (survey.completedAt)
      return `<div class="task-cell">${pill("완료")}<small>${shortKst(survey.completedAt)} · ${esc(SURVEY_SOURCES[survey.source] ?? "")}</small></div>`;
    if (survey.clickedAt) return `<div class="task-cell">${pill("설문 이동함")}<small>${shortKst(survey.clickedAt)}</small></div>`;
    return `<span class="muted">-</span>`;
  }
  function errorCell(p) {
    if (!p.errors.count) return `<span class="muted">-</span>`;
    const kind = p.errors.errorCount ? "error" : "warning";
    return `<button class="link-btn" type="button" data-detail="${esc(p.code)}" title="상세에서 오류 기록 보기"><span class="count-badge ${kind}">${p.errors.count}</span></button>`;
  }
  function renderStats() {
    const list = grouped();
    const counts = { 전체: list.length };
    for (const p of list) counts[p.overall] = (counts[p.overall] || 0) + 1;
    const current = $("#statusFilter").value || "전체";
    $("#stats").innerHTML = STAT_ORDER.map(
      (label) =>
        `<button type="button" class="stat${current === label ? " active" : ""}" data-status="${label === "전체" ? "" : esc(label)}"><span>${esc(label)}</span><strong>${counts[label] || 0}</strong></button>`,
    ).join("");
  }
  $("#stats").addEventListener("click", (e) => {
    const button = e.target.closest(".stat");
    if (!button) return;
    $("#statusFilter").value = button.dataset.status;
    render();
  });

  function renderGroupCounts() {
    const testCount = state.participants.filter(isTest).length;
    const labels = { real: `실제 참가자 (${state.participants.length - testCount})`, test: `테스트 코드 (${testCount})`, all: `모두 (${state.participants.length})` };
    for (const option of $("#groupFilter").options) option.textContent = labels[option.value];
  }
  function timeCell(p) {
    const start = startedAt(p), done = completedAt(p);
    if (!start) return `<span class="muted">-</span>`;
    return `<div class="task-cell"><span class="time">${shortKst(start)} 시작</span><small>${done ? `${shortKst(done)} 완료` : "완료 전"}</small></div>`;
  }

  function render() {
    renderGroupCounts();
    renderStats();
    const rows = visible();
    $("#rows").innerHTML = rows
      .map((p) => {
        const checked = state.selected.has(p.code);
        const planCell = p.planLocked
          ? `<span class="lock">${esc(p.planLabel)} ${p.overall === "참여 중단" ? `<small title="참여를 중단한 참가자는 배정을 바꿀 수 없습니다. '참여 재개' 후 바꿀 수 있습니다">중단됨</small>` : `<small title="과제를 시작한 참가자는 배정을 바꿀 수 없습니다">시작 후 고정</small>`}</span>`
          : `<select data-plan-code="${esc(p.code)}" aria-label="${esc(p.code)} 과제 배정">${Object.entries(PLAN_LABELS)
              .map(([v, l]) => `<option value="${v}"${v === p.plan ? " selected" : ""}>${l}</option>`)
              .join("")}</select>`;
        return `<tr class="${checked ? "selected" : ""}">
          <td class="check"><input type="checkbox" data-code="${esc(p.code)}" ${checked ? "checked" : ""} aria-label="${esc(p.code)} 선택" /></td>
          <td class="code">${esc(p.code)}${isTest(p) ? ` <span class="pill none test-tag">테스트</span>` : ""}</td>
          <td>${planCell}</td>
          <td>${pill(p.overall)}</td>
          <td>${taskCell(p.task1)}</td>
          <td>${taskCell(p.task2)}</td>
          <td>${surveyCell(p.survey)}</td>
          <td>${errorCell(p)}</td>
          <td>${timeCell(p)}</td>
          <td class="time">${shortKst(p.lastSeenAt)}</td>
          <td><button class="btn small" type="button" data-detail="${esc(p.code)}">상세</button></td>
        </tr>`;
      })
      .join("");
    const empty = $("#emptyState");
    empty.hidden = rows.length > 0;
    empty.textContent = state.participants.length
      ? $("#groupFilter").value === "test" && !grouped().length
        ? "테스트 코드(같은 숫자 8개)가 없습니다."
        : "조건에 맞는 참가자가 없습니다." : "등록된 참가자 코드가 없습니다. 아래에서 코드를 만들 수 있습니다.";
    const visibleCodes = rows.map((p) => p.code);
    const header = $("#headerCheck");
    const selectedVisible = visibleCodes.filter((c) => state.selected.has(c)).length;
    header.checked = visibleCodes.length > 0 && selectedVisible === visibleCodes.length;
    header.indeterminate = selectedVisible > 0 && selectedVisible < visibleCodes.length;
    $("#selectedCount").textContent = `${state.selected.size}명 선택`;
    $("#exportBtn").textContent = `엑셀 다운로드 (${state.selected.size}명)`;
    $("#exportBtn").disabled = state.selected.size === 0;
    $("#applyPlan").disabled = state.selected.size === 0;
    $("#withdrawBtn").disabled = state.selected.size === 0;
    $("#resumeBtn").disabled = state.selected.size === 0;
  }
  ["#searchInput", "#statusFilter", "#planFilter", "#errorFilter", "#sortOrder"].forEach((id) => $(id).addEventListener("input", render));
  // 구분을 바꾸면 다른 구분에서 골라 둔 코드는 선택에서 빼서, 테스트 기록이 엑셀에 섞이지 않게 합니다.
  $("#groupFilter").addEventListener("input", () => {
    const byCode = new Map(state.participants.map((p) => [p.code, p]));
    state.selected = new Set([...state.selected].filter((c) => byCode.has(c) && inGroup(byCode.get(c))));
    render();
  });

  /* ---------- 선택 ---------- */
  $("#rows").addEventListener("change", async (e) => {
    const box = e.target.closest("input[data-code]");
    if (box) {
      if (box.checked) state.selected.add(box.dataset.code);
      else state.selected.delete(box.dataset.code);
      render();
      return;
    }
    const planSelect = e.target.closest("select[data-plan-code]");
    if (planSelect) await changePlan([planSelect.dataset.planCode], planSelect.value);
  });
  $("#headerCheck").addEventListener("change", (e) => {
    for (const p of visible()) e.target.checked ? state.selected.add(p.code) : state.selected.delete(p.code);
    render();
  });
  $("#selectAll").addEventListener("click", () => {
    for (const p of visible()) state.selected.add(p.code);
    render();
  });
  $("#selectNone").addEventListener("click", () => {
    state.selected.clear();
    render();
  });

  /* ---------- 과제 배정 ---------- */
  async function changePlan(codes, plan) {
    try {
      const result = await api("setPlan", { codes, plan });
      const parts = [`${result.updated.length}명을 '${PLAN_LABELS[plan]}'(으)로 바꿨습니다.`];
      if (result.locked.length) parts.push(`이미 과제를 시작한 ${result.locked.length}명은 바꾸지 않았습니다.`);
      toast(parts.join(" "));
    } catch (error) {
      toast(`배정을 바꾸지 못했습니다: ${error.message}`);
    }
    await load();
  }
  $("#applyPlan").addEventListener("click", () => changePlan([...state.selected], $("#bulkPlan").value));

  /* ---------- 참여 중단 · 재개 ---------- */
  async function changeWithdrawn(withdrawn) {
    const codes = [...state.selected].sort();
    if (!codes.length) return;
    const preview = codes.slice(0, 10).join(", ") + (codes.length > 10 ? ` 외 ${codes.length - 10}명` : "");
    const question = withdrawn
      ? `선택한 ${codes.length}명의 참여를 중단할까요?\n${preview}\n\n중단하면 이 코드로 들어올 수 없고, 진행 중이던 과제도 더 이상 진행할 수 없습니다. 지금까지의 기록은 지우지 않으며, '참여 재개'로 되돌릴 수 있습니다.`
      : `선택한 ${codes.length}명의 참여를 재개할까요?\n${preview}\n\n다시 코드로 들어와 멈춘 곳부터 이어 할 수 있습니다.`;
    if (!confirm(question)) return;
    const button = $(withdrawn ? "#withdrawBtn" : "#resumeBtn");
    button.disabled = true;
    try {
      const result = await api("setWithdrawn", { codes, withdrawn });
      const parts = [`${result.updated.length}명의 참여를 ${withdrawn ? "중단" : "재개"}했습니다.`];
      if (result.unchanged.length) parts.push(`${result.unchanged.length}명은 이미 ${withdrawn ? "중단" : "참여 중"} 상태입니다.`);
      if (result.notFound.length) parts.push(`찾을 수 없는 코드 ${result.notFound.length}개.`);
      toast(parts.join(" "));
    } catch (error) {
      toast(`참여 ${withdrawn ? "중단" : "재개"}하지 못했습니다: ${error.message}`);
    }
    await load();
  }
  $("#withdrawBtn").addEventListener("click", () => changeWithdrawn(true));
  $("#resumeBtn").addEventListener("click", () => changeWithdrawn(false));

  /* ---------- 코더 관리 ---------- */
  function renderCoders(coders) {
    $("#coderRows").innerHTML = coders.length
      ? coders
          .map(
            (c) =>
              `<tr><td class="code">${esc(c.id)}</td><td>${esc(c.name ?? "")}</td><td>${c.active ? pill("완료").replace("완료", "사용 중") : pill("미배정").replace("미배정", "사용 중지")}</td><td class="time">${shortKst(c.created_at)}</td><td><button class="btn small" type="button" data-coder="${esc(c.id)}" data-name="${esc(c.name ?? "")}" data-active="${c.active ? "0" : "1"}">${c.active ? "사용 중지" : "다시 사용"}</button></td></tr>`,
          )
          .join("")
      : `<tr><td colspan="5" class="muted">등록된 코더가 없습니다.</td></tr>`;
  }
  async function loadCoders() {
    try {
      renderCoders((await api("coders")).coders);
    } catch (error) {
      toast(`코더 목록을 불러오지 못했습니다: ${error.message}`);
    }
  }

  $("#coderId").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "")));
  $("#coderForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { coders } = await api("saveCoder", { coder: { id: $("#coderId").value.trim(), name: $("#coderName").value.trim(), active: true } });
      renderCoders(coders);
      toast(`코더 ${$("#coderId").value}을(를) 등록했습니다.`);
      $("#coderId").value = "";
      $("#coderName").value = "";
    } catch (error) {
      toast(`등록하지 못했습니다: ${error.message}`);
    }
  });
  $("#coderRows").addEventListener("click", async (e) => {
    const button = e.target.closest("[data-coder]");
    if (!button) return;
    try {
      const { coders } = await api("saveCoder", { coder: { id: button.dataset.coder, name: button.dataset.name, active: button.dataset.active === "1" } });
      renderCoders(coders);
    } catch (error) {
      toast(error.message);
    }
  });

  /* ---------- 코딩 차수 ---------- */
  const rounds = { data: null };
  const roundName = (n) => `${n}차`;
  const SCOPE_NAMES = { TASK_1_DESERT: "과제 1만", TASK_2_CONFLICT: "과제 2만", ALL: "과제 1 + 과제 2" };
  function renderScope(scope) {
    if (!scope) return;
    $("#scopeSelect").value = scope;
    $("#scopeNow").textContent = `지금: ${SCOPE_NAMES[scope] ?? scope}`;
  }
  $("#scopeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const scope = $("#scopeSelect").value;
    if (!confirm(`코딩 대상을 '${SCOPE_NAMES[scope]}'(으)로 바꿀까요? 코더 화면과 일치율·합의·최종 코딩·차수 결과가 모두 이 과제 기준으로 바뀝니다.`)) return renderScope(rounds.data?.scope);
    try {
      const result = await api("setCodingScope", { scope });
      if (rounds.data) rounds.data.scope = result.scope;
      renderScope(result.scope);
      loadRounds();
      toast(`코딩 대상: ${SCOPE_NAMES[result.scope]}`);
    } catch (error) {
      toast(`코딩 대상을 바꾸지 못했습니다: ${error.message}`);
    }
  });
  function renderRounds() {
    const data = rounds.data;
    if (!data) return;
    renderScope(data.scope);
    const existing = data.rounds.map((r) => r.round);
    const next = Math.max(0, ...existing) + 1;
    const keep = Number($("#roundSelect").value) || existing[0] || 1;
    const options = [...existing, ...(existing.includes(next) ? [] : [next])];
    $("#roundSelect").innerHTML = options
      .map((n) => `<option value="${n}"${n === keep ? " selected" : ""}>${roundName(n)}${existing.includes(n) ? "" : " (새 차수)"}</option>`)
      .join("");
    const nameOf = (id) => data.coders?.[id] || `코더 ${id}`;
    $("#roundUnassigned").innerHTML = data.unassigned.length
      ? `<span class="muted small">차수가 없는 실제 참가자 ${data.unassigned.length}명${data.rounds.length ? " (코더에게 보이지 않음)" : ""} · 누르면 위에서 고른 차수에 넣습니다.</span><div class="chips">${data.unassigned
          .map((code) => `<button class="chip add" type="button" data-round-add="${esc(code)}">+ ${esc(code)}</button>`)
          .join("")}</div>`
      : `<span class="muted small">대화가 있는 실제 참가자는 모두 차수가 정해졌습니다.</span>`;
    $("#roundCards").innerHTML = data.rounds.length
      ? data.rounds
          .map((r) => {
            const done = r.codes.filter((c) => c.completedBy.length >= 2).length;
            return `<article class="round-card">
              <header><h3>${roundName(r.round)}</h3><span class="muted">${r.codes.length}명</span><span class="pill ${done && done === r.codes.length ? "done" : "active"}">두 코더 완료 ${done}/${r.codes.length}</span>
                <button class="btn small primary" type="button" data-round-report="${r.round}">${roundName(r.round)} 결과 엑셀 받기</button></header>
              <div class="chips">${r.codes
                .map(
                  (c) =>
                    `<span class="chip" title="${c.completedBy.length ? `완료: ${esc(c.completedBy.map(nameOf).join(", "))}` : "아직 완료한 코더 없음"}">${esc(c.code)} <span class="muted small">완료 ${c.completedBy.length}</span><button class="x" type="button" data-round-remove="${esc(c.code)}" data-round="${r.round}" aria-label="${esc(c.code)} 빼기">×</button></span>`,
                )
                .join("")}</div>
            </article>`;
          })
          .join("")
      : `<p class="muted small">아직 차수가 없습니다. 위에서 '1차'를 고르고 인원을 정해 추가하세요.</p>`;
  }
  async function loadRounds() {
    try {
      rounds.data = await api("codingRounds");
      renderRounds();
    } catch (error) {
      toast(`코딩 차수를 불러오지 못했습니다: ${error.message}`);
    }
  }
  async function changeRound(round, change, message) {
    try {
      rounds.data = await api("setRoundMembers", { round, ...change });
      renderRounds();
      toast(message);
    } catch (error) {
      toast(`차수를 바꾸지 못했습니다: ${error.message}`);
    }
  }
  $("#roundRandom").addEventListener("click", () => {
    const round = Number($("#roundSelect").value);
    const count = Math.max(1, Number($("#roundCount").value) || 0);
    const pool = [...(rounds.data?.unassigned ?? [])];
    if (!pool.length) return toast("차수가 없는 참가자가 없습니다.");
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, count).sort();
    changeRound(round, { add: picked }, `${roundName(round)}에 ${picked.length}명을 무작위로 넣었습니다: ${picked.join(", ")}`);
  });
  $("#roundForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const round = Number($("#roundSelect").value);
    const codes = $("#roundCodes").value.split(/[^\d]+/).filter(Boolean);
    if (!codes.length) return toast("넣을 참가자 코드를 입력하세요.");
    const elsewhere = codes.filter((code) => rounds.data?.rounds.some((r) => r.round !== round && r.codes.some((c) => c.code === code)));
    if (elsewhere.length && !confirm(`${elsewhere.join(", ")}은(는) 다른 차수에 있습니다. ${roundName(round)}로 옮길까요?`)) return;
    changeRound(round, { add: codes }, `${roundName(round)}에 ${codes.length}명을 넣었습니다.`).then(() => ($("#roundCodes").value = ""));
  });
  $("#roundUnassigned").addEventListener("click", (e) => {
    const button = e.target.closest("[data-round-add]");
    if (!button) return;
    const round = Number($("#roundSelect").value);
    changeRound(round, { add: [button.dataset.roundAdd] }, `${button.dataset.roundAdd}을(를) ${roundName(round)}에 넣었습니다.`);
  });
  $("#roundCards").addEventListener("click", async (e) => {
    const remove = e.target.closest("[data-round-remove]");
    if (remove) {
      const round = Number(remove.dataset.round);
      changeRound(round, { remove: [remove.dataset.roundRemove] }, `${remove.dataset.roundRemove}을(를) ${roundName(round)}에서 뺐습니다.`);
      return;
    }
    const report = e.target.closest("[data-round-report]");
    if (!report) return;
    const label = report.textContent;
    report.disabled = true;
    report.textContent = "엑셀 만드는 중…";
    try {
      const [XLSX, data] = await Promise.all([loadXLSX(), api("roundReport", { round: Number(report.dataset.roundReport) })]);
      downloadBook(XLSX, buildRoundWorkbook(XLSX, data), `study1_coding_${data.round}차_${kst(data.generatedAt).replace(/[-: ]/g, "").slice(0, 12)}.xlsx`);
      toast(`${roundName(data.round)} 결과를 내려받았습니다.`);
    } catch (error) {
      toast(`엑셀을 만들지 못했습니다: ${error.message}`);
    } finally {
      report.disabled = false;
      report.textContent = label;
    }
  });

  /* ---------- 코드 만들기 ---------- */
  $("#createForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const count = Number($("#createCount").value);
    try {
      const { codes } = await api("createCodes", { count, plan: $("#createPlan").value });
      $("#createResult").textContent = `${codes.length}개 만들었습니다: ${codes.slice(0, 5).join(", ")}${codes.length > 5 ? " 외" : ""}`;
      codes.forEach((c) => state.selected.add(c));
      await load();
    } catch (error) {
      $("#createResult").textContent = `만들지 못했습니다: ${error.message}`;
    }
  });

  /* ---------- 상세 ---------- */
  function closeDrawer() {
    $("#drawer").hidden = true;
    $("#scrim").hidden = true;
  }
  $("#drawerClose").addEventListener("click", closeDrawer);
  $("#scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#drawer").hidden) closeDrawer();
  });
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-detail]");
    if (button) openDetail(button.dataset.detail);
  });
  async function openDetail(code) {
    $("#drawerTitle").textContent = code;
    $("#drawerBody").innerHTML = `<p class="muted">불러오는 중…</p>`;
    $("#drawer").hidden = false;
    $("#scrim").hidden = false;
    $("#drawerClose").focus();
    try {
      const { record } = await api("detail", { code });
      $("#drawerBody").innerHTML = detailHTML(record);
    } catch (error) {
      $("#drawerBody").innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
    }
  }
  $("#drawerBody").addEventListener("click", async (e) => {
    const button = e.target.closest("[data-survey]");
    if (!button) return;
    const code = $("#drawerTitle").textContent;
    const completed = button.dataset.survey === "done";
    button.disabled = true;
    try {
      await api("setSurvey", { code, completed });
      toast(completed ? `${code}: 사후 설문·디브리핑 완료로 표시했습니다.` : `${code}: 사후 설문 완료 표시를 취소했습니다.`);
      await Promise.all([load(), openDetail(code)]);
    } catch (error) {
      toast(`저장하지 못했습니다: ${error.message}`);
      button.disabled = false;
    }
  });

  function kv(pairs) {
    return `<dl class="kv">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v === "" || v == null ? "-" : esc(v)}</dd>`).join("")}</dl>`;
  }
  function chatHTML(messages) {
    if (!messages.length) return `<p class="muted">대화 기록이 없습니다.</p>`;
    return `<div class="chat">${messages
      .map(
        (m) =>
          `<div class="bubble ${m.role === "user" ? "user" : "assistant"}"><small>${m.role === "user" ? "참가자" : "AI"} · ${esc(kst(m.created_at))}</small>${esc(m.content)}</div>`,
      )
      .join("")}</div>`;
  }
  function rankingRows(ranking) {
    if (!ranking) return [];
    const items = ranking.initial_ranking || ranking.final_ranking || ranking.ai_ranking || [];
    const pos = (list, item) => (Array.isArray(list) && list.includes(item) ? list.indexOf(item) + 1 : "");
    return items.map((item) => ({
      item,
      initial: pos(ranking.initial_ranking, item),
      ai: pos(ranking.ai_ranking, item),
      final: pos(ranking.final_ranking, item),
      reason: ranking.initial_rationales?.[item] ?? "",
    }));
  }
  function detailHTML(record) {
    const s = record.summary;
    const t1 = record.task1,
      t2 = record.task2;
    const rows = rankingRows(t1.ranking).sort((a, b) => (a.initial || 99) - (b.initial || 99));
    const op = t2.opinion;
    return `
      <section class="section"><h3>진행 현황</h3>${kv([
        ["과제 배정", s.planLabel],
        ["전체 상태", s.overall],
        ["동의 시각", kst(s.consentedAt)],
        ["과제 1", `${s.task1.status}${s.task1.startedAt ? ` · 시작 ${kst(s.task1.startedAt)}` : ""}${s.task1.completedAt ? ` · 완료 ${kst(s.task1.completedAt)} (${duration(s.task1.durationSec)})` : ""}`],
        ["과제 2", `${s.task2.status}${s.task2.startedAt ? ` · 시작 ${kst(s.task2.startedAt)}` : ""}${s.task2.completedAt ? ` · 완료 ${kst(s.task2.completedAt)} (${duration(s.task2.durationSec)})` : ""}`],
      ])}</section>
      <section class="section"><h3>사후 설문·디브리핑</h3>${kv([
        ["설문 이동", kst(s.survey.clickedAt)],
        ["완료", s.survey.completedAt ? `${kst(s.survey.completedAt)} · ${SURVEY_SOURCES[s.survey.source] ?? ""}` : "아직 완료 기록 없음"],
      ])}<div class="survey-actions">${
        s.survey.completedAt
          ? `<button class="btn small" type="button" data-survey="undo">완료 표시 취소</button>`
          : `<button class="btn small" type="button" data-survey="done">완료로 표시</button>`
      }<span class="muted small">구글 폼 제출은 자동으로 반영됩니다. 자동 반영이 안 된 경우에만 직접 표시하세요.</span></div></section>
      <section class="section"><h3>오류 기록 (${record.errors.length}건)</h3>${errorTable(record.errors, { showCode: false })}</section>
      <section class="section"><h3>과제 1 · 순위</h3>${
        rows.length
          ? `<table class="mini-table"><thead><tr><th>물품</th><th>초기</th><th>AI</th><th>최종</th><th>초기 근거</th></tr></thead><tbody>${rows
              .map((r) => `<tr><td>${esc(r.item)}</td><td class="num">${r.initial}</td><td class="num">${r.ai}</td><td class="num">${r.final}</td><td>${esc(r.reason)}</td></tr>`)
              .join("")}</tbody></table>`
          : `<p class="muted">저장된 순위가 없습니다.</p>`
      }</section>
      <section class="section"><h3>과제 1 · 대화 (${t1.messages.length}개)</h3>${chatHTML(t1.messages)}</section>
      <section class="section"><h3>과제 2 · 선택</h3>${kv([
        ["초기 선택", CHOICE_LABELS[op?.initial_choice] ?? ""],
        ["초기 이유", op?.initial_reason ?? ""],
        ["AI 입장", CHOICE_LABELS[op?.ai_position] ?? ""],
        ["최종 선택", CHOICE_LABELS[op?.final_choice] ?? ""],
        ["입장 변경", op?.changed == null ? "" : op.changed ? "예" : "아니오"],
        ["최종 판단의 이유", op?.final_reason ?? ""],
        ...(op?.final_solution ? [["최종 협의안 (이전 버전)", op.final_solution]] : []),
      ])}</section>
      <section class="section"><h3>과제 2 · 대화 (${t2.messages.length}개)</h3>${chatHTML(t2.messages)}</section>`;
  }

  /* ---------- 오류 기록 ---------- */
  function errorWhere(e) {
    const detail = e.detail || {};
    const parts = [e.endpoint && `/${e.endpoint}`, detail.action, detail.stage, detail.turnIndex != null && `${detail.turnIndex}턴`].filter(Boolean);
    return parts.join(" · ");
  }
  function errorTable(errors, { showCode = true } = {}) {
    if (!errors.length) return `<p class="muted">기록된 오류가 없습니다.</p>`;
    return `<div class="table-wrap inner"><table class="grid compact"><thead><tr><th>시각</th>${showCode ? "<th>참가자 코드</th>" : ""}<th>구분</th><th>과제</th><th>위치</th><th>상태</th><th>내용</th></tr></thead><tbody>${errors.map((e) => errorRow(e, showCode)).join("")}</tbody></table></div>`;
  }
  function errorRow(e, showCode = true) {
    const detail = e.detail || {};
    const extra = detail.internal || detail.details?.message || "";
    return `<tr>
      <td class="time">${esc(kst(e.created_at))}</td>
      ${showCode ? `<td>${e.participant_code ? `<button class="link-btn" type="button" data-detail="${esc(e.participant_code)}">${esc(e.participant_code)}</button>` : `<span class="muted">미확인</span>`}</td>` : ""}
      <td>${esc(SOURCE_LABELS[e.source] ?? e.source)} ${e.level === "error" ? pill("오류") : pill("경고")}</td>
      <td>${esc(TASK_NAMES[e.task_code] ?? "")}</td>
      <td>${esc(errorWhere(e))}</td>
      <td class="time">${e.status ?? ""}</td>
      <td class="msg">${esc(e.message)}${extra ? `<br><small class="muted">${esc(String(extra).slice(0, 300))}</small>` : ""}</td>
    </tr>`;
  }
  let errorRowsCache = [];
  function renderErrors() {
    const rows = $("#unlinkedOnly").checked ? errorRowsCache.filter((e) => !e.participant_code) : errorRowsCache;
    $("#errorRows").innerHTML = rows.length ? rows.map((e) => errorRow(e)).join("") : `<tr><td colspan="7" class="muted">기록된 오류가 없습니다.</td></tr>`;
    $("#errorLogCount").textContent = `최근 ${errorRowsCache.length}건`;
  }
  async function loadErrors() {
    try {
      const { errors } = await api("errors", { limit: 300 });
      errorRowsCache = errors;
      renderErrors();
      updateErrorBadge();
    } catch (error) {
      toast(`오류 기록을 불러오지 못했습니다: ${error.message}`);
    }
  }
  $("#reloadErrors").addEventListener("click", loadErrors);
  $("#unlinkedOnly").addEventListener("change", renderErrors);

  /* ---------- 엑셀 ---------- */
  let xlsxLoading;
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    xlsxLoading ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/dist/vendor/xlsx.mini.min.js";
      script.onload = () => resolve(window.XLSX);
      script.onerror = () => {
        xlsxLoading = null;
        reject(new Error("엑셀 기능을 불러오지 못했습니다."));
      };
      document.head.appendChild(script);
    });
    return xlsxLoading;
  }

  function downloadBook(XLSX, book, filename) {
    const bytes = XLSX.write(book, { type: "array", bookType: "xlsx", compression: true });
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }
  function appendSheet(XLSX, book, rows, name, widths, empty = "해당 기록이 없습니다.") {
    const sheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 안내: empty }]);
    if (widths && rows.length) sheet["!cols"] = widths.map((wch) => ({ wch }));
    // 엑셀에서 머리글의 ▼로 과제·참가자 등을 골라 볼 수 있게 자동 필터를 겁니다.
    if (rows.length && sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
    XLSX.utils.book_append_sheet(book, sheet, name);
  }
  // 일치: 두 코더 값 그대로 · 일치→수정: 일치했지만 논의 후 바꿈 · 불일치→합의 · 미합의
  const CODING_STATUS = { agreed: "일치", modified: "일치→수정", resolved: "불일치→합의", pending: "미합의", decided: "합의" };
  const codingStatus = (r) => CODING_STATUS[r.kind ?? r.status] ?? r.kind ?? r.status;
  const coderLabel = (id, name) => name || `코더 ${id}`;
  // 최종 코딩: 메시지별 범주 0/1 (일치하면 그 값, 불일치면 합의 결과, 미합의는 빈칸)
  // 단위는 메시지라 같은 범주를 여러 번 드래그해도 1입니다. 여러 범주는 함께 1일 수 있습니다.
  function finalLabelList(finals, allLabels) {
    const used = new Set(finals.flatMap((r) => Object.keys(r.finalCounts || {})));
    return (allLabels || []).filter((l) => l.active || used.has(l.id));
  }
  // 순종(Y)에만 붙는 '의견 탐색/질문' 표시: 순종이 모두 의견탐색이면 '의견탐색 제외' 값에서 순종을 0으로 봅니다.
  const INQUIRY_LABEL = "yielding";
  const countText = (counts, labelName, inquiryOnly = false) => {
    const entries = Object.entries(counts || {});
    return entries.length ? entries.map(([id]) => `${labelName(id)}${id === INQUIRY_LABEL && inquiryOnly ? "(의견탐색)" : ""}`).join(", ") : "해당 없음";
  };
  // 순종 열 바로 뒤에 붙는 '순종(의견탐색 제외)' 열 이름
  const exName = (l) => `${l.name}(의견탐색 제외)`;
  const exCell = (r) => (!r ? "" : r.finalCountsExInquiry ? (r.finalCountsExInquiry[INQUIRY_LABEL] ?? 0) : "");
  function finalCodingRows(finals, allLabels) {
    const labels = finalLabelList(finals, allLabels);
    const rows = finals.map((r) => {
      const row = {
        참가자코드: r.code,
        과제: TASK_NAMES[r.taskCode] ?? r.taskCode,
        턴: r.turn ?? "",
        화자: r.role === "user" ? "참가자" : "AI",
        메시지ID: r.messageId,
        첫메시지: r.opening ? "예" : "",
        상태: codingStatus(r),
      };
      for (const l of labels) {
        row[l.name] = r.finalCounts ? (r.finalCounts[l.id] ?? 0) : "";
        if (l.id === INQUIRY_LABEL) {
          row[`${l.name}·의견탐색만`] = r.finalCounts ? (r.finalCounts[l.id] && r.finalInquiryOnly ? 1 : 0) : "";
          row[exName(l)] = exCell(r);
        }
      }
      row.최종근거 = r.decision?.rationale ?? "";
      row.결정한코더 = r.decision ? coderLabel(r.decision.decidedBy, r.decision.decidedByName) : "";
      row.결정시각 = r.decision ? kst(r.decision.decidedAt) : "";
      row.수정횟수 = r.history?.length ?? 0;
      row.메시지 = r.content;
      return row;
    });
    return { rows, widths: [12, 18, 6, 8, 10, 8, 12, ...labels.flatMap((l) => (l.id === INQUIRY_LABEL ? [10, 14, 20] : [10])), 40, 12, 18, 8, 80] };
  }
  // 수정 이력: 최종 결정을 저장·수정·취소할 때마다 한 행 (오래된 것부터)
  const HISTORY_WIDTHS = [12, 18, 6, 8, 10, 12, 10, 24, 24, 40, 40, 12, 18, 60];
  function historyRows(finals, allLabels) {
    const labelName = (id) => (allLabels || []).find((l) => l.id === id)?.name ?? id;
    return finals.flatMap((r) =>
      (r.history ?? []).map((h) => ({
        참가자코드: r.code,
        과제: TASK_NAMES[r.taskCode] ?? r.taskCode,
        턴: r.turn ?? "",
        화자: r.role === "user" ? "참가자" : "AI",
        메시지ID: r.messageId,
        현재상태: codingStatus(r),
        작업: h.action === "clear" ? "결정 취소" : h.previousCounts ? "수정" : "결정",
        이전값: h.previousCounts ? countText(h.previousCounts, labelName, h.previousInquiryOnly) : "",
        바꾼값: h.counts ? countText(h.counts, labelName, h.inquiryOnly) : "(원래 값으로)",
        근거: h.action === "clear" ? "" : h.rationale,
        이전근거: h.previousRationale ?? "",
        코더: coderLabel(h.by, h.byName),
        시각: kst(h.at),
        메시지: r.content,
      })),
    );
  }
  // 턴별 코딩: 한 행 = 참가자 × 과제 × 턴. 참가자 발화와 그에 대한 AI 응답의 범주별 0/1 (턴 0은 AI 첫 메시지)
  function turnRows(finals, allLabels) {
    const labels = finalLabelList(finals, allLabels);
    const turns = new Map();
    for (const r of finals) {
      const key = `${r.code}|${r.taskCode}|${r.turn}`;
      const t = turns.get(key) ?? { code: r.code, taskCode: r.taskCode, turn: r.turn, user: null, ai: null };
      t[r.role === "user" ? "user" : "ai"] = r;
      turns.set(key, t);
    }
    const cell = (r, id) => (!r ? "" : r.finalCounts ? (r.finalCounts[id] ?? 0) : "");
    const rows = [...turns.values()].map((t) => {
      const pending = [t.user, t.ai].some((r) => r && !r.finalCounts);
      const row = { 참가자코드: t.code, 과제: TASK_NAMES[t.taskCode] ?? t.taskCode, 턴: t.turn ?? "", 상태: pending ? "미합의 포함" : "확정" };
      for (const [who, r] of [["참가자", t.user], ["AI", t.ai]]) {
        for (const l of labels) {
          row[`${who}·${l.name}`] = cell(r, l.id);
          if (l.id === INQUIRY_LABEL) row[`${who}·${exName(l)}`] = exCell(r);
        }
      }
      row.참가자발화 = t.user?.content ?? "";
      row.AI발화 = t.ai?.content ?? "";
      return row;
    });
    const perSide = labels.flatMap((l) => (l.id === INQUIRY_LABEL ? [12, 22] : [12]));
    return { rows, widths: [12, 18, 6, 10, ...perSide, ...perSide, 60, 60] };
  }

  // 차수 결과: 신뢰도(차수 전체·범주별·참가자별), 불일치 항목, 최종 코딩, 최종 점수
  function buildRoundWorkbook(XLSX, data) {
    const book = XLSX.utils.book_new();
    const name = (id) => coderLabel(id, data.coderNames?.[id]);
    const labelName = (id) => data.labels.find((l) => l.id === id)?.name ?? id;
    const pct = (v) => (v == null ? "" : v);
    const ready = data.participants.filter((p) => p.ready);
    const sum = (key) => ready.reduce((n, p) => n + p[key], 0);

    const summary = [
      { 항목: "차수", 값: `${data.round}차` },
      { 항목: "참가자 수", 값: data.codes.length },
      { 항목: "참가자 코드", 값: data.codes.join(", ") },
      { 항목: "두 코더 모두 완료", 값: ready.length },
      { 항목: "불일치 메시지", 값: sum("disagreed") },
      { 항목: "합의 완료", 값: sum("decided") },
      { 항목: "미합의", 값: sum("pending") },
      { 항목: "만든 시각", 값: kst(data.generatedAt) },
      { 항목: "", 값: "" },
      { 항목: "신뢰도 계산", 값: "메시지 × 범주 칸마다 '이 메시지에 이 범주가 있는가'를 비교합니다(같은 범주를 여러 번 드래그해도 1번). 차수 전체 값은 두 코더가 모두 완료한 참가자의 칸을 모두 합쳐 계산합니다. 합의 전 각자의 코딩 기준입니다." },
      { 항목: "의견 탐색/질문", 값: "순종 코딩 중 상대의 의견·판단 근거를 묻는 질문은 '의견 탐색/질문'으로 따로 표시합니다. '순종(의견탐색 제외)'은 한 메시지의 순종이 모두 의견탐색이면 그 메시지의 순종을 0으로 본 값이고, 일반 순종이 하나라도 있으면 1입니다. 의견탐색 표시는 불일치 계산에 넣지 않습니다(두 코더 모두 순종이면 일치). 일치한 메시지는 두 코더가 모두 의견탐색으로 표시했을 때만 의견탐색으로 보고, 합의 화면에서 바꿀 수 있습니다. 신뢰도에서는 '순종 · 의견탐색 제외' 행으로 따로 나오며 전체 일치율·kappa에는 들어가지 않습니다." },
      { 항목: "과제 구분", 값: "신뢰도 시트는 '과제' 열로 전체(과제 1 + 과제 2) · 과제 1 · 과제 2를 나눕니다. 머리글의 ▼(자동 필터)로 하나만 골라 보세요." },
      { 항목: "최종 값", 값: "메시지(프롬프트·응답 하나) 단위의 범주 0/1입니다. 한 메시지에 같은 범주를 여러 번 드래그해도 1이고, 여러 범주는 함께 1일 수 있습니다. 두 코더의 범주 구성이 같으면 그 값, 다르면 합의한 값이며, 미합의는 빈칸입니다. 최종 점수는 범주가 붙은 메시지 수입니다. '턴별 코딩'은 참가자 발화와 그에 대한 AI 응답을 한 행으로 묶었습니다(턴 0 = AI 첫 메시지)." },
    ];
    appendSheet(XLSX, book, summary, "요약", [18, 100]);

    const scopeName = (scope) => (scope ? TASK_NAMES[scope] ?? scope : "전체");
    const overall = data.reliability.map((r) => ({
      과제: scopeName(r.scope),
      코더A: name(r.coderA),
      코더B: name(r.coderB),
      참가자수: r.participants,
      칸수: r.overall.cells,
      일치율: pct(r.overall.agreement),
      kappa: pct(r.overall.kappa),
      코딩한칸일치율: pct(r.overall.positiveAgreement),
      둘다코딩: r.overall.both,
      A만: r.overall.aOnly,
      B만: r.overall.bOnly,
      둘다안함: r.overall.neither,
    }));
    appendSheet(XLSX, book, overall, "차수 신뢰도", [20, 12, 12, 8, 8, 8, 8, 12, 8, 6, 6, 8], "두 코더가 모두 완료한 참가자가 없습니다.");

    const extraName = (l) => (l.baseLabelId ? `${labelName(l.baseLabelId)} · 의견탐색 제외 (전체 kappa에 미포함)` : labelName(l.labelId));
    const perLabel = data.reliability.flatMap((r) =>
      [...r.perLabel, ...(r.perLabelExtra ?? [])].map((l) => ({
        과제: scopeName(r.scope),
        코더A: name(r.coderA),
        코더B: name(r.coderB),
        범주: extraName(l),
        일치율: pct(l.agreement),
        // 두 코더 모두 이 범주를 쓰지 않았으면 kappa는 정의되지 않으므로 비웁니다.
        kappa: l.both + l.aOnly + l.bOnly ? pct(l.kappa) : "",
        코딩한칸일치율: pct(l.positiveAgreement),
        둘다코딩: l.both,
        A만: l.aOnly,
        B만: l.bOnly,
        둘다안함: l.neither,
      })),
    );
    appendSheet(XLSX, book, perLabel, "범주별 신뢰도", [20, 12, 12, 30, 8, 8, 12, 8, 6, 6, 8], "두 코더가 모두 완료한 참가자가 없습니다.");

    const byCode = new Map(data.participants.map((p) => [p.code, p]));
    const perParticipant = [
      ...data.pairs.map((r) => {
        const p = byCode.get(r.code);
        return {
          과제: scopeName(r.scope),
          참가자코드: r.code,
          상태: "비교 가능",
          코더A: name(r.coderA),
          코더B: name(r.coderB),
          메시지수: r.messages,
          일치율: pct(r.agreement),
          kappa: pct(r.kappa),
          코딩한칸일치율: pct(r.positiveAgreement),
          일치메시지: r.codedMessages.agreed,
          불일치메시지: r.codedMessages.disagreed,
          ...(r.scope ? {} : { 합의완료: p.decided, 미합의: p.pending }),
        };
      }),
      ...data.participants
        .filter((p) => !p.ready)
        .map((p) => ({ 과제: "전체", 참가자코드: p.code, 상태: `대기 (완료 ${p.completedBy.length}명${p.completedBy.length ? `: ${p.completedBy.map(name).join(", ")}` : ""})` })),
    ];
    appendSheet(XLSX, book, perParticipant, "참가자별 신뢰도", [20, 12, 22, 12, 12, 8, 8, 8, 12, 10, 10, 8, 8]);

    const maxCoders = Math.max(2, ...data.disagreements.map((d) => d.coders.length));
    const disagreements = data.disagreements.map((d) => {
      const row = {
        참가자코드: d.code,
        과제: TASK_NAMES[d.taskCode] ?? d.taskCode,
        턴: d.turn ?? "",
        화자: d.role === "user" ? "참가자" : "AI",
        메시지ID: d.messageId,
        메시지: d.content,
      };
      for (let i = 0; i < maxCoders; i += 1) {
        const c = d.coders[i];
        const n = String.fromCharCode(65 + i);
        row[`코더${n}`] = c ? name(c.coderId) : "";
        row[`코더${n} 범주`] = c ? countText(c.counts, labelName, c.inquiryOnly) : "";
        row[`코더${n} 드래그 문장`] = c ? c.labels.map((l) => `[${labelName(l.labelId)}] ${l.quotes.join(" / ")}`).join("\n") : "";
        row[`코더${n} 근거`] = c?.rationale ?? "";
        row[`코더${n} 메모`] = c ? c.labels.flatMap((l) => (l.memos ?? []).map((m) => `[${labelName(l.labelId)}] ${m}`)).join("\n") : "";
        row[`코더${n} 경계`] = c ? c.labels.filter((l) => l.boundary).map((l) => labelName(l.labelId)).join(", ") : "";
      }
      row.상태 = codingStatus(d);
      row.최종범주 = d.decision ? countText(d.decision.counts, labelName, d.decision.inquiryOnly) : "";
      row.최종근거 = d.decision?.rationale ?? "";
      row.결정한코더 = d.decision ? coderLabel(d.decision.decidedBy, d.decision.decidedByName) : "";
      row.결정시각 = d.decision ? kst(d.decision.decidedAt) : "";
      return row;
    });
    appendSheet(XLSX, book, disagreements, "불일치 항목", [12, 18, 6, 8, 10, 60, ...Array.from({ length: maxCoders }, () => [10, 16, 40, 40, 30, 12]).flat(), 8, 18, 40, 12, 18], "불일치 메시지가 없습니다.");

    const finals = finalCodingRows(data.finalCodings, data.labels);
    appendSheet(XLSX, book, finals.rows, "최종 코딩", finals.widths, "두 코더가 모두 완료한 참가자가 없습니다.");
    const turns = turnRows(data.finalCodings, data.labels);
    appendSheet(XLSX, book, turns.rows, "턴별 코딩", turns.widths, "두 코더가 모두 완료한 참가자가 없습니다.");
    appendSheet(XLSX, book, historyRows(data.finalCodings, data.labels), "수정 이력", HISTORY_WIDTHS, "최종 결정을 저장·수정한 기록이 없습니다.");

    const scoreLabels = data.labels.filter((l) => l.active || ready.some((p) => p.finalScores.participant[l.id] || p.finalScores.ai[l.id]));
    // 최종 점수: 참가자별로 범주가 붙은 메시지 수 (미합의 메시지는 빠짐)
    const scores = ready.map((p) => {
      const row = { 참가자코드: p.code, 메시지수: p.messages, 미합의: p.pending };
      for (const [who, side] of [["참가자", "participant"], ["AI", "ai"]]) {
        for (const l of scoreLabels) {
          row[`${who}·${l.name}`] = p.finalScores[side][l.id] ?? 0;
          if (l.id === INQUIRY_LABEL) row[`${who}·${exName(l)}`] = p.finalScores[side][`${INQUIRY_LABEL}#ex`] ?? 0;
        }
      }
      return row;
    });
    const scoreWidths = scoreLabels.flatMap((l) => (l.id === INQUIRY_LABEL ? [14, 24] : [14]));
    appendSheet(XLSX, book, scores, "최종 점수", [12, 8, 8, ...scoreWidths, ...scoreWidths], "두 코더가 모두 완료한 참가자가 없습니다.");
    return book;
  }

  function buildWorkbook(XLSX, records) {
    const summary = records.map(({ summary: s, task1, task2 }) => {
      const r = task1.ranking || {},
        o = task2.opinion || {};
      const turns = (messages) => messages.filter((m) => m.role === "user").length;
      return {
        참가자코드: s.code,
        과제배정: s.planLabel,
        전체상태: s.overall,
        동의시각: kst(s.consentedAt),
        과제1_순서: s.task1.order ?? "",
        과제1_상태: s.task1.status,
        과제1_시작: kst(s.task1.startedAt),
        과제1_완료: kst(s.task1.completedAt),
        과제1_소요분: minutes(s.task1.durationSec),
        과제1_참가자발화수: turns(task1.messages),
        과제1_초기순위: (r.initial_ranking || []).join(" > "),
        과제1_AI순위: (r.ai_ranking || []).join(" > "),
        과제1_최종순위: (r.final_ranking || []).join(" > "),
        과제2_순서: s.task2.order ?? "",
        과제2_상태: s.task2.status,
        과제2_시작: kst(s.task2.startedAt),
        과제2_완료: kst(s.task2.completedAt),
        과제2_소요분: minutes(s.task2.durationSec),
        과제2_참가자발화수: turns(task2.messages),
        과제2_초기선택: CHOICE_LABELS[o.initial_choice] ?? "",
        과제2_초기이유: o.initial_reason ?? "",
        과제2_AI입장: CHOICE_LABELS[o.ai_position] ?? "",
        과제2_최종선택: CHOICE_LABELS[o.final_choice] ?? "",
        과제2_입장변경: o.changed == null ? "" : o.changed ? "예" : "아니오",
        과제2_최종이유: o.final_reason ?? "",
        과제2_협의안_이전버전: o.final_solution ?? "",
        사후설문_이동: kst(s.survey.clickedAt),
        사후설문_완료: kst(s.survey.completedAt),
        사후설문_완료방식: SURVEY_SOURCES[s.survey.source] ?? "",
        오류_건수: s.errors.count,
      };
    });
    const ranking = records.flatMap(({ summary: s, task1 }) =>
      rankingRows(task1.ranking).map((row) => ({
        참가자코드: s.code,
        물품: row.item,
        초기순위: row.initial,
        AI순위: row.ai,
        최종순위: row.final,
        초기근거: row.reason,
      })),
    );
    const chats = records.flatMap(({ summary: s, task1, task2 }) =>
      [...task1.messages, ...task2.messages].map((m) => ({
        참가자코드: s.code,
        과제: TASK_NAMES[m.task] ?? m.task,
        턴: m.turn_index ?? "",
        화자: m.role === "user" ? "참가자" : "AI",
        내용: m.content,
        글자수: (m.content || "").length,
        시각: kst(m.created_at),
        응답지연ms: m.role === "assistant" ? (m.latency_ms ?? "") : "",
        모델: m.model ?? "",
      })),
    );
    const events = records.flatMap(({ summary: s, task1, task2 }) =>
      [
        ...task1.events.map((e) => ({ ...e, task: "TASK_1_DESERT" })),
        ...task2.events.map((e) => ({ ...e, task: "TASK_2_CONFLICT" })),
      ].map((e) => ({
        참가자코드: s.code,
        과제: TASK_NAMES[e.task],
        이벤트: e.event_type,
        내용: JSON.stringify(e.payload ?? {}),
        서버시각: kst(e.created_at),
        브라우저시각: kst(e.client_occurred_at),
      })),
    );
    const sessions = records.flatMap(({ summary: s, task1, task2 }) =>
      [task1.session, task2.session].filter(Boolean).map((x) => ({
        참가자코드: s.code,
        과제: TASK_NAMES[x.task_code],
        세션ID: x.id,
        상태: { complete: "완료", active: "진행 중" }[x.status] ?? x.status,
        현재단계: x.current_stage ?? "",
        연구버전: x.study_version ?? "",
        프롬프트버전: x.prompt_version ?? "",
        모델: x.model_config?.model ?? "",
        최근접속: kst(x.last_seen_at),
      })),
    );
    const errorRowsForSheet = records.flatMap(({ summary: s, errors }) =>
      (errors || []).map((e) => ({
        참가자코드: s.code,
        시각: kst(e.created_at),
        구분: SOURCE_LABELS[e.source] ?? e.source,
        수준: e.level === "error" ? "오류" : "경고",
        과제: TASK_NAMES[e.task_code] ?? "",
        위치: errorWhere(e),
        HTTP상태: e.status ?? "",
        내용: e.message,
        상세: JSON.stringify(e.detail ?? {}),
      })),
    );
    const book = XLSX.utils.book_new();
    const add = (rows, name, widths) => {
      const sheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 안내: "해당 기록이 없습니다." }]);
      if (widths) sheet["!cols"] = widths.map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(book, sheet, name);
    };
    add(summary, "참가자 요약", [12, 16, 18, 20, 8, 10, 20, 20, 10, 12, 40, 40, 40, 8, 10, 20, 20, 10, 12, 10, 50, 10, 10, 8, 50, 50, 20, 20, 12, 8]);
    add(ranking, "과제1 순위", [12, 14, 8, 8, 8, 60]);
    add(chats, "대화", [12, 18, 6, 8, 80, 8, 20, 10, 16]);
    add(events, "이벤트", [12, 18, 28, 60, 20, 20]);
    add(sessions, "세션", [12, 18, 38, 10, 16, 12, 16, 16, 20]);
    add(errorRowsForSheet, "오류", [12, 20, 12, 8, 18, 24, 8, 60, 60]);
    return book;
  }

  $("#exportBtn").addEventListener("click", async () => {
    const codes = [...state.selected].sort();
    if (!codes.length) return;
    const button = $("#exportBtn");
    button.disabled = true;
    button.textContent = "엑셀 만드는 중…";
    try {
      const [XLSX, data] = await Promise.all([loadXLSX(), api("export", { codes })]);
      const stamp = kst(data.exportedAt).replace(/[-: ]/g, "").slice(0, 12);
      const book = buildWorkbook(XLSX, data.records);
      const labelNames = new Map((data.labels || []).map((l) => [l.id, l.name]));
      const coderNames = new Map((data.coders || []).map((c) => [String(c.id), c.name]));
      const codingRows = (data.codings || []).map((c) => ({
        참가자코드: c.participant_code,
        코더: coderNames.get(String(c.coder_id)) || c.coder_id,
        코더번호: c.coder_id,
        과제: TASK_NAMES[c.task_code] ?? c.task_code,
        화자: c.speaker === "participant" ? "참가자" : "AI",
        범주: labelNames.get(c.label_id) ?? c.label_id,
        레이블ID: c.label_id,
        근거: c.quote,
        메시지ID: c.message_id,
        시작위치: c.start_offset,
        끝위치: c.end_offset,
        메모: c.memo ?? "",
        경계: c.boundary ? 1 : 0,
        의견탐색: c.inquiry ? 1 : 0,
        기록시각: kst(c.created_at),
      }));
      const codingSheet = XLSX.utils.json_to_sheet(codingRows.length ? codingRows : [{ 안내: "해당 기록이 없습니다." }]);
      codingSheet["!cols"] = [12, 12, 8, 18, 8, 16, 12, 60, 10, 8, 8, 30, 6, 8, 20].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(book, codingSheet, "코딩");
      const finals = finalCodingRows(data.finalCodings || [], data.labels);
      appendSheet(XLSX, book, finals.rows, "최종 코딩", finals.widths, "두 코더가 모두 코딩 완료한 참가자가 없습니다.");
      const turns = turnRows(data.finalCodings || [], data.labels);
      appendSheet(XLSX, book, turns.rows, "턴별 코딩", turns.widths, "두 코더가 모두 코딩 완료한 참가자가 없습니다.");
      appendSheet(XLSX, book, historyRows(data.finalCodings || [], data.labels), "수정 이력", HISTORY_WIDTHS, "최종 결정을 저장·수정한 기록이 없습니다.");
      downloadBook(XLSX, book, `study1_participants_${codes.length}_${stamp}.xlsx`);
      toast(`${data.records.length}명의 기록을 내려받았습니다.`);
    } catch (error) {
      toast(`엑셀을 만들지 못했습니다: ${error.message}`);
    } finally {
      render();
    }
  });

  /* ---------- 상단 메뉴 ---------- */
  const TABS = ["participants", "errors", "coding", "codes"];
  function showTab() {
    const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "participants";
    document.querySelectorAll(".tab-view").forEach((v) => (v.hidden = v.dataset.view !== tab));
    document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    if ($("#appView").hidden) return;
    if (tab === "errors") loadErrors();
    if (tab === "coding") {
      loadCoders();
      loadRounds();
    }
  }
  addEventListener("hashchange", showTab);
  // 메뉴의 오류 건수: 최근 24시간 동안 생긴 오류(경고 제외)
  function updateErrorBadge() {
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const recent = errorRowsCache.filter((e) => e.level === "error" && Date.parse(e.created_at) >= since).length;
    $("#errorTabCount").textContent = recent;
    $("#errorTabCount").hidden = !recent;
    $("#errorTabCount").title = "최근 24시간 동안 생긴 오류";
  }

  /* ---------- 시작 ---------- */
  function enterApp() {
    $("#loginView").hidden = true;
    $("#appView").hidden = false;
    showTab();
    load();
    if (location.hash !== "#errors") loadErrors(); // 메뉴의 오류 건수 표시용
  }
  if (state.token) enterApp();
  else showLogin();
})();
