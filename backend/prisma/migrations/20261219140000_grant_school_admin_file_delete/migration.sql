-- Keep existing installations aligned with the SCHOOL_ADMIN permission matrix.
INSERT INTO `permissions` (
    `id`, `code`, `name`, `module_name`, `action`, `description`, `created_at`, `updated_at`
)
SELECT
    UUID(),
    'system:file:delete',
    '删除文件记录',
    'system',
    'file:delete',
    '删除文件记录对应的物理对象，仍被业务引用时禁止删除',
    CURRENT_TIMESTAMP(3),
    CURRENT_TIMESTAMP(3)
WHERE NOT EXISTS (
    SELECT 1 FROM `permissions` WHERE `code` = 'system:file:delete'
);

INSERT INTO `role_permissions` (`role_id`, `permission_id`, `created_at`)
SELECT `roles`.`id`, `permissions`.`id`, CURRENT_TIMESTAMP(3)
FROM `roles`
JOIN `permissions` ON `permissions`.`code` = 'system:file:delete'
WHERE `roles`.`code` = 'SCHOOL_ADMIN'
ON DUPLICATE KEY UPDATE `role_id` = VALUES(`role_id`);
