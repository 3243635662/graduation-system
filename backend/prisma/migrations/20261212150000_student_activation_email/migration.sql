-- 学生激活：花名册登记邮箱 + 激活码发送状态（只存哈希，不存明文）

ALTER TABLE `student_profiles`
    ADD COLUMN `email` VARCHAR(191) NULL AFTER `bound_at`,
    ADD COLUMN `activation_sent_at` DATETIME(3) NULL AFTER `email`;

CREATE INDEX `student_profiles_email_idx` ON `student_profiles`(`email`);
CREATE INDEX `student_profiles_bound_at_activation_sent_at_idx` ON `student_profiles`(`bound_at`, `activation_sent_at`);
