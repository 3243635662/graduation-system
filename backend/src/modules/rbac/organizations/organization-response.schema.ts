import type { SchemaObject } from '@nestjs/swagger'

/**
 * 组织节点 OpenAPI 结构
 *
 * 仅用于生成 Swagger 文档，不参与运行时校验。
 * children 为同结构数组，文档中只展开一层以避免无限递归。
 */
export const organizationTreeNodeSchema: SchemaObject = {
  type: 'object',
  required: [
    'id',
    'name',
    'code',
    'type',
    'status',
    'sortOrder',
    'gradeYear',
    'parentId',
    'children',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string', example: '计算机学院' },
    code: { type: 'string', example: 'CS' },
    type: {
      type: 'string',
      enum: ['SCHOOL', 'DEPARTMENT', 'MAJOR', 'CLASS'],
      example: 'DEPARTMENT',
    },
    status: {
      type: 'string',
      enum: ['ACTIVE', 'DISABLED'],
      example: 'ACTIVE',
    },
    sortOrder: { type: 'integer', example: 1 },
    gradeYear: {
      type: 'integer',
      nullable: true,
      description: '班级入学年份（届别），仅 CLASS 可能有值，其余类型恒为 null',
      example: 2023,
    },
    parentId: { type: 'string', format: 'uuid', nullable: true },
    children: {
      type: 'array',
      items: { type: 'object', description: '同结构组织节点' },
    },
  },
}

/**
 * 停用时保留的有效关系提示
 *
 * 只在「停用成功且子树内仍有有效关系」时出现，普通修改不会返回该字段。
 */
export const organizationDisableWarningsSchema: SchemaObject = {
  type: 'array',
  description: '停用后仍然保留的有效关系（不会自动撤销）',
  items: {
    type: 'object',
    required: ['code', 'label', 'count'],
    properties: {
      code: {
        type: 'string',
        enum: [
          'TEACHER_CLASS_DUTY',
          'COUNSELOR_ASSIGNMENT',
          'CLASS_COORDINATOR',
          'COORDINATOR_OVERRIDE',
        ],
      },
      label: { type: 'string', example: '有效班主任任职' },
      count: { type: 'integer', example: 2 },
    },
  },
}

/** 修改组织节点响应：节点字段 + 可选 warnings */
export const organizationUpdateResultSchema: SchemaObject = {
  ...organizationTreeNodeSchema,
  properties: {
    ...organizationTreeNodeSchema.properties,
    warnings: organizationDisableWarningsSchema,
  },
}

/** 停用被拒绝时的 data 结构 */
export const organizationDisableBlockedSchema: SchemaObject = {
  type: 'object',
  required: ['reason'],
  properties: {
    reason: {
      type: 'string',
      enum: ['ACTIVE_DESCENDANTS', 'STUDENTS_IN_CLASSES'],
      description: '阻止停用的原因',
    },
    activeDescendants: { type: 'integer', description: '启用状态的下级组织数量' },
    activeStudents: { type: 'integer', description: '在读学生数量' },
    suspendedStudents: { type: 'integer', description: '休学学生数量' },
    totalStudents: { type: 'integer', description: '在读 + 休学学生总数' },
  },
}
