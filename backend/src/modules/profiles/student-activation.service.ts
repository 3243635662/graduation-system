import { PermissionCode } from '@graduation/shared'
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'

import { PrismaService } from '../../prisma/prisma.service.js'
import { AuditService } from '../audit/audit.service.js'
import { EmailService } from '../auth/email/email.service.js'
import { OrganizationScopeService } from '../rbac/authorization/organization-scope.service.js'
import { generateBindingCode, hashBindingCode } from './student-binding-code.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export interface SendActivationResult {
  total: number
  sent: number
  failed: number
  errors: Array<{ studentNo: string; reason: string }>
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
 * - 批量发送按角色组织范围过滤：学校管理员可全校发送，院系管理员仅本院；
 * - 邮箱填写错误时由有权限的管理员修正档案邮箱后重发，学生注册邮箱必须与档案一致。
 */
@Injectable()
export class StudentActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopeService: OrganizationScopeService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  /** 组织范围：ALL 返回 null；SUBTREE 返回班级 ID 集合；NONE 抛 403 */
  private async classIdsInScope(actorId: string): Promise<string[] | null> {
    const scope = await this.scopeService.resolve(actorId, PermissionCode.STUDENT_PROFILE_UPDATE)

    if (scope.kind === 'ALL') return null
    if (scope.kind === 'NONE') throw forbidden()

    return scope.orgUnitIds
  }

  async sendBatch(actorId: string, classIds?: string[]): Promise<SendActivationResult> {
    const scopedIds = await this.classIdsInScope(actorId)

    // 全校范围：classIds 可进一步收窄；院系范围：必须与授权班级取交集
    const targetIds =
      scopedIds === null
        ? classIds
        : classIds
          ? scopedIds.filter((id) => classIds.includes(id))
          : scopedIds

    if (scopedIds !== null && (targetIds?.length ?? 0) === 0) throw forbidden()

    const where = {
      userId: null,
      bindingCodeHash: { not: null },
      email: { not: null },
      ...(targetIds && targetIds.length > 0 ? { classId: { in: targetIds } } : {}),
    }

    const profiles = await this.prisma.studentProfile.findMany({
      where,
      select: { id: true, studentNo: true, name: true, email: true },
      orderBy: { studentNo: 'asc' },
    })

    const result: SendActivationResult = { total: profiles.length, sent: 0, failed: 0, errors: [] }

    for (const profile of profiles) {
      // 每次发送都换一个新码，旧码立即失效
      const code = generateBindingCode()

      try {
        await this.email.sendStudentActivationCode({
          to: profile.email!,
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
      } catch {
        result.failed += 1
        result.errors.push({ studentNo: profile.studentNo, reason: '邮件发送失败' })
      }
    }

    await this.audit.record({
      actor: { type: 'USER', userId: actorId },
      action: 'student.activation.batch_send',
      targetType: 'STUDENT_PROFILE',
      after: { total: result.total, sent: result.sent, failed: result.failed },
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
      await this.classIdsInScope(actorId)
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
