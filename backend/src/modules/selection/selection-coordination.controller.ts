import { PermissionCode } from '@graduation/shared'
import type {
  ManualAdjustmentItem,
  PublishPreview,
  PublishResult,
  SelectionExitRecordItem,
} from '@graduation/shared'
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'

import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import { SelectionCoordinationService } from './selection-coordination.service.js'
import { SelectionPublishService } from './selection-publish.service.js'
import {
  adminAdjustmentDecisionSchema,
  exitDecisionSchema,
  partyDecisionSchema,
  proposeAdjustmentSchema,
  proposeExitSchema,
  saveCoordinationSchema,
  type AdminAdjustmentDecisionBody,
  type ExitDecisionBody,
  type PartyDecisionBody,
  type ProposeAdjustmentBody,
  type ProposeExitBody,
  type SaveCoordinationBody,
} from './selection.schema.js'

/** 双向选择 P5：协调、调剂三方确认、退出审批与统一发布 */
@ApiTags('双向选择协调与统一发布')
@ApiBearerAuth('access-token')
@Controller('selection')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class SelectionCoordinationController {
  constructor(
    private readonly coordination: SelectionCoordinationService,
    private readonly publishService: SelectionPublishService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  private async adminScope(userId: string, code: string) {
    return this.scopeService.resolve(userId, code)
  }

  @Get('adjustments')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
  async listAdjustments(
    @CurrentUser() user: AuthUserContext,
    @Query('batchId') batchId = '',
  ): Promise<ManualAdjustmentItem[]> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
    return this.coordination.listAdjustments(batchId, scope)
  }

  @Get('adjustments/my')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_CONFIRM)
  listMyAdjustments(@CurrentUser() user: AuthUserContext): Promise<ManualAdjustmentItem[]> {
    return this.coordination.listMyAdjustments(user.userId)
  }

  @Post('rounds/:id/adjustments')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
  async proposeAdjustment(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: proposeAdjustmentSchema }) body: ProposeAdjustmentBody,
  ): Promise<ManualAdjustmentItem> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
    return this.coordination.proposeAdjustment(params.id, body, user.userId, scope)
  }

  @Post('adjustments/:id/confirm')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_CONFIRM)
  confirmAdjustment(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: partyDecisionSchema }) body: PartyDecisionBody,
  ): Promise<ManualAdjustmentItem> {
    return this.coordination.confirmMyAdjustment(params.id, body, user.userId)
  }

  @Post('adjustments/:id/admin-decision')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
  async adminDecideAdjustment(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: adminAdjustmentDecisionSchema }) body: AdminAdjustmentDecisionBody,
  ): Promise<ManualAdjustmentItem> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
    return this.coordination.adminDecideAdjustment(params.id, body, user.userId, scope)
  }

  @Get('rounds/:id/exits')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  listExits(@Param({ schema: idParamSchema }) params: IdParam): Promise<SelectionExitRecordItem[]> {
    return this.coordination.listExits(params.id)
  }

  @Post('rounds/:id/exits')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
  async proposeExitByAdmin(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: proposeExitSchema }) body: ProposeExitBody,
  ): Promise<SelectionExitRecordItem> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_ADJUSTMENT_PROPOSE)
    return this.coordination.proposeExitByAdmin(
      params.id,
      {
        batchStudentId: body.batchStudentId ?? '',
        exitType: body.exitType ?? 'ADMIN_EXCLUDE',
        reason: body.reason,
      },
      user.userId,
      scope,
    )
  }

  @Post('exit-records/my')
  @RequirePermissions(PermissionCode.SELECTION_ADJUSTMENT_CONFIRM)
  proposeMyExit(
    @CurrentUser() user: AuthUserContext,
    @Body({ schema: proposeExitSchema }) body: ProposeExitBody,
  ): Promise<SelectionExitRecordItem> {
    return this.coordination.proposeMyExit(body.roundId ?? '', body.reason, user.userId)
  }

  @Post('exit-records/:id/decision')
  @RequirePermissions(PermissionCode.SELECTION_COORDINATE)
  async decideExit(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: exitDecisionSchema }) body: ExitDecisionBody,
  ): Promise<SelectionExitRecordItem> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_COORDINATE)
    return this.coordination.decideExit(params.id, body, user.userId, scope)
  }

  @Post('rounds/:id/coordination-decisions')
  @RequirePermissions(PermissionCode.SELECTION_COORDINATE)
  async saveDecisions(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: saveCoordinationSchema }) body: SaveCoordinationBody,
  ) {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_COORDINATE)
    await this.coordination.saveDecisions(params.id, body, user.userId, scope)
    return { saved: body.items.length }
  }

  @Get('rounds/:id/publish-preview')
  @RequirePermissions(PermissionCode.SELECTION_ROUND_READ)
  async previewPublish(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<PublishPreview> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_ROUND_READ)
    return this.publishService.previewPublish(params.id, scope)
  }

  @Post('rounds/:id/publish')
  @RequirePermissions(PermissionCode.SELECTION_PUBLISH)
  async publishRound(
    @CurrentUser() user: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<PublishResult> {
    const scope = await this.adminScope(user.userId, PermissionCode.SELECTION_PUBLISH)
    return this.publishService.publishRound(params.id, user.userId, scope)
  }
}
