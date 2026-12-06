-- 대화 코딩: AI의 첫 메시지도 코딩할 수 있게 합니다.
-- 첫 메시지는 화면에 고정 문구로만 보여 주고 messages 테이블에 저장하지 않으므로,
-- 서버가 음수 id(-1: 과제 1, -2: 과제 2)로 다시 만들어 코딩 화면에 보여 줍니다 (lib/coding.js).
-- 그래서 codings.message_id가 messages를 가리키는 외래 키를 풀고, 저장된 메시지(양수)나 첫 메시지(-1, -2)만 허용합니다.
-- 참가자 세션이 지워지면 코딩도 함께 지워지는 동작은 codings.session_id 외래 키로 그대로 유지됩니다.

begin;

alter table public.codings drop constraint if exists codings_message_id_fkey;

alter table public.codings drop constraint if exists codings_message_id_check;
alter table public.codings add constraint codings_message_id_check check (message_id > 0 or message_id in (-1, -2));

commit;
