-- 统一导入中心：新增组织架构（学校与院系）导入类型
ALTER TABLE `import_jobs`
    MODIFY COLUMN `type` ENUM(
        'ORGANIZATION_UNIT',
        'STUDENT_BATCH_ROSTER',
        'STUDENT_ROSTER',
        'PERSONNEL_ROSTER',
        'SUPERVISION_ASSIGNMENT',
        'COUNSELOR_CLASS_ASSIGNMENT',
        'ROLE_ASSIGNMENT'
    ) NOT NULL;
