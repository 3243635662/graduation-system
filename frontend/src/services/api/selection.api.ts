import { apiRequest } from '@/lib/api-client'
import { toQueryParams } from '@/lib/query'
import type {
  AdminAdjustmentDecisionInput,
  DecisionPartyInput,
  ManualAdjustmentItem,
  ProposeAdjustmentInput,
  ProposeExitInput,
  PublishPreview,
  PublishResult,
  SaveCoordinationInput,
  SelectionExitRecordItem,
  MatchOverview,
  MatchRunSummary,
  SaveTopicPrioritiesInput,
  TopicPriorityView,
  AdminPreferenceItem,
  ConfigureParticipationsInput,
  CreateSelectionRoundInput,
  MyPreferenceOverview,
  PaginatedData,
  SelectionParticipationItem,
  SelectionRoundDetail,
  SelectionRoundItem,
  SelectionRoundQuery,
  SaveShortlistInput,
  TeacherApplicationsOverview,
  TeacherShortlistHeaderDto,
  StudentPreferenceStatus,
  SubmitStudentPreferenceInput,
  UpdateSelectionRoundInput,
} from '@graduation/shared'

/**
 * 双向选择 P1：轮次与参与范围接口
 */

export function listSelectionRounds(
  query: SelectionRoundQuery,
): Promise<PaginatedData<SelectionRoundItem>> {
  return apiRequest<PaginatedData<SelectionRoundItem>>('/selection/rounds', {
    method: 'GET',
    query: toQueryParams(query),
  })
}

export function getSelectionRound(id: string): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>(`/selection/rounds/${id}`, { method: 'GET' })
}

export function listSelectionParticipations(id: string): Promise<SelectionParticipationItem[]> {
  return apiRequest<SelectionParticipationItem[]>(`/selection/rounds/${id}/participations`, {
    method: 'GET',
  })
}

export function createSelectionRound(
  input: CreateSelectionRoundInput,
): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>('/selection/rounds', {
    method: 'POST',
    body: input,
  })
}

export function updateSelectionRound(
  id: string,
  input: UpdateSelectionRoundInput,
): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>(`/selection/rounds/${id}`, {
    method: 'PATCH',
    body: input,
  })
}

export function configureParticipations(
  id: string,
  input: ConfigureParticipationsInput,
): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>(`/selection/rounds/${id}/participations`, {
    method: 'PUT',
    body: input,
  })
}

export function lockParticipations(id: string): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>(`/selection/rounds/${id}/lock-participations`, {
    method: 'POST',
  })
}

export function unlockParticipations(id: string, reason: string): Promise<SelectionRoundDetail> {
  return apiRequest<SelectionRoundDetail>(`/selection/rounds/${id}/unlock-participations`, {
    method: 'POST',
    body: { reason },
  })
}

export const PARTICIPATION_MODE_LABEL = {
  BIDIRECTIONAL: '双向选择',
  SELF_SELECTION: '线上自主选题',
} as const

// ==================== P2：学生志愿 ====================

export function getMyPreference(batchId?: string): Promise<MyPreferenceOverview> {
  return apiRequest<MyPreferenceOverview>('/selection/preferences/my', {
    method: 'GET',
    query: toQueryParams({ batchId }),
  })
}

export function submitMyPreference(
  input: SubmitStudentPreferenceInput,
): Promise<MyPreferenceOverview> {
  return apiRequest<MyPreferenceOverview>('/selection/preferences/my', {
    method: 'PUT',
    body: input,
  })
}

export function withdrawMyPreference(roundId: string): Promise<MyPreferenceOverview> {
  return apiRequest<MyPreferenceOverview>('/selection/preferences/my/withdraw', {
    method: 'POST',
    body: { roundId },
  })
}

export function unlockStudentPreference(
  preferenceId: string,
  reason: string,
): Promise<MyPreferenceOverview> {
  return apiRequest<MyPreferenceOverview>(`/selection/preferences/${preferenceId}/unlock`, {
    method: 'POST',
    body: { reason },
  })
}

export function listRoundPreferences(roundId: string): Promise<AdminPreferenceItem[]> {
  return apiRequest<AdminPreferenceItem[]>(`/selection/rounds/${roundId}/preferences`, {
    method: 'GET',
  })
}

export const PREFERENCE_STATUS_LABEL: Record<StudentPreferenceStatus, string> = {
  SUBMITTED: '已提交',
  LOCKED: '已锁定',
  WITHDRAWN: '已撤回',
}

export const PREFERENCE_EVENT_LABEL: Record<string, string> = {
  SUBMIT: '提交志愿',
  WITHDRAW: '撤回志愿',
  LOCK: '自动锁定',
  UNLOCK: '管理员解锁',
}

// ==================== P3：教师拟接收 ====================

export function listTeacherApplications(batchId?: string): Promise<TeacherApplicationsOverview> {
  return apiRequest<TeacherApplicationsOverview>('/selection/applications', {
    method: 'GET',
    query: toQueryParams({ batchId }),
  })
}

export function saveTeacherShortlist(
  topicId: string,
  input: SaveShortlistInput,
): Promise<TeacherShortlistHeaderDto> {
  return apiRequest<TeacherShortlistHeaderDto>(`/selection/shortlists/${topicId}`, {
    method: 'PUT',
    body: input,
  })
}

// ==================== P4：匹配建议与课题优先级 ====================

export function listTopicPriorities(batchId?: string): Promise<{
  roundId: string | null
  items: TopicPriorityView[]
}> {
  return apiRequest<{ roundId: string | null; items: TopicPriorityView[] }>(
    '/selection/topic-priorities',
    { method: 'GET', query: toQueryParams({ batchId }) },
  )
}

export function saveTopicPriorities(
  input: SaveTopicPrioritiesInput,
): Promise<{ roundId: string | null; items: TopicPriorityView[] }> {
  return apiRequest<{ roundId: string | null; items: TopicPriorityView[] }>(
    '/selection/topic-priorities',
    { method: 'PUT', body: input },
  )
}

export function runSelectionMatch(roundId: string): Promise<MatchRunSummary> {
  return apiRequest<MatchRunSummary>(`/selection/rounds/${roundId}/match`, {
    method: 'POST',
  })
}

export function getLatestMatch(roundId: string): Promise<MatchOverview> {
  return apiRequest<MatchOverview>(`/selection/rounds/${roundId}/matches`, {
    method: 'GET',
  })
}

// ==================== P5：协调、调剂与统一发布 ====================

export const ADJUSTMENT_STATUS_LABEL: Record<string, string> = {
  PROPOSED: '待双方确认',
  STUDENT_CONFIRMED: '学生已确认',
  TEACHER_CONFIRMED: '教师已确认',
  BOTH_CONFIRMED: '双方已确认（待管理员确认）',
  ADMIN_CONFIRMED: '管理员已确认（待统一发布）',
  REJECTED: '已驳回/拒绝',
  CANCELLED: '已取消',
}

export const EXIT_STATUS_LABEL: Record<string, string> = {
  PENDING: '待审批',
  APPROVED: '已批准',
  REJECTED: '已拒绝',
  CANCELLED: '已取消',
}

export function listAdjustments(batchId: string): Promise<ManualAdjustmentItem[]> {
  return apiRequest<ManualAdjustmentItem[]>('/selection/adjustments', {
    method: 'GET',
    query: toQueryParams({ batchId }),
  })
}

export function listMyAdjustments(): Promise<ManualAdjustmentItem[]> {
  return apiRequest<ManualAdjustmentItem[]>('/selection/adjustments/my', { method: 'GET' })
}

export function proposeAdjustment(
  roundId: string,
  input: ProposeAdjustmentInput,
): Promise<ManualAdjustmentItem> {
  return apiRequest<ManualAdjustmentItem>(`/selection/rounds/${roundId}/adjustments`, {
    method: 'POST',
    body: input,
  })
}

export function confirmAdjustment(
  id: string,
  input: DecisionPartyInput,
): Promise<ManualAdjustmentItem> {
  return apiRequest<ManualAdjustmentItem>(`/selection/adjustments/${id}/confirm`, {
    method: 'POST',
    body: input,
  })
}

export function adminDecideAdjustment(
  id: string,
  input: AdminAdjustmentDecisionInput,
): Promise<ManualAdjustmentItem> {
  return apiRequest<ManualAdjustmentItem>(`/selection/adjustments/${id}/admin-decision`, {
    method: 'POST',
    body: input,
  })
}

export function listExits(roundId: string): Promise<SelectionExitRecordItem[]> {
  return apiRequest<SelectionExitRecordItem[]>(`/selection/rounds/${roundId}/exits`, {
    method: 'GET',
  })
}

export function proposeExitByAdmin(
  roundId: string,
  input: ProposeExitInput,
): Promise<SelectionExitRecordItem> {
  return apiRequest<SelectionExitRecordItem>(`/selection/rounds/${roundId}/exits`, {
    method: 'POST',
    body: input,
  })
}

export function proposeMyExit(input: {
  roundId: string
  reason: string
}): Promise<SelectionExitRecordItem> {
  return apiRequest<SelectionExitRecordItem>('/selection/exit-records/my', {
    method: 'POST',
    body: input,
  })
}

export function decideExit(
  id: string,
  input: { decision: 'APPROVE' | 'REJECT'; reason?: string },
): Promise<SelectionExitRecordItem> {
  return apiRequest<SelectionExitRecordItem>(`/selection/exit-records/${id}/decision`, {
    method: 'POST',
    body: input,
  })
}

export function saveCoordinationDecisions(
  roundId: string,
  input: SaveCoordinationInput,
): Promise<{ saved: number }> {
  return apiRequest<{ saved: number }>(`/selection/rounds/${roundId}/coordination-decisions`, {
    method: 'POST',
    body: input,
  })
}

export function getPublishPreview(roundId: string): Promise<PublishPreview> {
  return apiRequest<PublishPreview>(`/selection/rounds/${roundId}/publish-preview`, {
    method: 'GET',
  })
}

export function publishRound(roundId: string): Promise<PublishResult> {
  return apiRequest<PublishResult>(`/selection/rounds/${roundId}/publish`, {
    method: 'POST',
  })
}
