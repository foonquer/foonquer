-- 프로필 링크 여러 개 (2026-12-10): link_url·link_name 한 쌍을 links JSON 배열(최대 3개)로 옮긴다
ALTER TABLE `member` ADD COLUMN `links` JSON NULL AFTER `bio`;

UPDATE `member`
SET `links` = JSON_ARRAY(JSON_OBJECT('url', `link_url`, 'name', `link_name`))
WHERE `link_url` IS NOT NULL AND `link_name` IS NOT NULL;

ALTER TABLE `member`
  DROP COLUMN `link_url`,
  DROP COLUMN `link_name`;
