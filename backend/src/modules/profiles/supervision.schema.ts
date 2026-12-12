import { z } from 'zod'

import { idParamSchema } from '../../common/schemas/id-param.schema.js'
import { paginationSchema } from '../../common/schemas/pagination.schema.js'

const supervisionSourceSchema = z.enum(['BIDIRECTIONAL', 'MANUAL', 'IMPORT'])

export const assignSupervisionSchema = z.object({
  studentProfileId: z.uuid(),
  teacherProfileId: z.uuid(),
  batchId: z.uuid(),
  isPrimary: z.boolean().default(true),
  source: supervisionSourceSchema.default('MANUAL'),
  validUntil: z.iso.datetime({ offset: true }).optional().nullable(),
})

export const revokeSupervisionSchema = z.object({
  reason: z.string().trim().min(1, '撤销原因不能为空').max(255),
})

/** 改派：显式撤销旧关系再建立新关系，必须给出原因 */
export const reassignSupervisionSchema = z.object({
  teacherProfileId: z.uuid(),
  source: supervisionSourceSchema.default('MANUAL'),
  reason: z.string().trim().min(1, '改派原因不能为空').max(255),
})

export const supervisionQuerySchema = paginationSchema.extend({
  batchId: z.uuid().optional(),
  studentProfileId: z.uuid().optional(),
  teacherProfileId: z.uuid().optional(),
  isPrimary: z.enum(['true', 'false']).optional(),
})

export const supervisionIdParamSchema = idParamSchema

export type AssignSupervisionBody = z.infer<typeof assignSupervisionSchema>
export type RevokeSupervisionBody = z.infer<typeof revokeSupervisionSchema>
export type ReassignSupervisionBody = z.infer<typeof reassignSupervisionSchema>
export type SupervisionQuery = z.infer<typeof supervisionQuerySchema>
