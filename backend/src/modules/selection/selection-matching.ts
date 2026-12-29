import type { SelectionMatchOutcome } from '../../../generated/prisma/client.js'

export const MATCH_ALGORITHM_VERSION = 'da-local-rank-topic-priority-v1'

export interface MatchInputStudent {
  batchStudentId: string
  preferences: Array<{ priority: number; topicId: string }>
}

export interface MatchInputTopic {
  topicId: string
  code: string
  teacherProfileId: string
  status: string
  publishedVersion: number | null
}

export interface MatchInputShortlist {
  topicId: string
  teacherProfileId: string
  items: Array<{ batchStudentId: string; rank: number }>
}

export interface MatchInputSnapshot {
  algorithmVersion: string
  capacityLimit: number
  roundId: string
  batchId: string
  students: MatchInputStudent[]
  topics: MatchInputTopic[]
  shortlists: MatchInputShortlist[]
  /** topicId -> 教师跨课题优先级（D1 方案 A），仅教师本人内可比 */
  topicPriorities: Record<string, number>
  existingSupervisionCountByTeacher: Record<string, number>
}

export interface MatchOutputItem {
  batchStudentId: string
  topicId: string | null
  teacherProfileId: string | null
  outcome: SelectionMatchOutcome
  studentPriority: number | null
  teacherRank: number | null
  reasonCode: string | null
}

export interface MatchStatistics {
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

export interface MatchOutput {
  results: MatchOutputItem[]
  statistics: MatchStatistics
}

/**
 * 学生提案延迟接受匹配（纯函数，可重复运行）：
 * - 学生按本人志愿优先级 1..3 依次提案；
 * - 仅当教师把该学生放入本课题拟接收名单时才可提案；
 * - 单课题容量为 1，课题内部仅按本课题 rank 比较；
 * - 教师跨课题指导容量上限：按教师显式课题优先级（D1 方案 A）决定保留哪些课题的名额，
 *   绝不比较不同课题之间的 rank 数值；
 * - 不使用志愿提交时间；输入快照固定排序时输出完全确定。
 */
export function matchStudents(snapshot: MatchInputSnapshot): MatchOutput {
  const publishedTopics = new Map<string, MatchInputTopic>()
  for (const topic of snapshot.topics) {
    if (topic.status === 'PUBLISHED' && topic.publishedVersion !== null) {
      publishedTopics.set(topic.topicId, topic)
    }
  }

  // 短名单索引：仅本课题 rank 用于课题内部比较
  const shortlistRankByTopic = new Map<string, Map<string, number>>()
  for (const shortlist of snapshot.shortlists) {
    const rankMap = new Map<string, number>()
    for (const item of shortlist.items) rankMap.set(item.batchStudentId, item.rank)
    shortlistRankByTopic.set(shortlist.topicId, rankMap)
  }

  const effectiveCapacity = new Map<string, number>()
  const teacherTopicIds = new Map<string, string[]>()
  for (const topic of snapshot.topics) {
    const list = teacherTopicIds.get(topic.teacherProfileId) ?? []
    list.push(topic.topicId)
    teacherTopicIds.set(topic.teacherProfileId, list)
  }
  for (const [teacherId] of teacherTopicIds) {
    const used = snapshot.existingSupervisionCountByTeacher[teacherId] ?? 0
    effectiveCapacity.set(teacherId, Math.max(0, snapshot.capacityLimit - used))
  }

  // 教师课题优先顺序：先按教师显式 topicPriority 升序，未设置者排在后面按 topicId 升序
  const topicOrderRank = new Map<string, number>()
  for (const [teacherId, topicIds] of teacherTopicIds) {
    const sorted = [...topicIds].toSorted((a, b) => {
      const pa = snapshot.topicPriorities[a] ?? Number.MAX_SAFE_INTEGER
      const pb = snapshot.topicPriorities[b] ?? Number.MAX_SAFE_INTEGER
      if (pa !== pb) return pa - pb
      return a.localeCompare(b)
    })
    sorted.forEach((topicId, index) => topicOrderRank.set(`${teacherId}:${topicId}`, index))
  }

  // 每个学生可提案的课题（有有效志愿且进入该课题短名单）
  const allowedByStudent = new Map<string, string[]>()
  for (const student of snapshot.students) {
    const ordered = [...student.preferences].toSorted((a, b) => a.priority - b.priority)
    const allowed: string[] = []
    for (const pref of ordered) {
      if (!publishedTopics.has(pref.topicId)) continue
      if (shortlistRankByTopic.get(pref.topicId)?.has(student.batchStudentId)) {
        allowed.push(pref.topicId)
      }
    }
    allowedByStudent.set(student.batchStudentId, allowed)
  }

  const queue: string[] = snapshot.students
    .map((s) => s.batchStudentId)
    .filter((id) => (allowedByStudent.get(id) ?? []).length > 0)
    .toSorted()

  const nextIndex = new Map<string, number>(snapshot.students.map((s) => [s.batchStudentId, 0]))
  const proposed = new Map<string, Set<string>>(
    snapshot.students.map((s) => [s.batchStudentId, new Set()]),
  )
  const heldByTopic = new Map<string, string | null>()
  for (const topicId of publishedTopics.keys()) heldByTopic.set(topicId, null)

  const totalEdges = [...allowedByStudent.values()].reduce((sum, list) => sum + list.length, 0)
  const maxSteps = snapshot.students.length + totalEdges * 6 + 1000
  let steps = 0

  const hasRemaining = (studentId: string): boolean => {
    const allowed = allowedByStudent.get(studentId) ?? []
    const idx = nextIndex.get(studentId) ?? 0
    const seen = proposed.get(studentId) ?? new Set<string>()
    for (let i = idx; i < allowed.length; i += 1) {
      if (!seen.has(allowed[i]!)) return true
    }
    return false
  }

  const enforceTeacherCapacity = (teacherId: string): void => {
    const cap = effectiveCapacity.get(teacherId) ?? 0
    const topicIds = teacherTopicIds.get(teacherId) ?? []
    const heldTopics = topicIds.filter((topicId) => heldByTopic.get(topicId) != null)

    heldTopics.sort(
      (a, b) =>
        (topicOrderRank.get(`${teacherId}:${a}`) ?? 0) -
        (topicOrderRank.get(`${teacherId}:${b}`) ?? 0),
    )

    for (const droppedTopic of heldTopics.slice(cap)) {
      const studentId = heldByTopic.get(droppedTopic)
      heldByTopic.set(droppedTopic, null)
      if (studentId && hasRemaining(studentId)) queue.push(studentId)
    }
  }

  while (queue.length > 0 && steps++ < maxSteps) {
    const studentId = queue.shift()!
    const allowed = allowedByStudent.get(studentId) ?? []
    let idx = nextIndex.get(studentId) ?? 0
    const seen = proposed.get(studentId) ?? new Set<string>()

    let targetTopic: string | null = null
    while (idx < allowed.length) {
      const candidate = allowed[idx++]!
      if (!seen.has(candidate)) {
        targetTopic = candidate
        seen.add(candidate)
        break
      }
    }
    nextIndex.set(studentId, idx)
    if (!targetTopic) continue

    const currentHolder = heldByTopic.get(targetTopic) ?? null
    if (!currentHolder) {
      heldByTopic.set(targetTopic, studentId)
    } else {
      const rankMap = shortlistRankByTopic.get(targetTopic)!
      const newRank = rankMap.get(studentId)!
      const curRank = rankMap.get(currentHolder)!

      if (newRank < curRank || (newRank === curRank && studentId < currentHolder)) {
        heldByTopic.set(targetTopic, studentId)
        if (hasRemaining(currentHolder)) queue.push(currentHolder)
      } else {
        if (hasRemaining(studentId)) queue.push(studentId)
      }
    }

    const teacherId = publishedTopics.get(targetTopic)!.teacherProfileId
    enforceTeacherCapacity(teacherId)
  }

  // 汇总结果
  const topicByWinner = new Map<string, string>()
  for (const [topicId, studentId] of heldByTopic) {
    if (studentId) topicByWinner.set(studentId, topicId)
  }

  const preferencePriorityByPair = new Map<string, number>()
  for (const student of snapshot.students) {
    for (const pref of student.preferences) {
      preferencePriorityByPair.set(`${student.batchStudentId}:${pref.topicId}`, pref.priority)
    }
  }

  const results: MatchOutputItem[] = snapshot.students.map((student) => {
    const matchedTopicId = topicByWinner.get(student.batchStudentId) ?? null
    if (matchedTopicId) {
      return {
        batchStudentId: student.batchStudentId,
        topicId: matchedTopicId,
        teacherProfileId: publishedTopics.get(matchedTopicId)!.teacherProfileId,
        outcome: 'MATCHED',
        studentPriority:
          preferencePriorityByPair.get(`${student.batchStudentId}:${matchedTopicId}`) ?? null,
        teacherRank: shortlistRankByTopic.get(matchedTopicId)?.get(student.batchStudentId) ?? null,
        reasonCode: null,
      }
    }

    const allowed = allowedByStudent.get(student.batchStudentId) ?? []
    if (student.preferences.length === 0) {
      return {
        batchStudentId: student.batchStudentId,
        topicId: null,
        teacherProfileId: null,
        outcome: 'UNMATCHED',
        studentPriority: null,
        teacherRank: null,
        reasonCode: 'NO_PREFERENCE',
      }
    }
    if (allowed.length === 0) {
      return {
        batchStudentId: student.batchStudentId,
        topicId: null,
        teacherProfileId: null,
        outcome: 'UNMATCHED',
        studentPriority: null,
        teacherRank: null,
        reasonCode: 'NOT_SHORTLISTED',
      }
    }

    const anyTeacherNoCapacity = allowed.some(
      (topicId) =>
        (effectiveCapacity.get(publishedTopics.get(topicId)!.teacherProfileId) ?? 0) === 0,
    )

    return {
      batchStudentId: student.batchStudentId,
      topicId: null,
      teacherProfileId: null,
      outcome: 'CONFLICT',
      studentPriority: null,
      teacherRank: null,
      reasonCode: anyTeacherNoCapacity ? 'TEACHER_CAPACITY_EXHAUSTED' : 'LOST_COMPETITION',
    }
  })

  const teacherLoads = [...teacherTopicIds.keys()].toSorted().map((teacherProfileId) => ({
    teacherProfileId,
    matchedCount: results.filter((r) => r.teacherProfileId === teacherProfileId).length,
    capacityLimit: snapshot.capacityLimit,
    effectiveCapacity: effectiveCapacity.get(teacherProfileId) ?? 0,
  }))

  return {
    results,
    statistics: {
      totalStudents: results.length,
      matchedCount: results.filter((r) => r.outcome === 'MATCHED').length,
      unmatchedCount: results.filter((r) => r.outcome === 'UNMATCHED').length,
      conflictCount: results.filter((r) => r.outcome === 'CONFLICT').length,
      teacherLoads,
    },
  }
}
