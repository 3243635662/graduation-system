import type { StatusTone } from '@/constants/rbac-labels'
import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type {
  CreateTopicInput,
  PaginatedData,
  ReviewTopicInput,
  TopicDetail,
  TopicListItem,
  TopicListQuery,
  TopicReviewItem,
  TopicStatus,
  TopicVersionStatus,
  UpdateTopicInput,
} from '@graduation/shared'

/**
 * 课题申报与审核接口
 *
 * 所有请求统一走 apiRequest（自动校验业务码 + 401 静默刷新重试），
 * 查询参数经 toQueryParams 丢弃空值，避免后端把空字符串当成非法枚举。
 */

// ——————————————————————————————————————————————
// 展示映射
// ——————————————————————————————————————————————

/** 课题主体状态中文文案 */
export const TOPIC_STATUS_LABEL: Record<TopicStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  PUBLISHED: '已发布',
  WITHDRAWN: '已撤回',
  CLOSED: '已关闭',
}

/** 课题主体状态色调 */
export const TOPIC_STATUS_TONE: Record<TopicStatus, StatusTone> = {
  DRAFT: 'neutral',
  PENDING_REVIEW: 'warning',
  APPROVED: 'info',
  PUBLISHED: 'success',
  WITHDRAWN: 'neutral',
  CLOSED: 'neutral',
}

/** 状态筛选下拉选项（顺序即展示顺序） */
export const TOPIC_STATUS_OPTIONS = (
  ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'WITHDRAWN', 'CLOSED'] as const
).map((value) => ({ value, label: TOPIC_STATUS_LABEL[value] }))

/** 课题版本状态中文文案 */
export const TOPIC_VERSION_STATUS_LABEL: Record<TopicVersionStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  RETURNED: '已退回',
}

/** 课题版本状态色调 */
export const TOPIC_VERSION_STATUS_TONE: Record<TopicVersionStatus, StatusTone> = {
  DRAFT: 'neutral',
  PENDING_REVIEW: 'warning',
  APPROVED: 'success',
  RETURNED: 'danger',
}

// ——————————————————————————————————————————————
// 查询
// ——————————————————————————————————————————————

/** 课题中心：浏览已发布课题（组织范围由后端裁剪） */
export function listTopics(query: TopicListQuery): Promise<PaginatedData<TopicListItem>> {
  return apiRequest<PaginatedData<TopicListItem>>('/topics', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 我的课题：教师查看自己创建的课题 */
export function listMyTopics(query: TopicListQuery): Promise<PaginatedData<TopicListItem>> {
  return apiRequest<PaginatedData<TopicListItem>>('/topics/my', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 待审核课题：管理员查看组织范围内待审核课题 */
export function listPendingTopics(query: TopicListQuery): Promise<PaginatedData<TopicListItem>> {
  return apiRequest<PaginatedData<TopicListItem>>('/topics/pending-review', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

/** 课题详情：含全部版本与审核历史 */
export function getTopic(id: string): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}`, { method: 'GET' })
}

/** 课题审核历史（详情接口已内嵌，此接口供单独刷新使用） */
export function listTopicReviews(id: string): Promise<TopicReviewItem[]> {
  return apiRequest<TopicReviewItem[]>(`/topics/${id}/reviews`, { method: 'GET' })
}

// ——————————————————————————————————————————————
// 申报与版本
// ——————————————————————————————————————————————

export function createTopic(input: CreateTopicInput): Promise<TopicDetail> {
  return apiRequest<TopicDetail>('/topics', {
    method: 'POST',
    body: input,
  })
}

export function updateTopic(id: string, input: UpdateTopicInput): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}`, {
    method: 'PATCH',
    body: input,
  })
}

/** 提交当前草稿版本进入审核 */
export function submitTopicReview(id: string): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}/submit-review`, { method: 'POST' })
}

/** 撤回待审核课题 */
export function withdrawTopic(id: string): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}/withdraw`, { method: 'POST' })
}

// ——————————————————————————————————————————————
// 审核与发布
// ——————————————————————————————————————————————

export function reviewTopic(id: string, input: ReviewTopicInput): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}/review`, {
    method: 'POST',
    body: input,
  })
}

export function publishTopic(id: string): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}/publish`, { method: 'POST' })
}

export function closeTopic(id: string): Promise<TopicDetail> {
  return apiRequest<TopicDetail>(`/topics/${id}/close`, { method: 'POST' })
}
