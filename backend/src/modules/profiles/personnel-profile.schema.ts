import { z } from 'zod'

import { paginationSchema } from '../../common/schemas/pagination.schema.js'

/** 任职状态：在职 / 休假（停薪留职） / 离职 */
export const employmentStatusSchema = z.enum(['ACTIVE', 'ON_LEAVE', 'LEFT'])

export const personnelProfileListQuerySchema = paginationSchema.extend({
  keyword: z.string().trim().min(1).max(100).optional(),
  employeeNo: z.string().trim().min(1).max(32).optional(),
  realName: z.string().trim().min(1).max(50).optional(),
  /** 正式组织归属节点：只能是授权范围内的收窄条件 */
  organizationId: z.uuid().optional(),
  status: employmentStatusSchema.optional(),
  /** 只看同时具备教师身份的工作人员 */
  teacherOnly: z.enum(['true', 'false']).optional(),
})

export const createPersonnelProfileSchema = z.object({
  userId: z.uuid('必须绑定一个已存在的用户账号'),
  employeeNo: z.string().trim().min(1, '工号不能为空').max(32, '工号最多 32 个字符').optional(),
  primaryOrganizationUnitId: z.uuid('必须指定正式组织归属'),
  positionName: z.string().trim().max(64, '岗位名称最多 64 个字符').optional(),
})

/** 学校统一创建教职工账号：工号即登录标识，邮箱用于激活 */
export const createStaffAccountSchema = z.object({
  employeeNo: z.string().trim().min(1, '工号不能为空').max(32, '工号最多 32 个字符'),
  name: z
    .string()
    .trim()
    .min(2, '真实姓名至少 2 个字符')
    .max(50, '真实姓名最多 50 个字符')
    .regex(/^[\u4e00-\u9fa5A-Za-z·\s]+$/, '真实姓名只能包含中文、英文字母、间隔号或空格'),
  primaryOrganizationUnitId: z.uuid('必须指定正式组织归属'),
  email: z.string().trim().toLowerCase().pipe(z.email('邮箱格式不正确')),
  /** 只有教师会建立教师档案并授予 TEACHER；辅导员与工作人员不推断任何角色 */
  kind: z.enum(['TEACHER', 'COUNSELOR', 'STAFF']),
  positionName: z.string().trim().max(64, '岗位名称最多 64 个字符').optional().nullable(),
  teacherNo: z.string().trim().min(1).max(32).optional().nullable(),
  title: z.string().trim().max(64).optional().nullable(),
})

/**
 * 修改工作人员档案
 *
 * 只允许修改工号、岗位与正式组织归属，绑定账号不可变更；
 * 允许传 null 清空工号与岗位。
 */
export const updatePersonnelProfileSchema = z.object({
  employeeNo: z
    .string()
    .trim()
    .min(1, '工号不能为空')
    .max(32, '工号最多 32 个字符')
    .nullable()
    .optional(),
  positionName: z.string().trim().max(64, '岗位名称最多 64 个字符').nullable().optional(),
  primaryOrganizationUnitId: z.uuid().optional(),
})

export const updatePersonnelStatusSchema = z.object({
  status: employmentStatusSchema,
})

export type PersonnelProfileListQuery = z.infer<typeof personnelProfileListQuerySchema>
export type CreatePersonnelProfileBody = z.infer<typeof createPersonnelProfileSchema>
export type CreateStaffAccountBody = z.infer<typeof createStaffAccountSchema>
export type UpdatePersonnelProfileBody = z.infer<typeof updatePersonnelProfileSchema>
export type UpdatePersonnelStatusBody = z.infer<typeof updatePersonnelStatusSchema>

export const correctPersonnelEmailSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('邮箱格式不正确')),
})
export type CorrectPersonnelEmailBody = z.infer<typeof correctPersonnelEmailSchema>

export const sendPersonnelActivationSchema = z.object({
  profileIds: z.array(z.uuid()).min(1).max(500).optional(),
})
export type SendPersonnelActivationBody = z.infer<typeof sendPersonnelActivationSchema>
