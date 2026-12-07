-- 다시 갈 의향은 맛 별점 2.5 이상 (전에는 3.0 이상, 2026-12-07 별점 기준표). 쌓인 수를 새 기준으로 다시 센다
UPDATE `restaurant_stat` s
SET `revisit_intent_count` = (
  SELECT COUNT(*) FROM `review` r
  WHERE r.`restaurant_id` = s.`restaurant_id` AND r.`status` = 'A' AND r.`overall_score` >= 2.5
);
