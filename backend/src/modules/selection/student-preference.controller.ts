import { PermissionCode } from '@graduation/shared'
import type { MyPreferenceOverview } from '@graduation/shared'
import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  submitPreferenceSchema,
  unlockPreferenceSchema,
  withdrawPreferenceSchema,
  type SubmitPreferenceBody,
  type UnlockPreferenceBody,
  type WithdrawPreferenceBody,
} from './selection.schema.js'
import { StudentPreferenceService } from './student-preference.service.js'

/** 双向选择 P2：学生志愿提交、风险知情确认、撤回与管理员特殊解锁 */
@ApiTags('学生志愿')
@ApiBearerAuth('access-token')
@Controller('selection/preferences')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class StudentPreferenceController {
  constructor(
    private readonly service: StudentPreferenceService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  @Get('my')
  @RequirePermissions(PermissionCode.SELECTION_PREFERENCE_SUBMIT)
  @ApiOperation({ summary: '查询本人当前轮次志愿与历史（可选指定 batchId）' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'object' } })
  getMy(
    @CurrentUser() authUser: AuthUserContext,
    @Query('batchId') batchIdRaw?: string,
  ): Promise<MyPreferenceOverview> {
    return this.service.getMyOverview(batchIdRaw, authUser.userId)
  }

  @Put('my')
  @RequirePermissions(PermissionCode.SELECTION_PREFERENCE_SUBMIT)
  @ApiOperation({ summary: '提交或调整本人志愿（少于 3 个须风险知情确认）' })
  @ApiSuccessResponse({ description: '提交成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 400, code: 40000, message: '志愿数量、课题或风险确认不合法' })
  @ApiErrorResponse({ status: 409, code: 40900, message: '志愿已截止锁定或版本冲突' })
  submitMy(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: submitPreferenceSchema }) body: SubmitPreferenceBody,
  ): Promise<MyPreferenceOverview> {
    return this.service.submitMyPreference(body, authUser.userId)
  }

  @Post('my/withdraw')
  @RequirePermissions(PermissionCode.SELECTION_PREFERENCE_SUBMIT)
  @ApiOperation({ summary: '在开放期内主动撤回本人志愿' })
  @ApiSuccessResponse({ description: '撤回成功', dataSchema: { type: 'object' } })
  withdrawMy(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: withdrawPreferenceSchema }) body: WithdrawPreferenceBody,
  ): Promise<MyPreferenceOverview> {
    return this.service.withdrawMyPreference(body.roundId, authUser.userId)
  }

  @Post(':id/unlock')
  @RequirePermissions(PermissionCode.SELECTION_PREFERENCE_UNLOCK)
  @ApiOperation({ summary: '管理员特殊解锁学生志愿（原因必填并审计）' })
  @ApiSuccessResponse({ description: '解锁成功', dataSchema: { type: 'object' } })
  async unlock(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: unlockPreferenceSchema }) body: UnlockPreferenceBody,
  ): Promise<MyPreferenceOverview> {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.SELECTION_PREFERENCE_UNLOCK,
    )

    return this.service.unlockPreference(params.id, body.reason, authUser.userId, scope)
  }
}
