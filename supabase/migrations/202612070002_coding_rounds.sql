-- 코딩 차수: 참가자를 1차·2차… 로 나눠 코딩합니다.
-- 예: 1차 5명으로 코딩하고 신뢰도·불일치를 확인해 매뉴얼과 기준을 합의한 뒤, 2차에서 나머지를 코딩합니다.
-- 참가자 한 명은 한 차수에만 속합니다. 차수에서 빼도 이미 한 코딩·합의는 그대로 남습니다.

begin;

create table if not exists public.coding_round_members (
  participant_code text primary key references public.participant_codes(code) on delete cascade,
  round smallint not null check (round between 1 and 20),
  assigned_at timestamptz not null default now()
);
create index if not exists coding_round_members_round_idx on public.coding_round_members (round);

alter table public.coding_round_members enable row level security;
revoke all on table public.coding_round_members from anon, authenticated;

commit;
