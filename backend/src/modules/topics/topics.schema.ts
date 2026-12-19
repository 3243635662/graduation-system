import { z } from 'zod'

import { paginationSchema } from '../../common/schemas/pagination.schema.js'

/** 课题主体工作流状态 */
export const topicStatusSchema = z.enum([
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'PUBLISHED',
  'WITHDRAWN',
  'CLOSED',
])

/** 课题版本审核状态 */
export const topicVersionStatusSchema = z.enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'RETURNED'])

/** 审核结论 */
export const topicReviewDecisionSchema = z.enum(['APPROVED', 'RETURNED'])

export const topicListQuerySchema = paginationSchema.extend({
  batchId: z.string().trim().min(1).optional(),
  status: topicStatusSchema.optional(),
  keyword: z.string().trim().min(1).max(100).optional(),
})

const longText = z.string().trim().min(1).max(20_000)

export const createTopicSchema = z.object({
  batchId: z.string().trim().min(1, '必须选择毕业批次'),
  code: z.string().trim().min(1, '请输入课题编号').max(64, '课题编号最多 64 个字符'),
  title: z.string().trim().min(2, '课题名称至少 2 个字符').max(200, '课题名称最多 200 个字符'),
  abstract: longText,
  category: z.string().trim().max(64).optional(),
  researchDirection: z.string().trim().max(200).optional(),
  objectives: longText.optional(),
  requirements: longText.optional(),
  expectedResults: longText.optional(),
  changeNote: z.string().trim().max(500).optional(),
})

export const updateTopicSchema = z.object({
  title: z.string().trim().min(2, '课题名称至少 2 个字符').max(200, '课题名称最多 200 个字符'),
  abstract: longText,
  category: z.string().trim().max(64).optional(),
  researchDirection: z.string().trim().max(200).optional(),
  objectives: longText.optional(),
  requirements: longText.optional(),
  expectedResults: longText.optional(),
  changeNote: z.string().trim().max(500).optional(),
})

export const reviewTopicSchema = z.object({
  decision: topicReviewDecisionSchema,
  comment: z.string().trim().max(1000, '审核意见最多 1000 个字符'),
})

export type TopicListQueryInput = z.infer<typeof topicListQuerySchema>
export type CreateTopicBody = z.infer<typeof createTopicSchema>
export type UpdateTopicBody = z.infer<typeof updateTopicSchema>
export type ReviewTopicBody = z.infer<typeof reviewTopicSchema>
