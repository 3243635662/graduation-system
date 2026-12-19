import { PermissionCode } from '@graduation/shared'
import type {
  CreateTopicInput,
  ReviewTopicInput,
  TopicDetail,
  TopicListQuery,
  TopicReviewItem,
  UpdateTopicInput,
} from '@graduation/shared'
import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { ApiErrorResponse } from '../../common/decorators/api-error-response.decorator.js'
import { ApiPaginatedSuccessResponse } from '../../common/decorators/api-paginated-success-response.decorator.js'
import { ApiSuccessResponse } from '../../common/decorators/api-success-response.decorator.js'
import { PaginatedQuery } from '../../common/decorators/paginated-query.decorator.js'
import { idParamSchema, type IdParam } from '../../common/schemas/id-param.schema.js'
import { CurrentUser } from '../auth/decorators/current-user.decorator.js'
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js'
import type { AuthUserContext } from '../auth/types/auth-user.type.js'
import {
  organizationForbidden,
  OrganizationScopeService,
  type OrganizationScope,
} from '../rbac/authorization/organization-scope.service.js'
import { PermissionsGuard } from '../rbac/authorization/permissions.guard.js'
import { RequirePermissions } from '../rbac/authorization/require-permissions.decorator.js'
import {
  createTopicSchema,
  reviewTopicSchema,
  topicListQuerySchema,
  updateTopicSchema,
} from './topics.schema.js'
import { TopicsService } from './topics.service.js'

/**
 * 课题申报、审核与浏览接口。
 *
 * 注意路由顺序：`/my`、`/pending-review` 必须先于 `/:id` 声明，
 * 否则会被动态路径吞掉。
 */
@ApiTags('毕业设计课题')
@ApiBearerAuth('access-token')
@Controller('topics')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class TopicsController {
  constructor(
    private readonly service: TopicsService,
    private readonly scopeService: OrganizationScopeService,
  ) {}

  @Post()
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_CREATE)
  @ApiOperation({ summary: '教师创建课题草稿' })
  @ApiSuccessResponse({ status: 201, description: '创建成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '该批次下课题编号已存在' })
  create(
    @CurrentUser() authUser: AuthUserContext,
    @Body({ schema: createTopicSchema }) body: CreateTopicInput,
  ): Promise<TopicDetail> {
    return this.service.create(body, authUser.userId)
  }

  @Get('my')
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_CREATE)
  @ApiOperation({ summary: '分页查询我申报的课题' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  listMine(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(topicListQuerySchema) query: TopicListQuery,
  ) {
    return this.service.listMine(query, authUser.userId)
  }

  @Get('pending-review')
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_REVIEW)
  @ApiOperation({ summary: '分页查询待审核课题（按审核组织范围）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 403, code: 40300, message: '没有可用的课题审核组织范围' })
  async listPendingReview(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(topicListQuerySchema) query: TopicListQuery,
  ) {
    const scope = await this.reviewScope(authUser.userId)

    return this.service.listPendingReview(query, scope)
  }

  @Get()
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_READ)
  @ApiOperation({ summary: '浏览课题库（学生仅可见已发布课题）' })
  @ApiPaginatedSuccessResponse({ itemSchema: { type: 'object' } })
  async browse(
    @CurrentUser() authUser: AuthUserContext,
    @PaginatedQuery(topicListQuerySchema) query: TopicListQuery,
  ) {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.GRADUATION_TOPIC_READ,
    )

    return this.service.listPublished(query, authUser.userId, scope)
  }

  @Get(':id')
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_READ)
  @ApiOperation({ summary: '课题详情（学生只看到已发布版本，不含审核记录）' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 404, code: 40400, message: '课题不存在' })
  async findOne(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    const scope = await this.scopeService.resolve(
      authUser.userId,
      PermissionCode.GRADUATION_TOPIC_READ,
    )

    return this.service.findDetail(params.id, authUser.userId, scope)
  }

  @Get(':id/reviews')
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_REVIEW)
  @ApiOperation({ summary: '查询课题审核历史（仅管理员）' })
  @ApiSuccessResponse({ description: '查询成功', dataSchema: { type: 'array', items: {} } })
  async listReviews(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<TopicReviewItem[]> {
    const scope = await this.reviewScope(authUser.userId)

    return this.service.listReviews(params.id, scope)
  }

  @Patch(':id')
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_CREATE)
  @ApiOperation({ summary: '教师修改课题（草稿原地更新，其它状态生成新版本）' })
  @ApiSuccessResponse({ description: '修改成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '当前版本不允许修改' })
  update(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateTopicSchema }) body: UpdateTopicInput,
  ): Promise<TopicDetail> {
    return this.service.update(params.id, body, authUser.userId)
  }

  @Post(':id/submit-review')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_CREATE)
  @ApiOperation({ summary: '教师提交课题审核（重复提交幂等）' })
  @ApiSuccessResponse({ description: '提交成功', dataSchema: { type: 'object' } })
  submitReview(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<TopicDetail> {
    return this.service.submitReview(params.id, authUser.userId)
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_CREATE)
  @ApiOperation({ summary: '教师撤回课题（已发布课题不可撤回）' })
  @ApiSuccessResponse({ description: '撤回成功', dataSchema: { type: 'object' } })
  withdraw(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<TopicDetail> {
    return this.service.withdraw(params.id, authUser.userId)
  }

  @Post(':id/review')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_REVIEW)
  @ApiOperation({ summary: '管理员审核课题版本' })
  @ApiSuccessResponse({ description: '审核成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '当前版本不在待审核状态' })
  async review(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: reviewTopicSchema }) body: ReviewTopicInput,
  ): Promise<TopicDetail> {
    const scope = await this.reviewScope(authUser.userId)

    return this.service.review(params.id, body, authUser.userId, scope)
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_REVIEW)
  @ApiOperation({ summary: '管理员发布审核通过的课题版本' })
  @ApiSuccessResponse({ description: '发布成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '当前版本尚未审核通过' })
  async publish(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<TopicDetail> {
    const scope = await this.reviewScope(authUser.userId)

    return this.service.publish(params.id, authUser.userId, scope)
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermissions(PermissionCode.GRADUATION_TOPIC_REVIEW)
  @ApiOperation({ summary: '管理员关闭已发布课题' })
  @ApiSuccessResponse({ description: '关闭成功', dataSchema: { type: 'object' } })
  @ApiErrorResponse({ status: 409, code: 40900, message: '只有已发布的课题可以关闭' })
  async close(
    @CurrentUser() authUser: AuthUserContext,
    @Param({ schema: idParamSchema }) params: IdParam,
  ): Promise<TopicDetail> {
    const scope = await this.reviewScope(authUser.userId)

    return this.service.close(params.id, authUser.userId, scope)
  }

  /** 教师 REVIEW 权限是 ASSIGNED 范围，resolve 返回 NONE，天然挡住教师审核 */
  private async reviewScope(actorId: string): Promise<OrganizationScope> {
    const scope = await this.scopeService.resolve(actorId, PermissionCode.GRADUATION_TOPIC_REVIEW)

    if (scope.kind === 'NONE') {
      throw organizationForbidden('没有可用的课题审核组织范围')
    }

    return scope
  }
}
