-- 회원가입 추천 설문 (2026-12-07): 새로운 곳 vs 가던 곳, 얼마나 멀리까지. 맞춤 퀘스트·첫 추천 맛집에 쓰고 방문 기록이 쌓이면 기록과 섞는다
ALTER TABLE `member`
  ADD COLUMN `explore_pref` CHAR(1) NOT NULL DEFAULT 'B' AFTER `weight_price`,
  ADD COLUMN `distance_pref` CHAR(1) NOT NULL DEFAULT 'D' AFTER `explore_pref`;
ALTER TABLE `member` ADD CONSTRAINT `member_explore_pref_chk` CHECK (explore_pref in ('N','B','F'));
ALTER TABLE `member` ADD CONSTRAINT `member_distance_pref_chk` CHECK (distance_pref in ('W','D','G'));
