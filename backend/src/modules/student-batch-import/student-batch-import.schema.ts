import { z } from 'zod'

import { paginationSchema } from '../../common/schemas/pagination.schema.js'

export const importRowStatusSchema = z.enum(['VALID', 'EXISTING', 'INVALID'])

export const importRowListQuerySchema = paginationSchema.extend({
  status: importRowStatusSchema.optional(),
})

export const importJobListQuerySchema = paginationSchema

export const rosterTemplateQuerySchema = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
})

export type ImportRowListQuery = z.infer<typeof importRowListQuerySchema>
export type ImportJobListQuery = z.infer<typeof importJobListQuerySchema>
export type RosterTemplateQuery = z.infer<typeof rosterTemplateQuerySchema>
