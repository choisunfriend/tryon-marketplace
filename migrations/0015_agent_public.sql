-- ============================================================================
-- (2026-12-05) 에이전트 출입구 공개 모드 — 키 없는 요청을 기록할 'ag_public' 행
-- 실행 (한 번만, 다시 돌려도 무해):
--   npx wrangler d1 execute tryon-marketplace-db --remote --file=migrations/0015_agent_public.sql
-- key_hash 는 64자리 16진수가 아니라서 어떤 키와도 맞지 않음(이 행으로 로그인 불가)
-- ============================================================================
INSERT OR IGNORE INTO agent_clients (id, name, key_hash, status, created_at)
VALUES ('ag_public', '공개(키 없음)', 'public-no-key', 'active', '2026-12-05T00:00:00.000Z');
