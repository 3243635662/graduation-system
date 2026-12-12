-- 统一导入中心：新增学生花名册导入类型
ALTER TABLE `import_jobs`
    MODIFY COLUMN `type` ENUM(
        'STUDENT_BATCH_ROSTER',
        'STUDENT_ROSTER',
        'PERSONNEL_ROSTER',
        'SUPERVISION_ASSIGNMENT',
        'COUNSELOR_CLASS_ASSIGNMENT',
        'ROLE_ASSIGNMENT'
    ) NOT NULL;
