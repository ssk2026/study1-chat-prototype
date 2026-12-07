// API 테스트용 가짜 Supabase(REST)·OpenAI 서버.
// globalThis.fetch 를 바꿔 끼워, 실제 네트워크 없이 api/*.js 핸들러를 실행합니다.
// 지원하는 PostgREST 기능은 이 프로젝트가 쓰는 만큼만입니다: eq./in. 필터, select, order, limit, upsert(on_conflict), PATCH.

process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
process.env.OPENAI_API_KEY = "sk-test";
process.env.OPENAI_MODEL = "test-model";
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.SURVEY_WEBHOOK_SECRET = "test-webhook-secret-123";
process.env.NODE_ENV = "test";

const PRIMARY_KEYS = { sessions: "id", task1_rankings: "session_id", task2_opinions: "session_id", participant_codes: "code", messages: "id", events: "id" };

export function createBackend(seed = {}) {
  const db = { sessions: [], messages: [], events: [], task1_rankings: [], task2_opinions: [], participant_codes: [], error_logs: [], coders: [], coding_labels: [], codings: [], coding_status: [], coding_consensus: [], coding_consensus_notes: [], coding_round_members: [], coding_consensus_history: [], coding_settings: [], ...structuredClone(seed) };
  const calls = [];
  const openaiCalls = [];
  let idCounter = 1;
  let messageClock = Date.parse("2026-11-01T00:00:00Z");
  let openaiReply = () => ({ text: "AI 응답입니다." });

  function parseFilters(params) {
    const filters = [];
    for (const [key, value] of params) {
      if (["select", "order", "limit", "offset", "on_conflict"].includes(key)) continue;
      if (value === "is.null") filters.push((row) => row[key] == null);
      else if (value.startsWith("eq.")) filters.push((row) => String(row[key]) === value.slice(3));
      else if (value.startsWith("in.(")) {
        const set = new Set(value.slice(4, -1).split(","));
        filters.push((row) => set.has(String(row[key])));
      } else throw new Error(`fake-backend: 지원하지 않는 필터 ${key}=${value}`);
    }
    return (row) => filters.every((f) => f(row));
  }

  function selectColumns(rows, select) {
    if (!select || select === "*") return rows;
    const columns = select.split(",");
    return rows.map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null])));
  }

  function withDefaults(table, row) {
    const now = new Date(messageClock += 1000).toISOString();
    if (table === "sessions") return { id: `sess-${idCounter++}`, status: "active", created_at: now, ...row };
    if (table === "messages") return { id: idCounter++, created_at: now, ...row };
    if (table === "participant_codes") return { status: "issued", task_code: "TASK_1_DESERT", condition_code: "B_AI_COLLABORATIVE_PREDICTION", task_plan: "1-2", task2_status: "not_started", ...row };
    if (table === "events" || table === "error_logs" || table === "codings" || table === "coding_consensus_history") return { id: idCounter++, created_at: now, ...row };
    return { ...row };
  }

  function handleSupabase(url, init) {
    const table = url.pathname.replace("/rest/v1/", "");
    const params = url.searchParams;
    const method = init?.method ?? "GET";
    const prefer = init?.headers?.Prefer ?? "";
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, table, params: Object.fromEntries(params), prefer, body });
    const rows = db[table];
    // 시드에서 표를 null로 두면 마이그레이션을 실행하지 않은 상태(PostgREST 404 PGRST205)를 흉내 냅니다.
    if (rows === null) return { missing: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
    if (!rows) throw new Error(`fake-backend: 알 수 없는 테이블 ${table}`);
    const match = parseFilters(params);

    if (method === "GET") {
      let result = rows.filter(match);
      const order = params.get("order");
      if (order) {
        const [column, direction] = order.split(".");
        result = [...result].sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (direction === "desc" ? -1 : 1));
      }
      const offset = Number(params.get("offset") || 0);
      if (params.get("limit")) result = result.slice(offset, offset + Number(params.get("limit")));
      return selectColumns(result, params.get("select"));
    }
    if (method === "PATCH") {
      const updated = rows.filter(match);
      updated.forEach((row) => Object.assign(row, body));
      return prefer.includes("return=representation") ? updated : null;
    }
    if (method === "POST") {
      const conflictKey = params.get("on_conflict");
      const items = Array.isArray(body) ? body : [body];
      const out = [];
      for (const item of items) {
        const existing = conflictKey ? rows.find((row) => conflictKey.split(",").every((k) => row[k] === item[k])) : null;
        if (existing) {
          if (prefer.includes("ignore-duplicates")) continue;
          Object.assign(existing, item);
          out.push(existing);
        } else {
          const row = withDefaults(table, item);
          rows.push(row);
          out.push(row);
        }
      }
      return prefer.includes("return=representation") ? out : null;
    }
    if (method === "DELETE") {
      const removed = rows.filter(match);
      db[table] = rows.filter((row) => !match(row));
      return prefer.includes("return=representation") ? removed : null;
    }
    throw new Error(`fake-backend: 지원하지 않는 메서드 ${method}`);
  }

  async function fakeFetch(input, init) {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.hostname === "supabase.test") {
      const data = handleSupabase(url, init);
      if (data?.missing) return new Response(JSON.stringify(data.missing), { status: 404 });
      return new Response(data == null ? "" : JSON.stringify(data), { status: 200 });
    }
    if (url.hostname === "api.openai.com") {
      const body = JSON.parse(init.body);
      openaiCalls.push(body);
      const reply = openaiReply(body);
      if (reply.status) return new Response(JSON.stringify({ error: { message: "fail" } }), { status: reply.status });
      if (reply.raw) return new Response(JSON.stringify(reply.raw), { status: 200, headers: { "x-request-id": "req_1" } });
      return new Response(JSON.stringify({ id: "resp_1", output: [{ content: [{ type: "output_text", text: reply.text }] }], usage: {} }), {
        status: 200,
        headers: { "x-request-id": "req_1" },
      });
    }
    throw new Error(`fake-backend: 예상하지 못한 요청 ${url}`);
  }

  return {
    db,
    calls,
    openaiCalls,
    setOpenAIReply(fn) { openaiReply = fn; },
    install() {
      const original = globalThis.fetch;
      globalThis.fetch = fakeFetch;
      return () => { globalThis.fetch = original; };
    },
  };
}

export function post(handler, body, headers = {}) {
  return handler(new Request("https://app.test/api", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }));
}

export async function call(handler, body, headers) {
  const response = await post(handler, body, headers);
  return { status: response.status, body: await response.json() };
}

// base: 첫 메시지 시각. 기본값은 방금 전이라 대화 제한시간(15분)이 아직 지나지 않은 상태입니다.
export function userMessages(sessionId, count, { start = 1, base = Date.now() - 60 * 1000 } = {}) {
  const rows = [];
  for (let i = start; i < start + count; i += 1) {
    const at = new Date(base + (i - 1) * 2000).toISOString();
    rows.push({ id: 1000 + i * 2, session_id: sessionId, role: "user", content: `질문 ${i}`, client_message_id: `m${i}`, created_at: at });
    rows.push({ id: 1001 + i * 2, session_id: sessionId, role: "assistant", content: `답변 ${i}`, client_message_id: `m${i}:assistant`, created_at: new Date(Date.parse(at) + 1000).toISOString() });
  }
  return rows;
}
