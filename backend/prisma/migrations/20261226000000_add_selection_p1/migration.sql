-- Selection P1：选择轮次与参与范围（显式配置 + 模式互斥 + 批次复合外键）

-- CreateTable
CREATE TABLE `selection_rounds` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_no` INTEGER NOT NULL DEFAULT 1,
    `preference_start_at` DATETIME(3) NOT NULL,
    `preference_end_at` DATETIME(3) NOT NULL,
    `teacher_start_at` DATETIME(3) NOT NULL,
    `teacher_end_at` DATETIME(3) NOT NULL,
    `self_select_teacher_end_at` DATETIME(3) NULL,
    `coordination_start_at` DATETIME(3) NULL,
    `publish_deadline_at` DATETIME(3) NULL,
    `participation_configured_at` DATETIME(3) NULL,
    `participation_configured_by_id` CHAR(36) NULL,
    `participation_locked_at` DATETIME(3) NULL,
    `participation_locked_by_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `created_by_id` CHAR(36) NOT NULL,

    INDEX `selection_rounds_batch_id_participation_locked_at_idx`(`batch_id`, `participation_locked_at`),
    UNIQUE INDEX `uk_selection_rounds_batch_id`(`batch_id`, `id`),
    UNIQUE INDEX `uk_selection_rounds_batch_round`(`batch_id`, `round_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `selection_participations` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `mode` ENUM('BIDIRECTIONAL', 'SELF_SELECTION') NOT NULL,
    `status` ENUM('ACTIVE', 'EXCLUDED') NOT NULL DEFAULT 'ACTIVE',
    `configured_by_id` CHAR(36) NOT NULL,
    `configured_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_participation_round_mode`(`batch_id`, `round_id`, `mode`, `status`),
    UNIQUE INDEX `uk_participation_round_student`(`batch_id`, `round_id`, `batch_student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `uk_topics_batch_id` ON `topics`(`batch_id`, `id`);

-- AddForeignKey
ALTER TABLE `selection_rounds` ADD CONSTRAINT `selection_rounds_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_participations` ADD CONSTRAINT `selection_participations_batch_id_round_id_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_participations` ADD CONSTRAINT `selection_participations_batch_id_batch_student_id_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
