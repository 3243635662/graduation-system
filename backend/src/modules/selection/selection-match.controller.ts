import { PermissionCode } from '@graduation/shared'
import type { MatchOverview, MatchRunSummary } from '@graduation/shared'
import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { SelectionMatchService } from './selection-match.service.js'

/** 双向选择 P4：匹配建议与运行快照（只读建议，不直接写正式分配） */
@ApiTags('双向选择匹配建议')
@ApiBearerAuth('access-token')
@Controller('selection/rounds')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SelectionMatchController {
  constructor(
    private readonly service: SelectionMatchService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  @Post(':id/match')
  @RequirePermissions(PermissionCode.SELECTION_MATCH_RUN)
  @ApiOperation({ summary: '运行稳定匹配建议并保存输入/输出快照' })
  async runMatch(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<MatchRunSummary> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_MATCH_RUN,
    )
    return this.service.runMatch(params.id, authUser.userId, scope)
  }

  @Get(':id/matches')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  @ApiOperation({ summary: '查看最近一次匹配建议与结果' })
  async latestMatch(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<MatchOverview> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_ROUND_READ,
    )
    return this.service.getLatestMatch(params.id, scope)
  }
}
