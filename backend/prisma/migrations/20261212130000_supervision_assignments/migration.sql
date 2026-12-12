-- 师生指导关系：当前表只保存生效关系，撤销写入不可变历史

CREATE TABLE `supervision_assignments` (
    `id` CHAR(36) NOT NULL,
    `student_profile_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `is_primary` BOOLEAN NOT NULL DEFAULT true,
    `source` ENUM('BIDIRECTIONAL', 'MANUAL', 'IMPORT') NOT NULL DEFAULT 'MANUAL',
    `valid_from` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `valid_until` DATETIME(3) NULL,
    `assigned_by` CHAR(36) NULL,
    `created_by` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `uk_supervision_student_batch_primary`(`student_profile_id`, `batch_id`, `is_primary`),
    INDEX `supervision_assignments_teacher_profile_id_batch_id_idx`(`teacher_profile_id`, `batch_id`),
    INDEX `supervision_assignments_batch_id_idx`(`batch_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supervision_assignment_history` (
    `id` CHAR(36) NOT NULL,
    `assignment_id` CHAR(36) NOT NULL,
    `student_profile_id` CHAR(36) NOT NULL,
    `teacher_profile_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `is_primary` BOOLEAN NOT NULL,
    `source` ENUM('BIDIRECTIONAL', 'MANUAL', 'IMPORT') NOT NULL,
    `valid_from` DATETIME(3) NOT NULL,
    `valid_until` DATETIME(3) NULL,
    `assigned_by` CHAR(36) NULL,
    `revoked_at` DATETIME(3) NOT NULL,
    `revoked_by` CHAR(36) NULL,
    `revocation_reason` ENUM('MANUAL', 'REASSIGNED', 'BATCH_CLOSED', 'QUALIFICATION_LOST') NOT NULL,
    `reason` VARCHAR(255) NULL,

    INDEX `supervision_assignment_history_student_batch_idx`(`student_profile_id`, `batch_id`),
    INDEX `supervision_assignment_history_teacher_batch_idx`(`teacher_profile_id`, `batch_id`),
    INDEX `supervision_assignment_history_assignment_id_idx`(`assignment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `supervision_assignments`
    ADD CONSTRAINT `supervision_assignments_student_profile_id_fkey`
    FOREIGN KEY (`student_profile_id`) REFERENCES `student_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supervision_assignments`
    ADD CONSTRAINT `supervision_assignments_teacher_profile_id_fkey`
    FOREIGN KEY (`teacher_profile_id`) REFERENCES `teacher_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supervision_assignments`
    ADD CONSTRAINT `supervision_assignments_batch_id_fkey`
    FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `supervision_assignment_history`
    ADD CONSTRAINT `supervision_assignment_history_student_profile_id_fkey`
    FOREIGN KEY (`student_profile_id`) REFERENCES `student_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supervision_assignment_history`
    ADD CONSTRAINT `supervision_assignment_history_teacher_profile_id_fkey`
    FOREIGN KEY (`teacher_profile_id`) REFERENCES `teacher_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supervision_assignment_history`
    ADD CONSTRAINT `supervision_assignment_history_batch_id_fkey`
    FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
