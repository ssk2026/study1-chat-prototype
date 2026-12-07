-- 불일치 합의 수정 이력: 최종 결정을 저장·수정·취소할 때마다 한 줄씩 남깁니다.
-- coding_consensus 에는 마지막 결정만 남으므로, 합의 과정(언제 누가 무엇을 무엇으로 바꿨는지)은 이 표에서 봅니다.

begin;

create table if not exists public.coding_consensus_history (
  id bigint generated always as identity primary key,
  participant_code text not null,
  message_id bigint not null check (message_id > 0 or message_id in (-1, -2)),
  action text not null check (action in ('save', 'clear')),
  final_labels text[],          -- 저장한 값 (범주를 개수만큼 반복), 취소면 null
  rationale text,
  previous_labels text[],       -- 바꾸기 전 최종 결정 (없었으면 null)
  previous_rationale text,
  coder_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists coding_consensus_history_code_idx on public.coding_consensus_history (participant_code, message_id, created_at);

alter table public.coding_consensus_history enable row level security;
revoke all on table public.coding_consensus_history from anon, authenticated;

commit;
