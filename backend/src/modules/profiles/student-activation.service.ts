import type { SendStudentActivationError, SendStudentActivationResult } from '@graduation/shared'
import { PermissionCode } from '@graduation/shared'
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'

import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { EmailService } from '../auth/email/email.service.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { OrganizationService } from '../rbac/organizations/organization.service.js'
import { generateBindingCode, hashBindingCode } from './student-binding-code.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export interface SendActivationOptions {
  classIds?: string[]
  profileIds?: string[]
}

interface ActivationCandidate {
  id: string
  studentNo: string
  name: string
  email: string | null
  userId: string | null
  classId: string | null
}

interface ActivationScope {
  /** 是否覆盖整个学校（含未分班学生） */
  schoolWide: boolean
  /** 允许的班级/组织范围；null 表示不限 */
  allowedOrgUnitIds: string[] | null
}

function forbidden(): ForbiddenException {
  return new ForbiddenException({
    code: 40300,
    data: null,
    message: '没有该组织范围的激活码发送权限',
  })
}

/**
 * 学生花名册激活。
 *
 * - 激活码与绑定码共用同一份哈希：发送时生成明文发到档案邮箱，服务端不保存明文；
 * - 每次发送都会重新生成激活码并在邮件发送成功后覆盖旧码；
 * - 批量发送按角色组织范围过滤：学校管理员覆盖全校（含未分班学生），院系/专业管理员仅授权范围；
 * - 支持向全部未激活学生批量发送、按勾选的具体学生发送，以及单个学生发送；
 * - 邮箱填写错误时由有权限的管理员修正档案邮箱后重发，学生注册邮箱必须与档案一致。
 */
@Injectable()
export class StudentActivationService {
  private readonly logger = new Logger(StudentActivationService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly scopeService: OrganizationScopeService,
    private readonly organizationService: OrganizationService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  private async resolveScope(actorId: string): Promise<ActivationScope> {
    const scope = await this.scopeService.resolve(actorId, PermissionCode.STUDENT_PROFILE_UPDATE)

    if (scope.kind === 'NONE') throw forbidden()
    if (scope.kind === 'ALL') {
      return { schoolWide: true, allowedOrgUnitIds: null }
    }

    const schoolWide = await this.organizationService.hasSchoolNode(scope.orgUnitIds)

    return { schoolWide, allowedOrgUnitIds: scope.orgUnitIds }
  }

  private canAccessProfile(scope: ActivationScope, profile: ActivationCandidate): boolean {
    if (scope.schoolWide) return true
    if (!profile.classId) return false

    return scope.allowedOrgUnitIds?.includes(profile.classId) ?? false
  }

  /**
   * 批量发送激活码。
   *
   * - 不传目标时：向授权范围内全部未激活学生发送（学校管理员包含未分班学生）；
   * - 传 profileIds：向勾选的学生发送；
   * - 传 classIds：按班级收窄范围；
   * - 已发送过激活码的账号会重新生成新码，邮件发送成功后覆盖旧码。
   */
  async sendBatch(
    actorId: string,
    options: SendActivationOptions = {},
  ): Promise<SendStudentActivationResult> {
    const scope = await this.resolveScope(actorId)
    const classIds = options.classIds?.filter(Boolean)
    const profileIds = options.profileIds?.filter(Boolean)

    if (classIds?.length && profileIds?.length) {
      throw new BadRequestException('不能同时指定班级与具体学生')
    }

    if (profileIds?.length) {
      const uniqueIds = [...new Set(profileIds)]
      const profiles = await this.prisma.studentProfile.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          studentNo: true,
          name: true,
          email: true,
          userId: true,
          classId: true,
        },
        orderBy: { studentNo: 'asc' },
      })

      if (profiles.length !== uniqueIds.length) {
        if (uniqueIds.length === 1) throw new NotFoundException('学生档案不存在')

        throw new BadRequestException('部分学生档案不存在')
      }

      if (profiles.some((profile) => !this.canAccessProfile(scope, profile))) {
        throw forbidden()
      }

      return this.deliver(actorId, profiles, {
        action:
          uniqueIds.length === 1
            ? 'student.activation.single_send'
            : 'student.activation.batch_send',
        profileIds: uniqueIds,
      })
    }

    // 全校范围：classIds 可选收窄；院系/专业范围：必须与授权组织取交集
    let targetClassIds: string[] | null | undefined = null

    if (classIds?.length) {
      const allowed = scope.allowedOrgUnitIds
      targetClassIds =
        allowed === null ? [...new Set(classIds)] : classIds.filter((id) => allowed.includes(id))

      if (targetClassIds.length === 0) throw forbidden()
    } else if (!scope.schoolWide) {
      targetClassIds = scope.allowedOrgUnitIds

      if (!targetClassIds || targetClassIds.length === 0) throw forbidden()
    }

    const where = {
      userId: null,
      email: { not: null },
      ...(targetClassIds && targetClassIds.length > 0 ? { classId: { in: targetClassIds } } : {}),
    }

    const profiles = await this.prisma.studentProfile.findMany({
      where,
      select: {
        id: true,
        studentNo: true,
        name: true,
        email: true,
        userId: true,
        classId: true,
      },
      orderBy: { studentNo: 'asc' },
    })

    return this.deliver(actorId, profiles, { action: 'student.activation.batch_send' })
  }

  /** 单独向某个学生发送激活码 */
  async sendSingle(actorId: string, profileId: string): Promise<SendStudentActivationResult> {
    return this.sendBatch(actorId, { profileIds: [profileId] })
  }

  private async deliver(
    actorId: string,
    profiles: ActivationCandidate[],
    meta: { action: string; profileIds?: string[] },
  ): Promise<SendStudentActivationResult> {
    const result: SendStudentActivationResult = {
      total: profiles.length,
      sent: 0,
      failed: 0,
      errors: [] as SendStudentActivationError[],
    }

    for (const profile of profiles) {
      if (profile.userId) {
        result.failed += 1
        result.errors.push({ studentNo: profile.studentNo, reason: '该学生已激活账号' })
        continue
      }

      const targetEmail = profile.email?.trim() ?? ''

      if (!targetEmail) {
        result.failed += 1
        result.errors.push({ studentNo: profile.studentNo, reason: '档案缺少邮箱' })
        continue
      }

      if (!EMAIL_PATTERN.test(targetEmail)) {
        result.failed += 1
        result.errors.push({ studentNo: profile.studentNo, reason: '档案邮箱格式无效' })
        continue
      }

      // 每次发送都换一个新码，旧码在邮件发送成功后立即失效
      const code = generateBindingCode()

      try {
        await this.email.sendStudentActivationCode({
          to: targetEmail,
          code,
          studentNo: profile.studentNo,
          displayName: profile.name,
          expiresInSeconds: 0,
        })

        await this.prisma.studentProfile.update({
          where: { id: profile.id },
          data: {
            bindingCodeHash: hashBindingCode(code),
            activationSentAt: new Date(),
          },
        })

        result.sent += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn(`学生激活码发送失败（学号 ${profile.studentNo}）：${message}`)
        result.failed += 1
        result.errors.push({
          studentNo: profile.studentNo,
          reason: error instanceof HttpException ? error.message : '邮件发送失败',
        })
      }
    }

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: meta.action,
      targetType: 'STUDENT_PROFILE',
      ...(meta.profileIds?.length === 1 ? { targetId: meta.profileIds[0] } : {}),
      after: {
        total: result.total,
        sent: result.sent,
        failed: result.failed,
        ...(meta.profileIds ? { profileIds: meta.profileIds } : {}),
      },
    })

    return result
  }

  /** 修正未激活学生的档案邮箱；已绑定账号的学生必须走账号换绑流程 */
  async correctEmail(profileId: string, email: string, actorId: string) {
    const normalized = email.trim().toLowerCase()

    if (!EMAIL_PATTERN.test(normalized)) throw new BadRequestException('邮箱格式不正确')

    const profile = await this.prisma.studentProfile.findUnique({
      where: { id: profileId },
      select: { id: true, studentNo: true, userId: true, classId: true },
    })

    if (!profile) throw new BadRequestException('学生档案不存在')
    if (profile.userId) {
      throw new BadRequestException('该学生已激活账号，请由本人通过账号换绑流程修改邮箱')
    }

    if (profile.classId) {
      await this.scopeService.assertOrgUnitAccess(
        actorId,
        PermissionCode.STUDENT_PROFILE_UPDATE,
        profile.classId,
      )
    } else {
      await this.resolveScope(actorId)
    }

    const updated = await this.prisma.studentProfile.update({
      where: { id: profileId },
      data: { email: normalized, activationSentAt: null },
      select: { id: true, studentNo: true, email: true },
    })

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'student.activation.email_corrected',
      targetType: 'STUDENT_PROFILE',
      targetId: profileId,
      after: { studentNo: profile.studentNo, email: normalized },
    })

    return updated
  }
}
