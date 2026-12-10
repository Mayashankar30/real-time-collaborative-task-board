import { z } from 'zod'

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i)

export const searchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(100),
    workspaceId: objectIdSchema.optional(),
    boardId: objectIdSchema.optional(),
    assigneeId: objectIdSchema.optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().max(512).optional(),
  })
  .strict()

export type SearchQuery = z.infer<typeof searchQuerySchema>
