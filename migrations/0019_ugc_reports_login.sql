-- (2026-12-18) 신고 — 로그인한 손님만 · 의상(상품)도 신고 대상 · 입점사 id 를 따로 저장
-- 실행: npx wrangler d1 execute <DB 이름> --remote --file=migrations/0019_ugc_reports_login.sql
--   (0010_ugc_safety.sql 을 먼저 실행)
--
-- · target_type 에 'product'(의상)가 추가됩니다. 컬럼 제약이 없어 표는 그대로입니다.
-- · reporter 는 이제 IP 해시가 아니라 로그인한 손님 id 입니다.
-- · store_id = 신고 대상을 올린 입점사(stores.id). 경고·정지는 이 입점사에 걸립니다.
--   (예전 salon_id 는 미용실(salons.id)이라 stores 와 맞지 않았음)
-- · 정지는 stores.status = 'suspended' 를 씁니다(공개 목록·앱 API 가 이미 st.status = 'active' 만 보여 줌).

ALTER TABLE ugc_reports ADD COLUMN store_id TEXT;
CREATE INDEX IF NOT EXISTS idx_ugc_reports_reporter ON ugc_reports(reporter, target_type, target_id);

-- 0010 의 stores.suspended 로 정지했던 입점사가 있으면 status 로 옮김
UPDATE stores SET status = 'suspended' WHERE suspended = 1 AND status = 'active';
