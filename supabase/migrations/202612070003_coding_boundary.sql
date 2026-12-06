-- 코딩마다 '경계' 표시: 판단 근거가 애매한 경계 사례임을 표시해, 합의·매뉴얼 논의 때 다시 봅니다.
-- (코딩 매뉴얼: "근거가 부족하면 메모에 경계 표시")

alter table public.codings add column if not exists boundary boolean not null default false;
