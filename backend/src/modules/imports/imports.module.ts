import { Module } from '@nestjs/common'

import { PrismaModule } from '../../prisma/prisma.module.js'
import { ImportJobService } from './import-job.service.js'

/**
 * 通用导入基础设施模块。
 *
 * 只提供 ImportJob / ImportRow 的持久化与状态流转；
 * 具体业务解析与校验在各自业务模块中实现。
 */
@Module({
  imports: [PrismaModule],
  providers: [ImportJobService],
  exports: [ImportJobService],
})
export class ImportsModule {}
