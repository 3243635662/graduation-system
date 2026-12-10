-- AlterTable
ALTER TABLE `file_objects` MODIFY `purpose` ENUM('ORGANIZATION_IMPORT_SOURCE', 'STUDENT_BATCH_IMPORT_SOURCE', 'THESIS_SUBMISSION', 'OPENING_REPORT', 'TASK_DOCUMENT', 'DEFENSE_MATERIAL', 'GENERAL_ATTACHMENT') NOT NULL;

-- CreateTable
CREATE TABLE `graduation_batches` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `academic_year` INTEGER NOT NULL,
    `status` ENUM('DRAFT', 'UPCOMING', 'ACTIVE', 'COMPLETED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT',
    `start_at` DATETIME(3) NULL,
    `end_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `created_by` CHAR(36) NULL,

    UNIQUE INDEX `graduation_batches_code_key`(`code`),
    INDEX `graduation_batches_status_academic_year_idx`(`status`, `academic_year`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `batch_students` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `student_profile_id` CHAR(36) NOT NULL,
    `status` ENUM('ACTIVE', 'WITHDRAWN', 'COMPLETED') NOT NULL DEFAULT 'ACTIVE',
    `joined_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,
    `source_import_job_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `created_by` CHAR(36) NULL,

    INDEX `batch_students_student_profile_id_status_idx`(`student_profile_id`, `status`),
    INDEX `batch_students_batch_id_status_idx`(`batch_id`, `status`),
    UNIQUE INDEX `uk_batch_students_batch_student`(`batch_id`, `student_profile_id`),
    UNIQUE INDEX `uk_batch_students_batch_id`(`batch_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_jobs` (
    `id` CHAR(36) NOT NULL,
    `type` ENUM('STUDENT_BATCH_ROSTER') NOT NULL,
    `status` ENUM('PENDING', 'VALIDATING', 'PREVIEWED', 'IMPORTING', 'SUCCEEDED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `batch_id` CHAR(36) NULL,
    `file_id` CHAR(36) NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `file_size_bytes` BIGINT NOT NULL,
    `file_sha256` CHAR(64) NULL,
    `provider` ENUM('LOCAL', 'QINIU_S3') NOT NULL,
    `total_rows` INTEGER NOT NULL DEFAULT 0,
    `valid_rows` INTEGER NOT NULL DEFAULT 0,
    `existing_rows` INTEGER NOT NULL DEFAULT 0,
    `invalid_rows` INTEGER NOT NULL DEFAULT 0,
    `inserted_rows` INTEGER NOT NULL DEFAULT 0,
    `skipped_rows` INTEGER NOT NULL DEFAULT 0,
    `sheet_names` JSON NULL,
    `parse_errors` JSON NULL,
    `error_message` VARCHAR(500) NULL,
    `created_by` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `previewed_at` DATETIME(3) NULL,
    `confirmed_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,

    INDEX `import_jobs_batch_id_created_at_idx`(`batch_id`, `created_at`),
    INDEX `import_jobs_type_status_idx`(`type`, `status`),
    INDEX `import_jobs_created_by_created_at_idx`(`created_by`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_rows` (
    `id` CHAR(36) NOT NULL,
    `job_id` CHAR(36) NOT NULL,
    `row_number` INTEGER NOT NULL,
    `sheet_name` VARCHAR(64) NULL,
    `raw_data` JSON NOT NULL,
    `normalized_data` JSON NOT NULL,
    `status` ENUM('VALID', 'EXISTING', 'INVALID') NOT NULL,
    `error_code` VARCHAR(64) NULL,
    `error_message` VARCHAR(500) NULL,
    `student_profile_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `import_rows_job_id_status_idx`(`job_id`, `status`),
    UNIQUE INDEX `uk_import_rows_job_row`(`job_id`, `row_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `graduation_batches` ADD CONSTRAINT `graduation_batches_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `batch_students` ADD CONSTRAINT `batch_students_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `batch_students` ADD CONSTRAINT `batch_students_student_profile_id_fkey` FOREIGN KEY (`student_profile_id`) REFERENCES `student_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `batch_students` ADD CONSTRAINT `batch_students_source_import_job_id_fkey` FOREIGN KEY (`source_import_job_id`) REFERENCES `import_jobs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_jobs` ADD CONSTRAINT `import_jobs_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `graduation_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_jobs` ADD CONSTRAINT `import_jobs_file_id_fkey` FOREIGN KEY (`file_id`) REFERENCES `file_objects`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_jobs` ADD CONSTRAINT `import_jobs_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_rows` ADD CONSTRAINT `import_rows_job_id_fkey` FOREIGN KEY (`job_id`) REFERENCES `import_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
