-- ============================================================================
-- (2026-12-26) 규격 평가 — 예약한 손님이 정해진 항목만 골라 남기는 시술 평가 (자유 글 없음)
--   에이전트는 search_hair_styles 결과의 feedback 으로 요약만 읽습니다 (src/lib/service-reviews.ts)
-- 실행 (한 번만, 다시 돌려도 무해):
--   npx wrangler d1 execute tryon-marketplace-db --remote --file=migrations/0020_service_reviews.sql
-- 이름·연락처·고객 번호는 넣지 않습니다. 기존 테이블은 바꾸지 않습니다.
-- ============================================================================
CREATE TABLE IF NOT EXISTS service_reviews (
  booking_id    TEXT PRIMARY KEY,                 -- 예약당 한 번
  salon_id      TEXT NOT NULL,
  style_id      TEXT,                             -- 시술을 안 고른 예약(상담)은 NULL → 미용실 요약에만 들어감
  form_version  INTEGER NOT NULL DEFAULT 1,       -- 질문이 바뀌면 올림(옛 답과 섞이지 않게)
  preview_match TEXT NOT NULL CHECK (preview_match IN ('similar','slightly_different','very_different','not_used')),
  satisfaction  INTEGER NOT NULL CHECK (satisfaction BETWEEN 1 AND 5),
  communication TEXT NOT NULL CHECK (communication IN ('good','ok','poor')),
  price         TEXT NOT NULL CHECK (price IN ('as_quoted','extra_told','extra_not_told')),
  hair_type     TEXT NOT NULL CHECK (hair_type IN ('straight','wavy','curly','unknown')),
  thickness     TEXT NOT NULL CHECK (thickness IN ('fine','medium','coarse','unknown')),
  density       TEXT NOT NULL CHECK (density IN ('low','medium','high','unknown')),
  upkeep        TEXT CHECK (upkeep IN ('easy','ok','hard')),   -- 선택
  issues        TEXT NOT NULL DEFAULT '[]',       -- 선택: 정해진 코드의 JSON 배열
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_service_reviews_style ON service_reviews(style_id);
CREATE INDEX IF NOT EXISTS idx_service_reviews_salon ON service_reviews(salon_id);
