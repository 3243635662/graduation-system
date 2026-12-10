import { z } from 'zod'

import { HTTP_UPLOAD_PURPOSES } from './file.constants.js'

/** 通用上传端点的用途白名单（query 参数） */
export const fileUploadQuerySchema = z.object({
  purpose: z.enum(HTTP_UPLOAD_PURPOSES),
})

export type FileUploadQuery = z.infer<typeof fileUploadQuerySchema>
