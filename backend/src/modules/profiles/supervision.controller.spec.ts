import { ForbiddenException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import type { OrganizationScope } from '../rbac/authorization/organization-scope.service.js'
import { SupervisionController } from './supervision.controller.js'
import type { AssignSupervisionBody, ReassignSupervisionBody } from './supervision.schema.js'
import type { SupervisionService } from './supervision.service.js'

const actor: AuthUserContext = { userId: 'user-1', sessionId: 'session-1' }
const body = {
  studentProfileId: 'student-1',
  teacherProfileId: 'teacher-1',
  batchId: 'batch-1',
  isPrimary: true,
  source: 'MANUAL',
} as AssignSupervisionBody

function createController(scope: OrganizationScope) {
  const service = {
    list: vi.fn().mockResolvedValue({ list: [], total: 0 }),
    listHistory: vi.fn().mockResolvedValue({ list: [], total: 0 }),
    assign: vi.fn().mockResolvedValue({ id: 'assignment-1' }),
    revoke: vi.fn().mockResolvedValue('assignment-1'),
    reassign: vi.fn().mockResolvedValue({ id: 'assignment-1' }),
  }
  const scopeService = { resolve: vi.fn().mockResolvedValue(scope) }

  return {
    controller: new SupervisionController(
      service as unknown as SupervisionService,
      scopeService as never,
    ),
    service,
    scopeService,
  }
}

describe('SupervisionController 组织范围', () => {
  it('分配指导关系时按登录用户解析范围并下传给 Service', async () => {
    const scope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['dept-a', 'class-a'] }
    const harness = createController(scope)

    await harness.controller.assign(actor, body)

    expect(harness.scopeService.resolve).toHaveBeenCalledWith(
      'user-1',
      'supervision:assignment:assign',
    )
    expect(harness.service.assign).toHaveBeenCalledWith(body, 'user-1', undefined, scope)
  })

  it('撤销和改派按各自写权限解析范围', async () => {
    const scope: OrganizationScope = { kind: 'ALL' }
    const harness = createController(scope)
    const reassignBody: ReassignSupervisionBody = {
      teacherProfileId: 'teacher-2',
      source: 'MANUAL',
      reason: '调整',
    }

    await harness.controller.revoke(actor, { id: 'assignment-1' }, { reason: '撤销' })
    await harness.controller.reassign(actor, { id: 'assignment-1' }, reassignBody)

    expect(harness.scopeService.resolve).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'supervision:assignment:revoke',
    )
    expect(harness.scopeService.resolve).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'supervision:assignment:reassign',
    )
  })

  it('NONE 范围直接返回 403，不会调用写服务', async () => {
    const harness = createController({ kind: 'NONE' })

    await expect(harness.controller.assign(actor, body)).rejects.toBeInstanceOf(ForbiddenException)
    expect(harness.service.assign).not.toHaveBeenCalled()
  })
})
