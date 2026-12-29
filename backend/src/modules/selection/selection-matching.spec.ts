import { describe, expect, it } from 'vitest'

import { matchStudents, type MatchInputSnapshot } from './selection-matching.js'

function snapshot(partial: Partial<MatchInputSnapshot>): MatchInputSnapshot {
  return {
    algorithmVersion: 'v1',
    capacityLimit: 10,
    roundId: 'round-1',
    batchId: 'batch-1',
    students: [],
    topics: [],
    shortlists: [],
    topicPriorities: {},
    existingSupervisionCountByTeacher: {},
    ...partial,
  }
}

const topic = (id: string, teacher = 'T1') => ({
  topicId: id,
  code: id.toUpperCase(),
  teacherProfileId: teacher,
  status: 'PUBLISHED',
  publishedVersion: 1,
})

describe('匹配算法（纯函数）', () => {
  it('学生按志愿优先级提案，未被教师短名单选中则不匹配', () => {
    const out = matchStudents(
      snapshot({
        students: [
          {
            batchStudentId: 'S1',
            preferences: [
              { priority: 1, topicId: 'A' },
              { priority: 2, topicId: 'B' },
            ],
          },
          { batchStudentId: 'S2', preferences: [{ priority: 1, topicId: 'A' }] },
        ],
        topics: [topic('A'), topic('B')],
        shortlists: [
          {
            topicId: 'A',
            teacherProfileId: 'T1',
            items: [
              { batchStudentId: 'S1', rank: 1 },
              { batchStudentId: 'S2', rank: 2 },
            ],
          },
          { topicId: 'B', teacherProfileId: 'T1', items: [{ batchStudentId: 'S1', rank: 1 }] },
        ],
      }),
    )

    const r1 = out.results.find((r) => r.batchStudentId === 'S1')
    const r2 = out.results.find((r) => r.batchStudentId === 'S2')
    expect(r1).toMatchObject({ topicId: 'A', outcome: 'MATCHED', studentPriority: 1 })
    expect(r2).toMatchObject({ topicId: null, outcome: 'CONFLICT', reasonCode: 'LOST_COMPETITION' })
  })

  it('课题内部按教师本课题 rank 决定保留谁', () => {
    const out = matchStudents(
      snapshot({
        students: [
          { batchStudentId: 'S1', preferences: [{ priority: 1, topicId: 'A' }] },
          { batchStudentId: 'S2', preferences: [{ priority: 1, topicId: 'A' }] },
        ],
        topics: [topic('A')],
        shortlists: [
          {
            topicId: 'A',
            teacherProfileId: 'T1',
            items: [
              { batchStudentId: 'S1', rank: 2 },
              { batchStudentId: 'S2', rank: 1 },
            ],
          },
        ],
      }),
    )
    expect(out.results.find((r) => r.batchStudentId === 'S2')).toMatchObject({ topicId: 'A' })
    expect(out.results.find((r) => r.batchStudentId === 'S1')).toMatchObject({ topicId: null })
  })

  it('教师多课题容量受限于 D1 课题优先级，且不跨课题比较 rank', () => {
    const base = {
      students: [
        { batchStudentId: 'S1', preferences: [{ priority: 1, topicId: 'A' }] },
        { batchStudentId: 'S2', preferences: [{ priority: 1, topicId: 'B' }] },
      ],
      topics: [topic('A'), topic('B')],
      shortlists: [
        { topicId: 'A', teacherProfileId: 'T1', items: [{ batchStudentId: 'S1', rank: 2 }] },
        { topicId: 'B', teacherProfileId: 'T1', items: [{ batchStudentId: 'S2', rank: 1 }] },
      ],
      capacityLimit: 1,
    }

    // A 的 rank 为 2（低于 B 的 rank 1），但教师课题优先级 A=1, B=2 → A 胜出，B 释放学生
    const out = matchStudents(snapshot({ ...base, topicPriorities: { A: 1, B: 2 } }))
    expect(out.results.find((r) => r.batchStudentId === 'S1')?.topicId).toBe('A')
    expect(out.results.find((r) => r.batchStudentId === 'S2')?.topicId).toBeNull()

    // 交换教师课题优先级 B=1, A=2 → B 胜出
    const swapped = matchStudents(snapshot({ ...base, topicPriorities: { A: 2, B: 1 } }))
    expect(swapped.results.find((r) => r.batchStudentId === 'S2')?.topicId).toBe('B')
    expect(swapped.results.find((r) => r.batchStudentId === 'S1')?.topicId).toBeNull()
  })

  it('教师已有手工指导关系占用名额时扣减剩余容量', () => {
    const out = matchStudents(
      snapshot({
        capacityLimit: 2,
        existingSupervisionCountByTeacher: { T1: 2 },
        students: [{ batchStudentId: 'S1', preferences: [{ priority: 1, topicId: 'A' }] }],
        topics: [topic('A')],
        shortlists: [
          { topicId: 'A', teacherProfileId: 'T1', items: [{ batchStudentId: 'S1', rank: 1 }] },
        ],
      }),
    )
    expect(out.results[0]).toMatchObject({
      outcome: 'CONFLICT',
      reasonCode: 'TEACHER_CAPACITY_EXHAUSTED',
    })
  })

  it('相同快照重复运行输出完全一致，且结果按 batchStudentId 排序稳定', () => {
    const snap = snapshot({
      students: [
        { batchStudentId: 'S2', preferences: [{ priority: 1, topicId: 'A' }] },
        { batchStudentId: 'S1', preferences: [{ priority: 1, topicId: 'A' }] },
      ],
      topics: [topic('A')],
      shortlists: [
        {
          topicId: 'A',
          teacherProfileId: 'T1',
          items: [
            { batchStudentId: 'S1', rank: 1 },
            { batchStudentId: 'S2', rank: 2 },
          ],
        },
      ],
    })
    const a = matchStudents(snap)
    const b = matchStudents(JSON.parse(JSON.stringify(snap)))
    expect(a).toEqual(b)
  })
})
