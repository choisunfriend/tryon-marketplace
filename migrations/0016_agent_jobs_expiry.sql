-- ============================================================================
-- (2026-12-05) 만료된 입어 보기 작업을 빨리 찾아 지우는 색인 (src/lib/agent-gateway.ts createTryon)
-- 실행 (한 번만, 다시 돌려도 무해):
--   npx wrangler d1 execute tryon-marketplace-db --remote --file=migrations/0016_agent_jobs_expiry.sql
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_agent_jobs_expires ON agent_tryon_jobs(expires_at);
