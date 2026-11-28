-- 과제 2: 해결 방안 저장 칸 추가
alter table public.task2_opinions
  add column if not exists final_solution text;

comment on column public.task2_opinions.final_solution is 'Participant-written solution for the two people, submitted with the final judgment.';

-- 과제 2를 과제 1과 같은 참가자 코드로 묶기
alter table public.participant_codes
  add column if not exists task2_session_id uuid unique references public.sessions(id) on delete set null,
  add column if not exists task2_status text not null default 'not_started'
    check (task2_status in ('not_started', 'started', 'task_completed')),
  add column if not exists task2_started_at timestamptz,
  add column if not exists task2_completed_at timestamptz,
  add column if not exists task2_last_seen_at timestamptz;

comment on column public.participant_codes.session_id is 'Task 1 (desert survival) session for this participant code.';
comment on column public.participant_codes.task2_session_id is 'Task 2 (everyday conflict) session for the same participant code.';
comment on column public.participant_codes.task2_status is 'Task 2 progress for this participant code.';
