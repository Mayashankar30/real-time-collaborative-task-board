import { z } from 'zod'

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i)
const expectedVersionSchema = z.number().int().positive()
const prioritySchema = z.enum(['Low', 'Medium', 'High', 'Urgent'])
const labelsSchema = z
  .array(z.string().trim().min(1).max(32))
  .max(20)
  .refine((labels) => new Set(labels.map((label) => label.toLowerCase())).size === labels.length, {
    message: 'Labels must be unique.',
  })

export const createBoardSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).default(''),
  })
  .strict()

export const updateBoardSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((input) => input.title !== undefined || input.description !== undefined, {
    message: 'At least one board field must be provided.',
  })

export const createListSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
  })
  .strict()

export const updateListSchema = createListSchema

export const reorderListsSchema = z
  .object({
    listIds: z.array(objectIdSchema).max(500),
  })
  .strict()

const cardFieldsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000),
  assigneeId: objectIdSchema.nullable(),
  dueDate: z.string().datetime().nullable(),
  priority: prioritySchema,
  labels: labelsSchema,
})

export const createCardSchema = cardFieldsSchema
  .extend({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).default(''),
    assigneeId: objectIdSchema.nullable().default(null),
    dueDate: z.string().datetime().nullable().default(null),
    priority: prioritySchema.default('Medium'),
    labels: labelsSchema.default([]),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict()

export const updateCardSchema = cardFieldsSchema
  .partial()
  .extend({ expectedVersion: expectedVersionSchema })
  .strict()
  .refine(
    (input) =>
      input.title !== undefined ||
      input.description !== undefined ||
      input.assigneeId !== undefined ||
      input.dueDate !== undefined ||
      input.priority !== undefined ||
      input.labels !== undefined,
    {
      message: 'At least one card field must be provided.',
    },
  )

export const moveCardSchema = z
  .object({
    listId: objectIdSchema,
    position: z.number().int().min(0),
    expectedVersion: expectedVersionSchema,
  })
  .strict()

export const deleteCardSchema = z.object({ expectedVersion: expectedVersionSchema }).strict()

export const reorderCardsSchema = z
  .object({
    cardIds: z.array(objectIdSchema).max(1000),
  })
  .strict()
