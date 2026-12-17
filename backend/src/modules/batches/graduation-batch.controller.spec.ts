import { ForbiddenException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import type { OrganizationScope } from '../rbac/authorization/organization-scope.service.js'
import { GraduationBatchController } from './graduation-batch.controller.js'
import type { GraduationBatchService } from './graduation-batch.service.js'

const actor: AuthUserContext = { userId: 'user-1', sessionId: 'session-1' }
const query = { page: 1, pageSize: 10 }

function createController(scope: OrganizationScope) {
  const service = {
    list: vi.fn().mockResolvedValue({ list: [], total: 0 }),
    findScopedDetail: vi.fn().mockResolvedValue({ id: 'batch-1' }),
  }
  const scopeService = { resolve: vi.fn().mockResolvedValue(scope) }
  const organizationService = {
    hasSchoolNode: vi.fn().mockResolvedValue(false),
    getSubtreeIds: vi.fn().mockResolvedValue([]),
  }

  return {
    controller: new GraduationBatchController(
      service as unknown as GraduationBatchService,
      scopeService as never,
      organizationService as never,
    ),
    service,
    scopeService,
  }
}

describe('GraduationBatchController 组织范围', () => {
  it('详情读取把登录用户范围下传给 Service', async () => {
    const scope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['class-a'] }
    const harness = createController(scope)

    await harness.controller.findOne(actor, { id: 'batch-1' })

    expect(harness.scopeService.resolve).toHaveBeenCalledWith('user-1', 'graduation:batch:read')
    expect(harness.service.findScopedDetail).toHaveBeenCalledWith('batch-1', scope)
  })

  it('列表读取把登录用户范围下传给 Service', async () => {
    const scope: OrganizationScope = { kind: 'SUBTREE', orgUnitIds: ['class-a'] }
    const harness = createController(scope)

    await harness.controller.list(actor, query)

    expect(harness.service.list).toHaveBeenCalledWith(query, scope)
  })

  it('NONE 范围直接返回 403', async () => {
    const harness = createController({ kind: 'NONE' })

    await expect(harness.controller.findOne(actor, { id: 'batch-1' })).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(harness.service.findScopedDetail).not.toHaveBeenCalled()
  })
})
