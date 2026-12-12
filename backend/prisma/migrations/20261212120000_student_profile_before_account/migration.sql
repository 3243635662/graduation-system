-- 学生档案先于账号：允许学校先导入花名册，学生注册后再用一次性绑定码关联

ALTER TABLE `student_profiles`
    ADD COLUMN `name` VARCHAR(50) NULL AFTER `student_no`,
    ADD COLUMN `binding_code_hash` CHAR(64) NULL AFTER `enrollment_status`,
    ADD COLUMN `bound_at` DATETIME(3) NULL AFTER `binding_code_hash`;

-- 已有档案的姓名取自已绑定账号，避免历史数据显示为空
UPDATE `student_profiles` sp
    INNER JOIN `users` u ON sp.`user_id` = u.`id`
SET sp.`name` = u.`real_name`,
    sp.`bound_at` = sp.`created_at`
WHERE sp.`user_id` IS NOT NULL;

-- 极少数未绑定账号的历史行用学号兜底，保证非空约束可建立
UPDATE `student_profiles` SET `name` = `student_no` WHERE `name` IS NULL;

ALTER TABLE `student_profiles` MODIFY COLUMN `name` VARCHAR(50) NOT NULL;

-- MySQL 不允许直接把外键列改为可空，先删约束再按相同语义重建
ALTER TABLE `student_profiles` DROP FOREIGN KEY `student_profiles_user_id_fkey`;
ALTER TABLE `student_profiles` MODIFY COLUMN `user_id` CHAR(36) NULL;
ALTER TABLE `student_profiles`
    ADD CONSTRAINT `student_profiles_user_id_fkey`
    FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX `student_profiles_binding_code_hash_key` ON `student_profiles`(`binding_code_hash`);
