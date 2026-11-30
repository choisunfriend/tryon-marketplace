-- (2026-11-30) 예시(데모) 미용실 — 지도에 "예시 · 제휴 미용실 모집 중" 표시, 예약은 받지 않음
--   관리자 화면 → 미용실 → 수정 → 「예시 미용실」 체크로 켜고 끔
ALTER TABLE salons ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;

-- 지금 있는 샘플 미용실을 예시로 바꾸고, 이름·설명·시술명의 "sample" 글자를 정리
UPDATE salons SET is_demo = 1 WHERE name LIKE '%Sample%' OR name LIKE '%샘플%';
UPDATE salons SET name = TRIM(REPLACE(REPLACE(name, 'Sample ', 'Demo '), '샘플', '예시')) WHERE is_demo = 1;
UPDATE salons SET description = NULL WHERE is_demo = 1 AND description LIKE '%ample salon for testing%';
UPDATE salon_styles SET name = TRIM(REPLACE(REPLACE(name, '(sample)', ''), '(샘플)', ''))
 WHERE salon_id IN (SELECT id FROM salons WHERE is_demo = 1);
