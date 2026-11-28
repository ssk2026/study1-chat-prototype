import { supabaseRequest } from "./supabase.js";

export const HISTORY_LIMIT = 16;

// 모델에 넘길 대화 기록을 DB에 저장된 메시지로 만듭니다. 브라우저가 보낸 기록은 쓰지 않습니다.
// - AI 응답이 저장되지 않은(생성 실패) 참가자 메시지는 뺍니다.
// - 현재 보내는 메시지(currentClientMessageId)는 뺍니다. 호출하는 쪽에서 마지막에 붙입니다.
// - opening: 화면에 고정 문구로 보여준 AI의 첫 발화. 기록 맨 앞에 넣습니다.
export async function loadHistory(sessionId, { currentClientMessageId, opening = null, limit = HISTORY_LIMIT } = {}) {
  const rows = await supabaseRequest(
    `messages?session_id=eq.${encodeURIComponent(sessionId)}&role=in.(user,assistant)&select=role,content,client_message_id,created_at&order=created_at.asc&limit=400`,
  );
  const history = buildHistory(rows ?? [], { currentClientMessageId, opening, limit });
  // 지금 메시지가 몇 번째 턴인지: AI 응답까지 저장된 참가자 메시지 수 + 1 (기록이 잘려도 정확하도록 전체 행으로 셉니다)
  const answeredTurns = (rows ?? []).filter((r) => r.role === "assistant" && r.client_message_id !== `${currentClientMessageId}:assistant`).length;
  return Object.assign(history, { turn: answeredTurns + 1 });
}

export function buildHistory(rows, { currentClientMessageId, opening = null, limit = HISTORY_LIMIT } = {}) {
  const answered = new Set(
    rows.filter((row) => row.role === "assistant" && row.client_message_id?.endsWith(":assistant")).map((row) => row.client_message_id.slice(0, -":assistant".length)),
  );
  const turns = rows.filter((row) => {
    if (typeof row.content !== "string" || !row.content.trim()) return false;
    if (row.role === "user") return row.client_message_id !== currentClientMessageId && answered.has(row.client_message_id);
    return row.client_message_id !== `${currentClientMessageId}:assistant`;
  }).map((row) => ({ role: row.role, content: row.content.trim().slice(0, 4000) }));

  const recent = turns.slice(-limit);
  // 기록이 잘려서 첫 발화가 참가자 메시지가 아니게 되는 경우를 피하려고, 고정 첫 발화는 항상 맨 앞에 둡니다.
  return opening ? [{ role: "assistant", content: opening }, ...recent] : recent;
}
