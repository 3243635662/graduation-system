import { z } from 'zod'

import { paginationSchema } from '../../common/schemas/pagination.schema.js'

const isoDateTime = z.iso.datetime({ offset: true })

const timeFields = {
  preferenceStartAt: isoDateTime,
  preferenceEndAt: isoDateTime,
  teacherStartAt: isoDateTime,
  teacherEndAt: isoDateTime,
  selfSelectTeacherEndAt: isoDateTime.nullable().optional(),
  coordinationStartAt: isoDateTime.nullable().optional(),
  publishDeadlineAt: isoDateTime.nullable().optional(),
}

export const createSelectionRoundSchema = z.object({
  batchId: z.uuid(),
  roundNo: z.number().int().min(1).max(10).default(1),
  ...timeFields,
})

export const updateSelectionRoundSchema = z.object(timeFields)

export const configureParticipationsSchema = z.object({
  items: z
    .array(
      z.object({
        batchStudentId: z.uuid(),
        mode: z.enum(['BIDIRECTIONAL', 'SELF_SELECTION']),
      }),
    )
    .max(5000),
  lock: z.boolean().optional(),
})

export const unlockParticipationsSchema = z.object({
  reason: z.string().trim().min(1, '请填写解锁原因').max(500),
})

export const selectionRoundQuerySchema = paginationSchema.extend({
  batchId: z.uuid().optional(),
})

export type CreateSelectionRoundBody = z.infer<typeof createSelectionRoundSchema>
export type UpdateSelectionRoundBody = z.infer<typeof updateSelectionRoundSchema>
export type ConfigureParticipationsBody = z.infer<typeof configureParticipationsSchema>
export type UnlockParticipationsBody = z.infer<typeof unlockParticipationsSchema>
export type SelectionRoundQuery = z.infer<typeof selectionRoundQuerySchema>

// ==================== P2：学生志愿 ====================

export const myPreferenceQuerySchema = z.object({
  batchId: z.uuid().optional(),
})

export const submitPreferenceSchema = z.object({
  roundId: z.uuid(),
  items: z
    .array(
      z.object({
        topicId: z.uuid(),
        priority: z.number().int().min(1).max(3),
      }),
    )
    .max(3, '最多填报 3 个志愿'),
  riskAcknowledged: z.boolean(),
  expectedVersion: z.number().int().min(0).optional(),
})

export const withdrawPreferenceSchema = z.object({
  roundId: z.uuid(),
})

export const unlockPreferenceSchema = z.object({
  reason: z.string().trim().min(1, '请填写解锁原因').max(500),
})

export type SubmitPreferenceBody = z.infer<typeof submitPreferenceSchema>
export type WithdrawPreferenceBody = z.infer<typeof withdrawPreferenceSchema>
export type UnlockPreferenceBody = z.infer<typeof unlockPreferenceSchema>

// ==================== P3：教师拟接收 ====================

export const teacherApplicationsQuerySchema = z.object({
  batchId: z.uuid().optional(),
})

export const saveShortlistSchema = z.object({
  roundId: z.uuid(),
  rankItems: z
    .array(
      z.object({
        batchStudentId: z.uuid(),
        rank: z.number().int().min(1).max(5000),
      }),
    )
    .max(5000),
  expectedRevision: z.number().int().min(0).optional(),
})

export type SaveShortlistBody = z.infer<typeof saveShortlistSchema>

export const saveTopicPrioritiesSchema = z.object({
  roundId: z.uuid(),
  items: z
    .array(z.object({ topicId: z.uuid(), priority: z.number().int().min(1).max(100) }))
    .max(100),
})

export type SaveTopicPrioritiesBody = z.infer<typeof saveTopicPrioritiesSchema>

// ==================== P5：协调、调剂与统一发布 ====================

export const proposeAdjustmentSchema = z.object({
  batchStudentId: z.uuid(),
  toTopicId: z.uuid(),
  reason: z.string().trim().min(1, '请填写调剂原因').max(500),
})

export const partyDecisionSchema = z.object({
  decision: z.enum(['ACCEPT', 'REJECT']),
  reason: z.string().trim().max(500).optional(),
})

export const adminAdjustmentDecisionSchema = z.object({
  decision: z.enum(['CONFIRM', 'REJECT']),
  reason: z.string().trim().max(500).optional(),
})

export const proposeExitSchema = z.object({
  roundId: z.uuid().optional(),
  batchStudentId: z.uuid().optional(),
  exitType: z.enum(['STUDENT_WITHDRAW', 'ADMIN_EXCLUDE']).optional(),
  reason: z.string().trim().min(1, '请填写原因').max(500),
})

export const exitDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(500).optional(),
})

export const saveCoordinationSchema = z.object({
  items: z
    .array(
      z.object({
        batchStudentId: z.uuid(),
        decisionType: z.enum(['ADOPT_MATCH', 'MANUAL_ASSIGN', 'EXIT_CONFIRMED']),
        topicId: z.string().uuid().nullable().optional(),
        resolutionRefId: z.string().uuid().nullable().optional(),
        reason: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(5000),
})

export type ProposeAdjustmentBody = z.infer<typeof proposeAdjustmentSchema>
export type PartyDecisionBody = z.infer<typeof partyDecisionSchema>
export type AdminAdjustmentDecisionBody = z.infer<typeof adminAdjustmentDecisionSchema>
export type ProposeExitBody = z.infer<typeof proposeExitSchema>
export type ExitDecisionBody = z.infer<typeof exitDecisionSchema>
export type SaveCoordinationBody = z.infer<typeof saveCoordinationSchema>
