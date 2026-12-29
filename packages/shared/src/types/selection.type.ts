import type { PaginationQuery } from './pagination.type.js'

/** 参与模式：同一批次/轮次内每名学生仅属于一种 */
export type SelectionParticipationMode = 'BIDIRECTIONAL' | 'SELF_SELECTION'

export type SelectionParticipationStatus = 'ACTIVE' | 'EXCLUDED'

export interface SelectionRoundItem {
  id: string
  batchId: string
  batchCode: string
  batchName: string
  roundNo: number
  preferenceStartAt: string
  preferenceEndAt: string
  teacherStartAt: string
  teacherEndAt: string
  selfSelectTeacherEndAt: string | null
  coordinationStartAt: string | null
  publishDeadlineAt: string | null
  participationConfiguredAt: string | null
  participationLockedAt: string | null
  publishedAt: string | null
  bidirectionalCount: number
  selfSelectionCount: number
  createdAt: string
}

export interface SelectionParticipationItem {
  id: string
  batchStudentId: string
  studentProfileId: string
  studentNo: string
  realName: string
  classId: string | null
  className: string | null
  majorName: string | null
  departmentName: string | null
  mode: SelectionParticipationMode
  status: SelectionParticipationStatus
  configuredAt: string
}

export interface SelectionRoundDetail extends SelectionRoundItem {
  participations: SelectionParticipationItem[]
}

export interface SelectionRoundQuery extends PaginationQuery {
  batchId?: string
}

export interface CreateSelectionRoundInput {
  batchId: string
  roundNo?: number
  preferenceStartAt: string
  preferenceEndAt: string
  teacherStartAt: string
  teacherEndAt: string
  selfSelectTeacherEndAt?: string | null
  coordinationStartAt?: string | null
  publishDeadlineAt?: string | null
}

export type UpdateSelectionRoundInput = Omit<CreateSelectionRoundInput, 'batchId' | 'roundNo'>

export interface ParticipationConfigItem {
  batchStudentId: string
  mode: SelectionParticipationMode
}

export interface ConfigureParticipationsInput {
  items: ParticipationConfigItem[]
  /** 配置完成后同时锁定参与范围 */
  lock?: boolean
}

// ==================== P2：学生志愿与风险知情确认 ====================

export type StudentPreferenceStatus = 'SUBMITTED' | 'LOCKED' | 'WITHDRAWN'

export interface StudentPreferenceSlotInput {
  topicId: string
  priority: number
}

export interface SubmitStudentPreferenceInput {
  roundId: string
  items: StudentPreferenceSlotInput[]
  riskAcknowledged: boolean
  expectedVersion?: number
}

export interface StudentPreferenceItemDto {
  id: string
  topicId: string
  topicCode: string
  topicTitle: string
  priority: number
  topicVersion: number
}

export interface StudentPreferenceDto {
  id: string
  roundId: string
  batchId: string
  batchStudentId: string
  status: StudentPreferenceStatus
  version: number
  preferenceCount: number
  riskAcknowledgedAt: string | null
  submittedAt: string | null
  lockedAt: string | null
  unlockedAt: string | null
  unlockReason: string | null
  items: StudentPreferenceItemDto[]
}

export interface StudentPreferenceHistoryDto {
  id: string
  version: number
  eventType: string
  preferenceCount: number
  riskAcknowledgedAt: string | null
  snapshot: unknown
  reason: string | null
  createdAt: string
}

export interface MyPreferenceOverview {
  round: SelectionRoundItem
  serverNow: string
  isOpen: boolean
  isLocked: boolean
  effectiveDeadline: string
  preference: StudentPreferenceDto | null
  history: StudentPreferenceHistoryDto[]
}

export interface UnlockStudentPreferenceInput {
  reason: string
}

export interface AdminPreferenceItem {
  id: string
  batchStudentId: string
  studentNo: string
  realName: string
  className: string | null
  status: StudentPreferenceStatus
  version: number
  preferenceCount: number
  riskAcknowledgedAt: string | null
  unlockedAt: string | null
  submittedAt: string | null
}

// ==================== P3：教师拟接收名单 ====================

export interface ShortlistRankInput {
  batchStudentId: string
  rank: number
}

export interface SaveShortlistInput {
  roundId: string
  rankItems: ShortlistRankInput[]
  expectedRevision?: number
}

export interface TeacherShortlistItemDto {
  batchStudentId: string
  rank: number
}

export interface TeacherShortlistHeaderDto {
  id: string
  revision: number
  savedAt: string
  items: TeacherShortlistItemDto[]
}

export interface TopicApplicantDto {
  batchStudentId: string
  studentNo: string
  realName: string
  priority: number
  preferenceCount: number
}

export interface TopicShortlistView {
  topicId: string
  topicCode: string
  topicTitle: string
  applicants: TopicApplicantDto[]
  /** null 表示尚未操作；非 null 且 items 为空表示已保存空名单 */
  shortlist: TeacherShortlistHeaderDto | null
}

export interface TeacherApplicationsOverview {
  round: SelectionRoundItem | null
  serverNow: string
  stageOpen: boolean
  isLocked: boolean
  topics: TopicShortlistView[]
}

// ==================== P4：匹配建议与快照 ====================

export interface TopicPriorityItem {
  topicId: string
  priority: number
}

export interface SaveTopicPrioritiesInput {
  roundId: string
  items: TopicPriorityItem[]
}

export interface TopicPriorityView {
  topicId: string
  topicCode: string
  topicTitle: string
  priority: number | null
}

export interface MatchStatisticsDto {
  totalStudents: number
  matchedCount: number
  unmatchedCount: number
  conflictCount: number
  teacherLoads: Array<{
    teacherProfileId: string
    matchedCount: number
    capacityLimit: number
    effectiveCapacity: number
  }>
}

export interface MatchRunSummary {
  id: string
  roundId: string
  runNo: number
  status: 'SUCCEEDED' | 'SUPERSEDED' | 'FAILED'
  algorithmVersion: string
  inputHash: string
  statistics: MatchStatisticsDto
  startedAt: string
  finishedAt: string | null
}

export interface MatchResultItem {
  id: string
  batchStudentId: string
  studentNo: string
  realName: string
  outcome: 'MATCHED' | 'UNMATCHED' | 'CONFLICT'
  topicId: string | null
  topicCode: string | null
  topicTitle: string | null
  teacherProfileId: string | null
  studentPriority: number | null
  teacherRank: number | null
  reasonCode: string | null
}

export interface MatchOverview {
  run: MatchRunSummary | null
  results: MatchResultItem[]
}

// ==================== P5：协调、调剂与统一发布 ====================

export type ManualAdjustmentStatus =
  | 'PROPOSED'
  | 'STUDENT_CONFIRMED'
  | 'TEACHER_CONFIRMED'
  | 'BOTH_CONFIRMED'
  | 'ADMIN_CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED'

export type CoordinationDecisionType = 'ADOPT_MATCH' | 'MANUAL_ASSIGN' | 'EXIT_CONFIRMED'

export interface ProposeAdjustmentInput {
  batchStudentId: string
  toTopicId: string
  reason: string
}

export interface ManualAdjustmentItem {
  id: string
  batchStudentId: string
  studentNo: string
  studentName: string
  toTopicId: string
  topicCode: string
  topicTitle: string
  targetTeacherProfileId: string
  status: ManualAdjustmentStatus
  proposedReason: string
  studentConfirmedAt: string | null
  teacherConfirmedAt: string | null
  adminConfirmedAt: string | null
  rejectReason: string | null
  createdAt: string
}

export interface DecisionPartyInput {
  decision: 'ACCEPT' | 'REJECT'
  reason?: string
}

export interface AdminAdjustmentDecisionInput {
  decision: 'CONFIRM' | 'REJECT'
  reason?: string
}

export interface SelectionExitRecordItem {
  id: string
  batchStudentId: string
  studentNo: string
  realName: string
  exitType: 'STUDENT_WITHDRAW' | 'ADMIN_EXCLUDE'
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  reason: string
  approvedAt: string | null
  createdAt: string
}

export interface ProposeExitInput {
  batchStudentId: string
  exitType: 'STUDENT_WITHDRAW' | 'ADMIN_EXCLUDE'
  reason: string
}

export interface CoordinationSaveItem {
  batchStudentId: string
  decisionType: CoordinationDecisionType
  topicId?: string | null
  resolutionRefId?: string | null
  reason?: string | null
}

export interface SaveCoordinationInput {
  items: CoordinationSaveItem[]
}

export interface PublishBlocker {
  batchStudentId: string
  studentNo: string
  realName: string
  reason: string
}

export interface PublishPreview {
  totalParticipants: number
  readyCount: number
  blockers: PublishBlocker[]
  canPublish: boolean
}

export interface PublishResult {
  roundId: string
  publishedAt: string
  assignedCount: number
  exitedCount: number
}
