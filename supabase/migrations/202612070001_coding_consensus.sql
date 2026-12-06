-- 대화 코딩: 불일치 합의
-- 두 코더 이상이 '코딩 완료'한 참가자에 대해, 레이블 구성이 다른 메시지마다
--   · 코더별 근거(coding_consensus_notes): 각 코더가 자기 근거를 적습니다.
--   · 최종 결정(coding_consensus): 최종 레이블(없으면 빈 배열 = 해당 없음)과 최종 근거, 결정한 코더.
-- 메시지 id는 codings와 같습니다: 저장된 메시지(양수), AI 첫 메시지(-1: 과제 1, -2: 과제 2).
-- 일치율·kappa는 합의 전 각자의 코딩으로 계산하고, 최종 값(최종 점수·엑셀 '최종 코딩')에만 합의가 반영됩니다.

begin;

create table if not exists public.coding_consensus (
  participant_code text not null,
  message_id bigint not null check (message_id > 0 or message_id in (-1, -2)),
  task_code text not null,
  session_id uuid not null references public.sessions(id) on delete cascade,
  final_labels text[] not null default '{}',
  rationale text not null default '',
  decided_by text not null,
  decided_at timestamptz not null default now(),
  primary key (participant_code, message_id)
);

create table if not exists public.coding_consensus_notes (
  participant_code text not null,
  message_id bigint not null check (message_id > 0 or message_id in (-1, -2)),
  coder_id text not null references public.coders(id) on delete cascade,
  rationale text not null default '',
  updated_at timestamptz not null default now(),
  primary key (participant_code, message_id, coder_id)
);

alter table public.coding_consensus enable row level security;
alter table public.coding_consensus_notes enable row level security;
revoke all on table public.coding_consensus, public.coding_consensus_notes from anon, authenticated;

commit;
