import { z } from 'zod'

/** 与 Prisma OrganizationType 保持一致 */
export const organizationTypeSchema = z.enum(['SCHOOL', 'DEPARTMENT', 'MAJOR', 'CLASS'])

export const organizationStatusSchema = z.enum(['ACTIVE', 'DISABLED'])

/** 组织编码规则：字母、数字、下划线、短横线，全局唯一 */
export const organizationCodeSchema = z
  .string()
  .trim()
  .min(1, '请输入组织编码')
  .max(64, '组织编码不能超过 64 个字符')
  .regex(/^[A-Za-z0-9_-]+$/, '组织编码只能包含字母、数字、下划线和短横线')

/**
 * 班级入学年份（届别）
 *
 * 只表示该班对应的入学年份，不表示学生当前就读年级；
 * 与 StudentProfile.enrollmentYear 相互独立，不要求两者相等。
 * 允许为空（老数据保持 NULL，由管理员逐步补充）。
 */
export const organizationGradeYearSchema = z
  .number()
  .refine((value) => Number.isInteger(value), { message: '入学年份必须为整数' })
  .refine((value) => value >= 2000 && value <= 2100, {
    message: '入学年份应在 2000-2100 之间',
  })

export const createOrganizationSchema = z
  .object({
    name: z.string().trim().min(1, '请输入组织名称').max(100, '组织名称不能超过 100 个字符'),
    code: organizationCodeSchema,
    type: organizationTypeSchema,
    parentId: z.uuid().nullish(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
    gradeYear: organizationGradeYearSchema.nullish(),
  })
  // 数据库层只靠 Service 兜底，这里先给出明确的字段级报错
  .refine(
    (value) => value.type === 'CLASS' || value.gradeYear === undefined || value.gradeYear === null,
    {
      message: '只有班级可以设置入学年份',
      path: ['gradeYear'],
    },
  )

export type CreateOrganizationBody = z.infer<typeof createOrganizationSchema>

export const updateOrganizationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '请输入组织名称')
      .max(100, '组织名称不能超过 100 个字符')
      .optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
    status: organizationStatusSchema.optional(),
    /** 是否允许取决于数据库中节点的真实类型，由 Service 层判断 */
    gradeYear: organizationGradeYearSchema.nullish(),
    /** 操作原因（可选）：只写入审计，不参与任何业务判断 */
    reason: z.string().trim().max(200, '操作原因不能超过 200 个字符').optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.sortOrder !== undefined ||
      value.status !== undefined ||
      value.gradeYear !== undefined,
    { message: '至少需要提供一个待修改字段' },
  )

export type UpdateOrganizationBody = z.infer<typeof updateOrganizationSchema>

/**
 * 组织树查询参数
 *
 * 不用 z.coerce.boolean()：它会把字符串 "false" 转成 true。
 */
export const organizationTreeQuerySchema = z.object({
  includeDisabled: z.enum(['true', 'false']).optional(),
})

export type OrganizationTreeQuery = z.infer<typeof organizationTreeQuerySchema>
