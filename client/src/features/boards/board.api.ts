import { z } from 'zod'

const dateSchema = z.string()

const cardSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  listId: z.string(),
  assigneeId: z.string().nullable(),
  assignee: z.object({ id: z.string(), email: z.string(), displayName: z.string() }).nullable(),
  dueDate: dateSchema.nullable(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']),
  labels: z.array(z.string()),
  position: z.number(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const listSchema = z.object({
  id: z.string(),
  title: z.string(),
  boardId: z.string(),
  position: z.number(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const boardSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  position: z.number(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const boardSchema = boardSummarySchema.extend({
  lists: z.array(listSchema.extend({ cards: z.array(cardSchema) })),
})

export type BoardSummary = z.infer<typeof boardSummarySchema>
export type BoardList = z.infer<typeof listSchema> & { cards: BoardCard[] }
export type BoardCard = z.infer<typeof cardSchema>
export type BoardDetails = z.infer<typeof boardSchema>
export type CardPriority = BoardCard['priority']
export interface CardInput {
  title: string
  description: string
  assigneeId: string | null
  dueDate: string | null
  priority: CardPriority
  labels: string[]
}

const errorSchema = z.object({ error: z.string() })

export class BoardApiError extends Error {
  public readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'BoardApiError'
    this.status = status
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T> | null,
  options: { method?: string; body?: object } = {},
): Promise<T | undefined> {
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const parsedError = errorSchema.safeParse(payload)
    throw new BoardApiError(
      parsedError.success ? parsedError.data.error : 'The request could not be completed.',
      response.status,
    )
  }
  if (!schema) return undefined

  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new BoardApiError('The server returned an unexpected response.', response.status)
  }
  return parsed.data
}

function workspaceBoardsPath(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/boards`
}

function boardPath(workspaceId: string, boardId: string): string {
  return `${workspaceBoardsPath(workspaceId)}/${encodeURIComponent(boardId)}`
}

export async function fetchBoards(workspaceId: string): Promise<BoardSummary[]> {
  const result = await request(
    workspaceBoardsPath(workspaceId),
    z.object({ boards: z.array(boardSummarySchema) }),
  )
  return result!.boards
}

export async function fetchBoard(workspaceId: string, boardId: string): Promise<BoardDetails> {
  const result = await request(boardPath(workspaceId, boardId), z.object({ board: boardSchema }))
  return result!.board
}

export async function createBoard(
  workspaceId: string,
  input: { title: string; description: string },
): Promise<BoardSummary> {
  const result = await request(
    workspaceBoardsPath(workspaceId),
    z.object({ board: boardSummarySchema }),
    { method: 'POST', body: input },
  )
  return result!.board
}

export async function updateBoard(
  workspaceId: string,
  boardId: string,
  input: { title?: string; description?: string },
): Promise<BoardSummary> {
  const result = await request(
    boardPath(workspaceId, boardId),
    z.object({ board: boardSummarySchema }),
    {
      method: 'PATCH',
      body: input,
    },
  )
  return result!.board
}

export async function deleteBoard(workspaceId: string, boardId: string): Promise<void> {
  await request(boardPath(workspaceId, boardId), null, { method: 'DELETE' })
}

export async function createList(
  workspaceId: string,
  boardId: string,
  title: string,
): Promise<BoardList> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/lists`,
    z.object({ list: listSchema }),
    { method: 'POST', body: { title } },
  )
  return { ...result!.list, cards: [] }
}

export async function updateList(
  workspaceId: string,
  boardId: string,
  listId: string,
  title: string,
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}`, null, {
    method: 'PATCH',
    body: { title },
  })
}

export async function deleteList(
  workspaceId: string,
  boardId: string,
  listId: string,
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}`, null, {
    method: 'DELETE',
  })
}

export async function reorderLists(
  workspaceId: string,
  boardId: string,
  listIds: string[],
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/reorder`, null, {
    method: 'PATCH',
    body: { listIds },
  })
}

export async function createCard(
  workspaceId: string,
  boardId: string,
  listId: string,
  input: CardInput,
): Promise<BoardCard> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}/cards`,
    z.object({ card: cardSchema }),
    { method: 'POST', body: input },
  )
  return result!.card
}

export async function updateCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
  input: CardInput,
): Promise<BoardCard> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}`,
    z.object({ card: cardSchema }),
    {
      method: 'PATCH',
      body: input,
    },
  )
  return result!.card
}

export async function deleteCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}`, null, {
    method: 'DELETE',
  })
}

export async function moveCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
  listId: string,
  position: number,
): Promise<void> {
  await request(
    `${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}/move`,
    null,
    { method: 'PATCH', body: { listId, position } },
  )
}

export function getBoardErrorMessage(error: unknown): string {
  return error instanceof BoardApiError
    ? error.message
    : 'Unable to reach SyncBoard. Check your connection and try again.'
}
