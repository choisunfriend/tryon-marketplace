-- ============================================================================
-- (2026-12-14) 입어 보기 결과(그림·영상)를 받을 수 있는 주소 — 키 없이 주소만 등록
--   결과는 저장하지 않고 이 주소(또는 그 아래 경로)로만 바로 넘김. 등록 안 된 주소는 거절.
-- 실행 (한 번만):
--   npx wrangler d1 execute tryon-marketplace-db --remote --file=migrations/0018_agent_callback.sql
-- 파트너 주소 등록 (https 만):
--   INSERT INTO agent_callbacks (url, partner, status, created_at)
--   VALUES ('https://partner.example/stylepeek/result', 'Muse', 'active', datetime('now'));
-- 끄기: UPDATE agent_callbacks SET status = 'off' WHERE url = '…';
-- ============================================================================
CREATE TABLE IF NOT EXISTS agent_callbacks (
  url        TEXT PRIMARY KEY,
  partner    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);
