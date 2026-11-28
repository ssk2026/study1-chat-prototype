-- 과제 2 주제 변경: 자율주행 자동차 딜레마 ("그렇다"=agree / "아니다"=disagree)
-- 이전 주제(반려견 갈등)의 값(man/woman/equal)은 기존 기록 보존을 위해 그대로 허용합니다.
alter table public.task2_opinions drop constraint if exists task2_opinions_initial_choice_check;
alter table public.task2_opinions drop constraint if exists task2_opinions_final_choice_check;
alter table public.task2_opinions drop constraint if exists task2_opinions_ai_position_check;

alter table public.task2_opinions
  add constraint task2_opinions_initial_choice_check check (initial_choice in ('agree', 'disagree', 'man', 'woman', 'equal')),
  add constraint task2_opinions_final_choice_check check (final_choice in ('agree', 'disagree', 'man', 'woman', 'equal')),
  add constraint task2_opinions_ai_position_check check (ai_position in ('agree', 'disagree', 'man', 'woman'));

comment on column public.task2_opinions.initial_choice is 'Task 2 initial answer to the autonomous-vehicle statement: agree (그렇다) / disagree (아니다). Older rows may hold man/woman/equal from the previous topic.';
comment on column public.task2_opinions.initial_reason is 'Participant-written reason submitted with the initial choice.';
