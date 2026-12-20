import { z } from 'zod'

import { hvTicketSchema } from '../../common/schemas/hv-ticket.schema.js'
import { paginationSchema } from '../../common/schemas/pagination.schema.js'

export const graduationBatchStatusSchema = z.enum([
  'DRAFT',
  'UPCOMING',
  'ACTIVE',
  'COMPLETED',
  'ARCHIVED',
])

export type GraduationBatchStatusInput = z.infer<typeof graduationBatchStatusSchema>

export const graduationBatchListQuerySchema = paginationSchema.extend({
  status: graduationBatchStatusSchema.optional(),
  keyword: z.string().trim().min(1).max(100).optional(),
})

export const createGraduationBatchSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, '批次编码至少 2 个字符')
    .max(64, '批次编码最多 64 个字符')
    .regex(/^[A-Za-z0-9_-]+$/, '批次编码只允许字母、数字、下划线与中划线'),
  name: z.string().trim().min(2, '批次名称至少 2 个字符').max(100, '批次名称最多 100 个字符'),
  academicYear: z.number().int().min(2000).max(2100),
  startAt: z.iso.datetime().optional().nullable(),
  endAt: z.iso.datetime().optional().nullable(),
})

export const transitionGraduationBatchSchema = z.object({
  status: graduationBatchStatusSchema,
})

export const batchStudentListQuerySchema = paginationSchema.extend({
  keyword: z.string().trim().min(1).max(100).optional(),
  studentNo: z.string().trim().min(1).max(32).optional(),
  realName: z.string().trim().min(1).max(50).optional(),
  departmentId: z.uuid().optional(),
  majorId: z.uuid().optional(),
  classId: z.uuid().optional(),
})

export type GraduationBatchListQuery = z.infer<typeof graduationBatchListQuerySchema>
export type CreateGraduationBatchBody = z.infer<typeof createGraduationBatchSchema>
export type TransitionGraduationBatchBody = z.infer<typeof transitionGraduationBatchSchema>
export type BatchStudentListQuery = z.infer<typeof batchStudentListQuerySchema>

/** 软删除时的本人密码二次确认 */
export const softDeleteBatchSchema = z.object({
  password: z.string().trim().min(1, '请输入当前密码').max(128),
})

/** 永久删除时的超级管理员邮箱验证码 */
export const purgeBatchSchema = z.object({
  emailCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位邮箱验证码'),
})

/** 发送永久删除确认码：携带行为验证码票据 */
export const sendPurgeCodeSchema = z.object({
  hvTicket: hvTicketSchema,
})

export type SoftDeleteBatchBody = z.infer<typeof softDeleteBatchSchema>
export type PurgeBatchBody = z.infer<typeof purgeBatchSchema>
export type SendPurgeCodeBody = z.infer<typeof sendPurgeCodeSchema>
