-- Selection P3：教师拟接收名单主体与明细（支持空名单持久化与 revision 并发控制）

-- CreateTable
CREATE TABLE `teacher_shortlists` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `saved_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `saved_by_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_shortlists_round_teacher`(`batch_id`, `round_id`, `teacher_profile_id`),
    UNIQUE INDEX `uk_teacher_shortlists_batch_round_topic`(`batch_id`, `round_id`, `topic_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `teacher_shortlist_items` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `rank` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_shortlist_items_student`(`batch_id`, `round_id`, `batch_student_id`),
    UNIQUE INDEX `uk_shortlist_items_student`(`batch_id`, `round_id`, `topic_id`, `batch_student_id`),
    UNIQUE INDEX `uk_shortlist_items_rank`(`batch_id`, `round_id`, `topic_id`, `rank`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `teacher_shortlists` ADD CONSTRAINT `teacher_shortlists_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_shortlists` ADD CONSTRAINT `teacher_shortlists_batch_topic_fkey` FOREIGN KEY (`batch_id`, `topic_id`) REFERENCES `topics`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_shortlists` ADD CONSTRAINT `teacher_shortlists_teacher_profile_id_fkey` FOREIGN KEY (`teacher_profile_id`) REFERENCES `teacher_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_shortlist_items` ADD CONSTRAINT `teacher_shortlist_items_shortlist_fkey` FOREIGN KEY (`batch_id`, `round_id`, `topic_id`) REFERENCES `teacher_shortlists`(`batch_id`, `round_id`, `topic_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_shortlist_items` ADD CONSTRAINT `teacher_shortlist_items_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
