-- 순종(Y) 코딩에 '의견 탐색/질문' 표시를 붙입니다.
-- 순종 안에 상대의 의견·판단 근거를 묻는 질문이 섞여 있어, 나중에 그 부분을 빼고도 분석(민감도 분석)하기 위한 표시입니다.
-- 기존 코딩은 모두 표시 없음(false)으로 시작합니다. 다시 실행해도 안전합니다.
alter table public.codings add column if not exists inquiry boolean not null default false;

comment on column public.codings.inquiry is '순종(yielding) 코딩 중 의견 탐색/질문에 해당하면 true. 합의 최종값은 coding_consensus.final_labels에 yielding#inquiry 표시로 저장';
