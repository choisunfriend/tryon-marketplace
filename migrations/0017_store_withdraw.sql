-- (2026-12-08) 판매자(입점사) 탈퇴 시각 — POST/DELETE /api/seller/account 가 씀 (src/lib/store-withdraw.ts)
--   이 컬럼이 없어도 탈퇴는 됨(상태 정지 + review_note '탈퇴'), 언제 탈퇴했는지 기록용
-- 실행 (한 번만): npx wrangler d1 execute tryon-marketplace-db --remote --file=migrations/0017_store_withdraw.sql
ALTER TABLE stores ADD COLUMN withdrawn_at TEXT;
