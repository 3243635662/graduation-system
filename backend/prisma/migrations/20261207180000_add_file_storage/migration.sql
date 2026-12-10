-- AlterTable
ALTER TABLE `audit_logs` ADD COLUMN `error_code` VARCHAR(64) NULL,
    ADD COLUMN `ip_address` VARCHAR(64) NULL,
    ADD COLUMN `user_agent` VARCHAR(512) NULL;

-- CreateTable
CREATE TABLE `file_objects` (
    `id` CHAR(36) NOT NULL,
    `original_name` VARCHAR(255) NOT NULL,
    `object_key` VARCHAR(512) NOT NULL,
    `provider` ENUM('LOCAL', 'QINIU_S3') NOT NULL,
    `bucket_name` VARCHAR(128) NULL,
    `region` VARCHAR(64) NULL,
    `mime_type` VARCHAR(128) NOT NULL,
    `extension` VARCHAR(16) NOT NULL,
    `size_bytes` BIGINT NOT NULL,
    `sha256` CHAR(64) NULL,
    `etag` VARCHAR(128) NULL,
    `purpose` ENUM('ORGANIZATION_IMPORT_SOURCE', 'THESIS_SUBMISSION', 'OPENING_REPORT', 'TASK_DOCUMENT', 'DEFENSE_MATERIAL', 'GENERAL_ATTACHMENT') NOT NULL,
    `status` ENUM('PENDING_UPLOAD', 'UPLOADING', 'VERIFYING', 'AVAILABLE', 'FAILED', 'DELETING', 'DELETE_FAILED', 'DELETED') NOT NULL DEFAULT 'PENDING_UPLOAD',
    `failure_code` VARCHAR(64) NULL,
    `uploaded_by_id` CHAR(36) NOT NULL,
    `is_temporary` BOOLEAN NOT NULL DEFAULT false,
    `expires_at` DATETIME(3) NULL,
    `uploaded_at` DATETIME(3) NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `file_objects_object_key_key`(`object_key`),
    INDEX `file_objects_purpose_status_created_at_idx`(`purpose`, `status`, `created_at`),
    INDEX `file_objects_uploaded_by_id_created_at_idx`(`uploaded_by_id`, `created_at`),
    INDEX `file_objects_is_temporary_expires_at_idx`(`is_temporary`, `expires_at`),
    INDEX `file_objects_provider_status_idx`(`provider`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `file_objects` ADD CONSTRAINT `file_objects_uploaded_by_id_fkey` FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
