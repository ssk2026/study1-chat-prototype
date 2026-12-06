import { HttpError } from "./http.js";

function config() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(503, "Supabase 서버 환경변수가 설정되지 않았습니다.");
  return { url, key };
}

export async function supabaseRequest(path, { method = "GET", body, prefer } = {}) {
  const { url, key } = config();
  const legacyJwtKey = key.startsWith("eyJ");
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      ...(legacyJwtKey ? { Authorization: `Bearer ${key}` } : {}),
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  if (!response.ok) {
    // 마이그레이션을 아직 실행하지 않아 표가 없는 경우: 어떤 표가 없는지 알려 줍니다.
    const column = missingColumn(response.status, text);
    if (column) {
      throw new HttpError(503, `DB에 '${column}' 열이 없습니다. Supabase SQL Editor에서 supabase/migrations의 마이그레이션을 실행해 주세요.`, {
        status: response.status,
        missingColumn: column,
        response: text.slice(0, 800),
      });
    }
    const table = missingTable(response.status, text);
    if (table) {
      throw new HttpError(503, `DB에 '${table}' 표가 없습니다. Supabase SQL Editor에서 supabase/migrations의 마이그레이션을 실행해 주세요.`, {
        status: response.status,
        missingTable: table,
        response: text.slice(0, 800),
      });
    }
    throw new HttpError(502, "Supabase 요청이 실패했습니다.", {
      status: response.status,
      response: text.slice(0, 800),
    });
  }
  return text ? JSON.parse(text) : null;
}

// PostgREST: PGRST205 "Could not find the table 'public.x' in the schema cache", Postgres: 42P01 relation "public.x" does not exist
export function missingTable(status, text) {
  if (status !== 404 && status !== 400) return null;
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {}
  if (body.code !== "PGRST205" && body.code !== "42P01") return null;
  const match = String(body.message ?? "").match(/(?:table|relation) ["']?(?:public\.)?([\w]+)["']?/i);
  return match?.[1] ?? "알 수 없는";
}

// PostgREST: PGRST204 "Could not find the 'x' column of 'codings' in the schema cache", Postgres: 42703 column codings.x does not exist
export function missingColumn(status, text) {
  if (status !== 400 && status !== 404) return null;
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {}
  const message = String(body.message ?? "");
  if (body.code === "42703") return message.match(/column ["']?([\w.]+)["']? does not exist/i)?.[1] ?? "알 수 없는";
  if (body.code === "PGRST204") {
    const m = message.match(/'(\w+)' column of '(\w+)'/);
    return m ? `${m[2]}.${m[1]}` : "알 수 없는";
  }
  return null;
}

export async function findSession(sessionId) {
  const rows = await supabaseRequest(`sessions?id=eq.${encodeURIComponent(sessionId)}&select=id,task_code,status,current_stage,stage_started_at&limit=1`);
  if (!rows?.length) throw new HttpError(404, "연구 세션을 찾을 수 없습니다.");
  return rows[0];
}

export async function findMessage(sessionId, clientMessageId) {
  const rows = await supabaseRequest(`messages?session_id=eq.${encodeURIComponent(sessionId)}&client_message_id=eq.${encodeURIComponent(clientMessageId)}&select=content,model,openai_response_id,openai_request_id,latency_ms,usage&limit=1`);
  return rows?.[0] ?? null;
}

export async function saveMessage(message) {
  const rows = await supabaseRequest("messages?on_conflict=session_id,client_message_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    body: message,
  });
  return rows?.[0] ?? null;
}

