-- 统一导入中心：新增业务类型，沿用同一份 ImportJob / ImportRow 基础设施
ALTER TABLE `import_jobs`
    MODIFY COLUMN `type` ENUM(
        'STUDENT_BATCH_ROSTER',
        'PERSONNEL_ROSTER',
        'SUPERVISION_ASSIGNMENT',
        'COUNSELOR_CLASS_ASSIGNMENT',
        'ROLE_ASSIGNMENT'
    ) NOT NULL;
