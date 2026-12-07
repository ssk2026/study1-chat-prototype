-- 코딩 대상 과제 설정과 과제 범위별 코딩 완료
-- 관리자가 코딩 대상 과제를 정합니다 (기본: 과제 1만). 코딩 화면·일치율·합의·최종 코딩·차수 결과가 모두 그 과제의 메시지만 씁니다.
create table if not exists public.coding_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
insert into public.coding_settings (key, value) values ('task_scope', 'TASK_1_DESERT') on conflict (key) do nothing;
alter table public.coding_settings enable row level security;
revoke all on table public.coding_settings from anon, authenticated;
comment on table public.coding_settings is 'Coding settings. task_scope: TASK_1_DESERT (default) | TASK_2_CONFLICT | ALL.';

-- 코딩 완료를 과제 범위마다 따로 기록합니다. 기존 기록은 두 과제를 모두 본 상태에서 완료한 것이므로 ALL입니다.
alter table public.coding_status add column if not exists scope text not null default 'ALL';
alter table public.coding_status drop constraint if exists coding_status_scope_check;
alter table public.coding_status add constraint coding_status_scope_check check (scope in ('ALL', 'TASK_1_DESERT', 'TASK_2_CONFLICT'));
alter table public.coding_status drop constraint if exists coding_status_pkey;
alter table public.coding_status add primary key (coder_id, participant_code, scope);
comment on column public.coding_status.scope is 'Task scope the coder completed: TASK_1_DESERT, TASK_2_CONFLICT, or ALL (both tasks; also legacy rows).';
