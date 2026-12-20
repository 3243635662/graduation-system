import { z } from 'zod'

import { idParamSchema } from '../../common/schemas/id-param.schema.js'
import { paginationSchema } from '../../common/schemas/pagination.schema.js'

const enrollmentStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'GRADUATED', 'WITHDRAWN'])

export const studentProfileListQuerySchema = paginationSchema.extend({
  keyword: z.string().trim().min(1).max(100).optional(),
  studentNo: z.string().trim().min(1).max(32).optional(),
  realName: z.string().trim().min(1).max(50).optional(),
  classId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
  enrollmentStatus: enrollmentStatusSchema.optional(),
  /** 只看尚未分班的学生 */
  unassignedOnly: z.enum(['true', 'false']).optional(),
  /** 只看尚未绑定账号、且有有效绑定码的学生 */
  unboundOnly: z.enum(['true', 'false']).optional(),
})

const studentNameSchema = z
  .string()
  .trim()
  .min(2, '学生姓名至少 2 个字符')
  .max(50, '学生姓名最多 50 个字符')
  .regex(/^[\u4e00-\u9fa5A-Za-z·\s]+$/, '学生姓名只能包含中文、英文字母、间隔号或空格')

/** 学校发放的一次性身份绑定码，服务端只保存哈希 */
const bindingCodeSchema = z
  .string()
  .trim()
  .min(6, '绑定码至少 6 个字符')
  .max(64, '绑定码最多 64 个字符')
  .regex(/^[A-Za-z0-9_-]+$/, '绑定码只能包含字母、数字、下划线或中划线')

export const createStudentProfileSchema = z.object({
  /** 缺省表示先建立档案、等待学生注册后绑定账号 */
  userId: z.uuid().optional().nullable(),
  studentNo: z.string().trim().min(1, '学号不能为空').max(32, '学号最多 32 个字符'),
  name: studentNameSchema,
  /** 花名册邮箱：注册账号必须使用同一邮箱 */
  email: z
    .email('邮箱格式不正确')
    .max(191)
    .transform((value) => value.toLowerCase()),
  bindingCode: bindingCodeSchema.optional().nullable(),
  classId: z.uuid().optional().nullable(),
  enrollmentYear: z.number().int().min(1900).max(2200).optional().nullable(),
})

/** 批量发送激活码：可按班级收窄或指定具体学生档案，实际范围仍由角色授权决定 */
export const sendActivationSchema = z
  .object({
    classIds: z.array(z.uuid()).max(200).optional(),
    profileIds: z.array(z.uuid()).min(1).max(500).optional(),
  })
  .refine((data) => !(data.classIds?.length && data.profileIds?.length), {
    message: '不能同时指定班级与具体学生',
  })

/** 修正未激活学生的档案邮箱 */
export const correctEmailSchema = z.object({
  email: z
    .email('邮箱格式不正确')
    .max(191)
    .transform((value) => value.toLowerCase()),
})

export const updateStudentProfileSchema = z.object({
  studentNo: z.string().trim().min(1, '学号不能为空').max(32, '学号最多 32 个字符').optional(),
  name: studentNameSchema.optional(),
  enrollmentYear: z.number().int().min(1900).max(2200).optional().nullable(),
})

/** 已注册账号补绑花名册档案：学号 + 一次性绑定码 */
export const bindStudentProfileSchema = z.object({
  studentNo: z.string().trim().min(1, '学号不能为空').max(32, '学号最多 32 个字符'),
  bindingCode: bindingCodeSchema,
})

export const transferStudentProfileSchema = z.object({
  targetClassId: z.uuid(),
  reason: z.string().trim().min(1, '分班或转班原因不能为空').max(255, '原因不能超过 255 个字符'),
})

export const updateEnrollmentStatusSchema = z.object({
  enrollmentStatus: enrollmentStatusSchema,
})

export type StudentProfileListQuery = z.infer<typeof studentProfileListQuerySchema>
export type CreateStudentProfileBody = z.infer<typeof createStudentProfileSchema>
export type UpdateStudentProfileBody = z.infer<typeof updateStudentProfileSchema>
export type SendActivationBody = z.infer<typeof sendActivationSchema>
export type CorrectEmailBody = z.infer<typeof correctEmailSchema>
export type BindStudentProfileBody = z.infer<typeof bindStudentProfileSchema>
export type TransferStudentProfileBody = z.infer<typeof transferStudentProfileSchema>
export type UpdateEnrollmentStatusBody = z.infer<typeof updateEnrollmentStatusSchema>
export type StudentProfileIdParam = z.infer<typeof idParamSchema>
