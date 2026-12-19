-- CreateTable
CREATE TABLE `topics` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `status` ENUM('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'WITHDRAWN', 'CLOSED') NOT NULL DEFAULT 'DRAFT',
    `current_version` INT NOT NULL,
    `published_version` INT NULL,
    `submitted_at` DATETIME(3) NULL,
    `published_at` DATETIME(3) NULL,
    `closed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_topics_batch_code`(`batch_id`, `code`),
    INDEX `idx_topics_batch_status`(`batch_id`, `status`),
    INDEX `idx_topics_teacher_batch`(`teacher_profile_id`, `batch_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `topic_versions` (
    `id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `version` INT NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `abstract` TEXT NOT NULL,
    `category` VARCHAR(64) NULL,
    `research_direction` VARCHAR(200) NULL,
    `objectives` TEXT NULL,
    `requirements` TEXT NULL,
    `expected_results` TEXT NULL,
    `change_note` VARCHAR(500) NULL,
    `operator_user_id` CHAR(36) NOT NULL,
    `status` ENUM('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'RETURNED') NOT NULL DEFAULT 'DRAFT',
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_topic_versions_topic_version`(`topic_id`, `version`),
    INDEX `idx_topic_versions_topic_status`(`topic_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `topic_reviews` (
    `id` CHAR(36) NOT NULL,
    `topic_version_id` CHAR(36) NOT NULL,
    `reviewer_user_id` CHAR(36) NOT NULL,
    `decision` ENUM('APPROVED', 'RETURNED') NOT NULL,
    `comment` VARCHAR(1000) NULL,
    `reviewed_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_topic_reviews_version_reviewer`(`topic_version_id`, `reviewer_user_id`),
    INDEX `idx_topic_reviews_reviewer_time`(`reviewer_user_id`, `reviewed_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `topics` ADD CONSTRAINT `topics_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `topics` ADD CONSTRAINT `topics_teacher_profile_id_fkey` FOREIGN KEY (`teacher_profile_id`) REFERENCES `teacher_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `topic_versions` ADD CONSTRAINT `topic_versions_topic_id_fkey` FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `topic_versions` ADD CONSTRAINT `topic_versions_operator_user_id_fkey` FOREIGN KEY (`operator_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `topic_reviews` ADD CONSTRAINT `topic_reviews_topic_version_id_fkey` FOREIGN KEY (`topic_version_id`) REFERENCES `topic_versions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `topic_reviews` ADD CONSTRAINT `topic_reviews_reviewer_user_id_fkey` FOREIGN KEY (`reviewer_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
