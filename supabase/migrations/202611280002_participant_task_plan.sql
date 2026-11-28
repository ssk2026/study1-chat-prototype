-- 참가자 코드별 과제 배정: 순서(1→2, 2→1) 또는 한 과제만(1, 2)
alter table public.participant_codes
  add column if not exists task_plan text not null default '1-2'
    check (task_plan in ('1-2', '2-1', '1', '2'));

comment on column public.participant_codes.task_plan is 'Assigned tasks and order: 1-2, 2-1, 1 (Task 1 only), 2 (Task 2 only). Set from the admin page before the participant starts.';
