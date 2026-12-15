-- 관리자가 참가자의 참여를 중단(철회)·재개할 수 있게 합니다.
-- 중단해도 진행 기록(status, task2_status)은 그대로 두고 withdrawn_at만 채웁니다. 재개하면 비웁니다.
-- 중단하면 진행 중이던 세션은 sessions.status = 'withdrawn'이 되어 채팅·저장이 막히고, 재개하면 'active'로 돌아갑니다.
-- 다시 실행해도 안전합니다.
alter table public.participant_codes add column if not exists withdrawn_at timestamptz;

comment on column public.participant_codes.withdrawn_at is '관리자가 참여를 중단한 시각. 값이 있으면 이 코드로 들어올 수 없음. 재개하면 null';
