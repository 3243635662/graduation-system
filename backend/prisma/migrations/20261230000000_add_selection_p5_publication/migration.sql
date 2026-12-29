-- Selection P5：协调决定、人工调剂、退出审批与正式课题分配

-- AlterTable
ALTER TABLE `selection_rounds` ADD COLUMN `published_at` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `selection_exit_records` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `exit_type` ENUM('STUDENT_WITHDRAW', 'ADMIN_EXCLUDE') NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `reason` VARCHAR(500) NOT NULL,
    `requested_by_id` CHAR(36) NOT NULL,
    `approved_by_id` CHAR(36) NULL,
    `approved_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_exit_records_round_status`(`batch_id`, `round_id`, `status`),
    UNIQUE INDEX `uk_exit_records_round_student`(`batch_id`, `round_id`, `batch_student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `manual_adjustments` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `from_topic_id` CHAR(36) NULL,
    `to_topic_id` CHAR(36) NOT NULL,
    `target_teacher_profile_id` CHAR(36) NOT NULL,
    `status` ENUM('PROPOSED', 'STUDENT_CONFIRMED', 'TEACHER_CONFIRMED', 'BOTH_CONFIRMED', 'ADMIN_CONFIRMED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PROPOSED',
    `proposed_by_id` CHAR(36) NOT NULL,
    `proposed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `proposed_reason` VARCHAR(500) NOT NULL,
    `student_confirmed_at` DATETIME(3) NULL,
    `teacher_confirmed_at` DATETIME(3) NULL,
    `admin_confirmed_at` DATETIME(3) NULL,
    `admin_confirmed_by_id` CHAR(36) NULL,
    `reject_reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_adjustments_round_status`(`batch_id`, `round_id`, `status`),
    INDEX `idx_adjustments_round_student`(`batch_id`, `round_id`, `batch_student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `selection_coordination_decisions` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `decision_type` ENUM('ADOPT_MATCH', 'MANUAL_ASSIGN', 'EXIT_CONFIRMED') NOT NULL,
    `topic_id` CHAR(36) NULL,
    `resolution_ref_id` CHAR(36) NULL,
    `reason` VARCHAR(500) NULL,
    `decided_by_id` CHAR(36) NOT NULL,
    `decided_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_coordination_round_type`(`batch_id`, `round_id`, `decision_type`),
    UNIQUE INDEX `uk_coordination_round_student`(`batch_id`, `round_id`, `batch_student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `student_topic_assignments` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `student_profile_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `source` ENUM('SELECTION', 'SELF_SELECTION', 'MANUAL_ADJUSTMENT', 'IMPORT') NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `match_run_id` CHAR(36) NULL,
    `published_by_id` CHAR(36) NOT NULL,
    `effective_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_sta_batch_student`(`batch_id`, `batch_student_id`),
    UNIQUE INDEX `uk_sta_batch_topic`(`batch_id`, `topic_id`),
    INDEX `idx_sta_batch_teacher`(`batch_id`, `teacher_profile_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `student_topic_assignment_history` (
    `id` CHAR(36) NOT NULL,
    `assignment_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `student_profile_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `source` ENUM('SELECTION', 'SELF_SELECTION', 'MANUAL_ADJUSTMENT', 'IMPORT') NOT NULL,
    `effective_at` DATETIME(3) NOT NULL,
    `released_at` DATETIME(3) NOT NULL,
    `released_by_id` CHAR(36) NULL,
    `release_reason` VARCHAR(255) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_sta_history_student`(`batch_student_id`, `released_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `selection_exit_records` ADD CONSTRAINT `selection_exit_records_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_exit_records` ADD CONSTRAINT `selection_exit_records_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manual_adjustments` ADD CONSTRAINT `manual_adjustments_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manual_adjustments` ADD CONSTRAINT `manual_adjustments_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manual_adjustments` ADD CONSTRAINT `manual_adjustments_batch_to_topic_fkey` FOREIGN KEY (`batch_id`, `to_topic_id`) REFERENCES `topics`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_coordination_decisions` ADD CONSTRAINT `selection_coord_dec_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_coordination_decisions` ADD CONSTRAINT `selection_coord_dec_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_topic_assignments` ADD CONSTRAINT `student_topic_assign_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_topic_assignments` ADD CONSTRAINT `student_topic_assign_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `student_topic_assignments` ADD CONSTRAINT `student_topic_assign_batch_topic_fkey` FOREIGN KEY (`batch_id`, `topic_id`) REFERENCES `topics`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
