-- 프로필 링크 (2026-12-10): 소개글 아래 이름만 링크로 보여 준다 (예: 내 블로그 → https://…)
ALTER TABLE `member`
  ADD COLUMN `link_url` VARCHAR(255) NULL AFTER `bio`,
  ADD COLUMN `link_name` VARCHAR(20) NULL AFTER `link_url`;
