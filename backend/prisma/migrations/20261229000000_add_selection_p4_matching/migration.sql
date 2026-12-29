-- Selection P4：教师课题优先级（D1 方案 A）与匹配快照/结果

-- CreateTable
CREATE TABLE `teacher_topic_priorities` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NOT NULL,
    `priority` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_topic_priority_round_teacher_topic`(`round_id`, `teacher_profile_id`, `topic_id`),
    UNIQUE INDEX `uk_topic_priority_round_teacher_rank`(`round_id`, `teacher_profile_id`, `priority`),
    INDEX `idx_topic_priority_round_teacher`(`batch_id`, `round_id`, `teacher_profile_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `selection_match_runs` (
    `id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `run_no` INTEGER NOT NULL,
    `status` ENUM('SUCCEEDED', 'SUPERSEDED', 'FAILED') NOT NULL DEFAULT 'SUCCEEDED',
    `algorithm_version` VARCHAR(32) NOT NULL,
    `input_hash` CHAR(64) NOT NULL,
    `input_snapshot` JSON NOT NULL,
    `output_snapshot` JSON NOT NULL,
    `statistics` JSON NOT NULL,
    `trigger_type` VARCHAR(16) NOT NULL,
    `triggered_by_id` CHAR(36) NULL,
    `started_at` DATETIME(3) NOT NULL,
    `finished_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_match_runs_round_run_no`(`round_id`, `run_no`),
    INDEX `idx_match_runs_round_status`(`round_id`, `status`, `run_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `selection_match_results` (
    `id` CHAR(36) NOT NULL,
    `run_id` CHAR(36) NOT NULL,
    `round_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `batch_student_id` CHAR(36) NOT NULL,
    `topic_id` CHAR(36) NULL,
    `teacher_profile_id` CHAR(36) NULL,
    `outcome` ENUM('MATCHED', 'UNMATCHED', 'CONFLICT') NOT NULL,
    `student_priority` INTEGER NULL,
    `teacher_rank` INTEGER NULL,
    `reason_code` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_match_results_run_student`(`run_id`, `batch_student_id`),
    UNIQUE INDEX `uk_match_results_run_topic`(`run_id`, `topic_id`),
    INDEX `idx_match_results_run_outcome`(`run_id`, `outcome`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `teacher_topic_priorities` ADD CONSTRAINT `teacher_topic_priorities_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_topic_priorities` ADD CONSTRAINT `teacher_topic_priorities_batch_topic_fkey` FOREIGN KEY (`batch_id`, `topic_id`) REFERENCES `topics`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `teacher_topic_priorities` ADD CONSTRAINT `teacher_topic_priorities_teacher_profile_id_fkey` FOREIGN KEY (`teacher_profile_id`) REFERENCES `teacher_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_match_runs` ADD CONSTRAINT `selection_match_runs_batch_round_fkey` FOREIGN KEY (`batch_id`, `round_id`) REFERENCES `selection_rounds`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_match_results` ADD CONSTRAINT `selection_match_results_run_id_fkey` FOREIGN KEY (`run_id`) REFERENCES `selection_match_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_match_results` ADD CONSTRAINT `selection_match_results_batch_student_fkey` FOREIGN KEY (`batch_id`, `batch_student_id`) REFERENCES `batch_students`(`batch_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `selection_match_results` ADD CONSTRAINT `selection_match_results_topic_id_fkey` FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
