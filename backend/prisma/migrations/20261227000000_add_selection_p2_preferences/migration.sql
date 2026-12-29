-- Selection P2：学生志愿、志愿明细与提交历史

-- CreateTable
CREATE TABLE `student_preferences` (
    `id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `status` ENUM('SUBMITTED', 'LOCKED', 'WITHDRAWN') NOT NULL DEFAULT 'SUBMITTED',
    `version` INTEGER NOT NULL DEFAULT 1,
    `preference_count` INTEGER NOT NULL,
    `risk_acknowledged_at` DATETIME(3) NULL,
    `risk_acknowledged_by_id` CHAR(36) NULL,
    `submitted_at` DATETIME(3) NULL,
    `locked_at` DATETIME(3) NULL,
    `unlocked_at` DATETIME(3) NULL,
    `unlocked_by_id` CHAR(36) NULL,
    `unlock_reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_student_preferences_round_status`(`batch_id`, `round_id`, `status`),
    UNIQUE INDEX `uk_student_preferences_batch_round_student`(`batch_id`, `round_id`, `batch_student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `student_preference_items` (
    `id` CHAR(36) NOT NULL,
    `preference_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `priority` INTEGER NOT NULL,
    `topic_version` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_preference_items_round_topic`(`round_id`, `topic_id`),
    UNIQUE INDEX `uk_preference_item_priority`(`preference_id`, `priority`),
    UNIQUE INDEX `uk_preference_item_topic`(`preference_id`, `topic_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `student_preference_history` (
    `id` CHAR(36) NOT NULL,
    `preference_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL,
    `event_type` VARCHAR(32) NOT NULL,
    `preference_count` INTEGER NOT NULL,
    `risk_acknowledged_at` DATETIME(3) NULL,
    `snapshot` JSON NOT NULL,
    `actor_type` ENUM('USER', 'SYSTEM') NOT NULL,
    `actor_user_id` CHAR(36) NULL,
    `reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_pref_history_round_student`(`round_id`, `batch_student_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `student_preferences` ADD CONSTRAINT `student_preferences_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_preferences` ADD CONSTRAINT `student_preferences_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_preference_items` ADD CONSTRAINT `student_preference_items_preference_fkey` FOREIGN KEY (`preference_id`) REFERENCES `student_preferences`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_preference_items` ADD CONSTRAINT `student_preference_items_batch_topic_fkey` FOREIGN KEY (`batch_id`, `topic_id`) REFERENCES `topics`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_preference_history` ADD CONSTRAINT `student_preference_history_preference_fkey` FOREIGN KEY (`preference_id`) REFERENCES `student_preferences`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
