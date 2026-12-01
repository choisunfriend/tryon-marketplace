-- (2026-12-01) 판매자 앱 푸시 알림 — 기기 토큰(FCM) 저장
--   판매자 앱(360shot APK · 나중에 iOS)이 로그인하면 /api/seller/push 로 등록
--   서버가 입점 승인·거절, 새 예약·예약 취소 때 그 입점사 계정의 기기들로 보냄 (src/lib/push.ts)
--   토큰이 만료되면(FCM UNREGISTERED) 보낼 때 자동으로 지움
CREATE TABLE IF NOT EXISTS push_devices (
  token       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,          -- store_users.id
  store_id    TEXT,                   -- stores.id (platform 계정은 NULL)
  platform    TEXT NOT NULL DEFAULT 'android',  -- android | ios | web
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_devices_store ON push_devices(store_id);
CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id);
