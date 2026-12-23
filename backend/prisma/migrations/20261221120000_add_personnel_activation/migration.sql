ALTER TABLE `personnel_profiles`
    ADD COLUMN `activation_code_hash` CHAR(64) NULL,
    ADD COLUMN `activation_sent_at` DATETIME(3) NULL,
    ADD UNIQUE INDEX `personnel_profiles_activation_code_hash_key`(`activation_code_hash`),
    ADD INDEX `personnel_profiles_activation_sent_at_idx`(`activation_sent_at`);
