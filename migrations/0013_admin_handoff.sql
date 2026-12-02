-- (2026-12-02) 판매자 앱 → 웹 관리자 자동 로그인 1회용 입장권 (2분) — /api/seller/handoff
-- 라우트가 처음 쓸 때 CREATE TABLE IF NOT EXISTS 로 직접 만들므로, 이 파일은 기록용(직접 적용해도 무해)
CREATE TABLE IF NOT EXISTS admin_handoff (id TEXT PRIMARY KEY, token TEXT NOT NULL, next TEXT NOT NULL, created_at INTEGER NOT NULL);
