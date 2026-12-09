-- 가게 정보 제보 (2026-12-09): 공공데이터로 가져오지 못한 가게를 사용자가 알려 주고, 운영자가 확인해서 등록한다
CREATE TABLE `restaurant_request` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `kakao_place_id` VARCHAR(20) NULL,
    `name` VARCHAR(100) NOT NULL,
    `category_id` INTEGER NOT NULL,
    `road_address` VARCHAR(255) NOT NULL,
    `business_hours` JSON NULL,
    `menu` VARCHAR(100) NULL,
    `memo` VARCHAR(200) NULL,
    `photo_key` VARCHAR(255) NULL,
    `lat` DECIMAL(10, 7) NOT NULL,
    `lng` DECIMAL(10, 7) NOT NULL,
    `status` CHAR(1) NOT NULL DEFAULT 'P',
    `restaurant_id` BIGINT NULL,
    `reject_reason` VARCHAR(255) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `reg_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `restaurant_request_status_idx`(`status`, `reg_date`),
    INDEX `restaurant_request_user_idx`(`user_id`, `reg_date`),
    INDEX `restaurant_request_kakao_idx`(`kakao_place_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `restaurant_request_status_chk` CHECK (status IN ('P', 'A', 'R'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `restaurant_request` ADD CONSTRAINT `restaurant_request_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `member`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `restaurant_request` ADD CONSTRAINT `restaurant_request_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `restaurant_request` ADD CONSTRAINT `restaurant_request_restaurant_id_fkey` FOREIGN KEY (`restaurant_id`) REFERENCES `restaurant`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 제보한 가게가 등록되면 +50P (배포 seed도 같은 값을 넣는다)
INSERT IGNORE INTO `reward_policy` (`reason`, `point`, `exp`, `daily_limit`, `description`) VALUES ('RESTAURANT_REQUEST', 50, 0, NULL, '가게 제보 등록');
