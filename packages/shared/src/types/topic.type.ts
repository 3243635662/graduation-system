import type { PaginationQuery } from './pagination.type.js'

/** 课题主体工作流状态 */
export type TopicStatus =
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'WITHDRAWN'
  | 'CLOSED'

/** 课题版本审核状态 */
export type TopicVersionStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'RETURNED'

/** 课题审核结论 */
export type TopicReviewDecision = 'APPROVED' | 'RETURNED'

export interface TopicListItem {
  id: string
  batchId: string
  batchCode: string
  batchName: string
  teacherProfileId: string
  teacherName: string
  teacherNo: string
  code: string
  status: TopicStatus
  currentVersion: number
  publishedVersion: number | null
  title: string
  submittedAt: string | null
  publishedAt: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface TopicVersionItem {
  id: string
  version: number
  title: string
  abstract: string
  category: string | null
  researchDirection: string | null
  objectives: string | null
  requirements: string | null
  expectedResults: string | null
  changeNote: string | null
  status: TopicVersionStatus
  submittedAt: string | null
  createdAt: string
}

export interface TopicReviewItem {
  id: string
  topicVersionId: string
  version: number
  reviewerUserId: string
  reviewerName: string
  decision: TopicReviewDecision
  comment: string | null
  reviewedAt: string
}

export interface TopicDetail extends TopicListItem {
  versions: TopicVersionItem[]
  reviews: TopicReviewItem[]
}

export interface TopicListQuery extends PaginationQuery {
  batchId?: string
  status?: TopicStatus
  keyword?: string
}

export interface CreateTopicInput {
  batchId: string
  code: string
  title: string
  abstract: string
  category?: string
  researchDirection?: string
  objectives?: string
  requirements?: string
  expectedResults?: string
  changeNote?: string
}

export interface UpdateTopicInput {
  title: string
  abstract: string
  category?: string
  researchDirection?: string
  objectives?: string
  requirements?: string
  expectedResults?: string
  changeNote?: string
}

export interface ReviewTopicInput {
  decision: TopicReviewDecision
  comment: string
}
