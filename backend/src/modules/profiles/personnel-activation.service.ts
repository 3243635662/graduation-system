import type { SendPersonnelActivationResult } from '@graduation/shared'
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
import { generateBindingCode, hashBindingCode } from './student-binding-code.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

@Injectable()
export class PersonnelActivationService {
  private readonly logger = new Logger(PersonnelActivationService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly scopeService: OrganizationScopeService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  async sendBatch(actorId: string, profileIds?: string[]): Promise<SendPersonnelActivationResult> {
    const scope = await this.scopeService.resolve(actorId, PermissionCode.PERSONNEL_PROFILE_UPDATE)

    if (scope.kind === 'NONE') throw new ForbiddenException('没有教职工激活码发送权限')

    const uniqueIds = profileIds?.length ? [...new Set(profileIds.filter(Boolean))] : undefined
    const selected = await this.prisma.personnelProfile.findMany({
      where: {
        ...(uniqueIds ? { id: { in: uniqueIds } } : {}),
        ...(!uniqueIds ? { employeeNo: { not: null } } : {}),
        ...(scope.kind === 'SUBTREE'
          ? { primaryOrganizationUnitId: { in: scope.orgUnitIds } }
          : {}),
        ...(!uniqueIds ? { user: { emailVerifiedAt: null } } : {}),
      },
      select: {
        id: true,
        employeeNo: true,
        user: { select: { realName: true, email: true, emailVerifiedAt: true } },
      },
      orderBy: [{ employeeNo: 'asc' }, { id: 'asc' }],
    })

    if (uniqueIds && selected.length !== uniqueIds.length) {
      const foundIds = new Set(selected.map((profile) => profile.id))
      const missingOrOutOfScope = uniqueIds.find((id) => !foundIds.has(id))
      if (missingOrOutOfScope) {
        const exists = await this.prisma.personnelProfile.findUnique({
          where: { id: missingOrOutOfScope },
          select: { id: true, primaryOrganizationUnitId: true },
        })
        if (!exists) throw new NotFoundException('工作人员档案不存在')
        if (
          scope.kind === 'SUBTREE' &&
          !scope.orgUnitIds.includes(exists.primaryOrganizationUnitId)
        ) {
          throw new ForbiddenException('没有该组织范围的激活码发送权限')
        }
      }
    }

    const result: SendPersonnelActivationResult = {
      total: uniqueIds?.length ?? selected.length,
      sent: 0,
      failed: 0,
      errors: [],
    }

    for (const profile of selected) {
      const employeeNo = profile.employeeNo ?? '无工号'
      const targetEmail = profile.user.email?.trim() ?? ''

      if (profile.user.emailVerifiedAt) {
        result.failed += 1
        result.errors.push({ employeeNo, reason: '该账号已激活' })
        continue
      }
      if (!targetEmail) {
        result.failed += 1
        result.errors.push({ employeeNo, reason: '档案缺少邮箱' })
        continue
      }
      if (!profile.employeeNo) {
        result.failed += 1
        result.errors.push({ employeeNo, reason: '档案缺少工号' })
        continue
      }
      if (!EMAIL_PATTERN.test(targetEmail)) {
        result.failed += 1
        result.errors.push({ employeeNo, reason: '档案邮箱格式无效' })
        continue
      }

      const code = generateBindingCode()
      try {
        await this.email.sendPersonnelActivationCode({
          to: targetEmail,
          code,
          employeeNo,
          displayName: profile.user.realName,
          expiresInSeconds: 0,
        })
        await this.prisma.personnelProfile.update({
          where: { id: profile.id },
          data: { activationCodeHash: hashBindingCode(code), activationSentAt: new Date() },
        })
        result.sent += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn(`教职工激活码发送失败（工号 ${employeeNo}）：${message}`)
        result.failed += 1
        result.errors.push({
          employeeNo,
          reason: error instanceof HttpException ? error.message : '邮件发送失败',
        })
      }
    }

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action:
        uniqueIds?.length === 1
          ? 'personnel.activation.single_send'
          : 'personnel.activation.batch_send',
      targetType: 'PERSONNEL_PROFILE',
      ...(uniqueIds?.length === 1 ? { targetId: uniqueIds[0] } : {}),
      after: {
        total: result.total,
        sent: result.sent,
        failed: result.failed,
        ...(uniqueIds ? { profileIds: uniqueIds } : {}),
      },
    })

    return result
  }

  async correctEmail(profileId: string, email: string, actorId: string) {
    const normalized = email.trim().toLowerCase()
    if (!EMAIL_PATTERN.test(normalized)) throw new BadRequestException('邮箱格式不正确')

    const profile = await this.prisma.personnelProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        employeeNo: true,
        userId: true,
        primaryOrganizationUnitId: true,
        user: { select: { emailVerifiedAt: true } },
      },
    })
    if (!profile) throw new NotFoundException('工作人员档案不存在')
    if (profile.user.emailVerifiedAt) {
      throw new BadRequestException('该账号已激活，请由本人通过账号换绑流程修改邮箱')
    }
    await this.scopeService.assertOrgUnitAccess(
      actorId,
      PermissionCode.PERSONNEL_PROFILE_UPDATE,
      profile.primaryOrganizationUnitId,
    )

    const existingEmail = await this.prisma.user.findUnique({
      where: { email: normalized },
      select: { id: true },
    })
    if (existingEmail && existingEmail.id !== profile.userId) {
      throw new BadRequestException('该邮箱已被其他账号使用')
    }

    const updated = await this.prisma.user.update({
      where: { id: profile.userId },
      data: { email: normalized },
      select: { id: true, email: true },
    })
    await this.prisma.personnelProfile.update({
      where: { id: profileId },
      data: { activationCodeHash: null, activationSentAt: null },
    })
    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'personnel.activation.email_corrected',
      targetType: 'PERSONNEL_PROFILE',
      targetId: profileId,
      after: { employeeNo: profile.employeeNo, email: updated.email },
    })
    return { id: profileId, employeeNo: profile.employeeNo, email: updated.email }
  }
}
