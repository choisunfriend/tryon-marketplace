-- (2026-12-17) App Store 가이드라인 1.2 — 신고 · 숨김 · 입점사 정지
-- 실행: npx wrangler d1 execute <DB 이름> --remote --file=migrations/0010_ugc_safety.sql

-- 손님이 보낸 신고. 사진·개인정보는 받지 않습니다(신고 대상 id · 사유 · 메모만).
CREATE TABLE IF NOT EXISTS ugc_reports (
  id           TEXT PRIMARY KEY,
  target_type  TEXT NOT NULL,              -- 'salon_style' | 'salon'
  target_id    TEXT NOT NULL,
  salon_id     TEXT,
  reason       TEXT NOT NULL,              -- sexual | violence | hate | ip | spam | other
  note         TEXT,
  reporter     TEXT,                       -- IP 해시(같은 사람 중복 신고 판별용)
  status       TEXT NOT NULL DEFAULT 'open',  -- open | dismissed | removed
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at  TEXT,
  resolved_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_ugc_reports_status ON ugc_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_ugc_reports_target ON ugc_reports(target_type, target_id);

-- 숨긴 콘텐츠. 자동 숨김(신고 누적)과 운영자 삭제 모두 여기에 기록합니다.
CREATE TABLE IF NOT EXISTS ugc_hidden (
  target_type  TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  reason       TEXT NOT NULL,              -- auto_reports | admin | keyword
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (target_type, target_id)
);

-- 입점사(미용실) 정지 — 1 이면 그 미용실의 스타일이 모두 목록에서 빠지고 업로드도 막힙니다.
ALTER TABLE stores ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stores ADD COLUMN warnings  INTEGER NOT NULL DEFAULT 0;
