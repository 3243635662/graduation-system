-- 同一上级组织下名称唯一（含停用节点）
-- parent_id 可空：MySQL 唯一索引不会把多行 NULL 视为重复，
-- 学校根节点的单例约束仍由服务层保证。
CREATE UNIQUE INDEX `uk_organization_units_parent_name` ON `organization_units`(`parent_id`, `name`);
