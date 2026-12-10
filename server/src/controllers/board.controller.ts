import type { Request, RequestHandler, Response } from 'express'
import { z } from 'zod'
import { ApiError } from '../errors/api-error.js'
import {
  createBoard,
  createCard,
  createList,
  deleteBoard,
  deleteCard,
  deleteList,
  getBoardDetails,
  listBoards,
  moveCard,
  reorderLists,
  updateBoard,
  updateCard,
  updateList,
} from '../services/board.service.js'
import {
  createBoardSchema,
  createCardSchema,
  createListSchema,
  moveCardSchema,
  reorderListsSchema,
  updateBoardSchema,
  updateCardSchema,
  updateListSchema,
} from '../boards/board.schemas.js'

function controller(
  action: (request: Request, response: Response) => Promise<void>,
): RequestHandler {
  return (request, response, next) => {
    void action(request, response).catch(next)
  }
}

function parseBody<T>(schema: z.ZodType<T>, request: Request, response: Response): T | undefined {
  const parsed = schema.safeParse(request.body)

  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      parsed.error.issues.map((issue) => [issue.path.join('.') || 'request', issue.message]),
    )
    response.status(400).json({ error: 'Validation failed.', fieldErrors })
    return undefined
  }

  return parsed.data
}

function getActor(request: Request) {
  if (!request.authUser) {
    throw new ApiError(401, 'Authentication required.')
  }
  return request.authUser
}

function getWorkspaceAccess(request: Request) {
  if (!request.workspaceAccess) {
    throw new ApiError(500, 'Workspace access was not initialized.')
  }
  return request.workspaceAccess
}

function getBoardId(request: Request): string {
  if (!request.boardAccess) {
    throw new ApiError(500, 'Board access was not initialized.')
  }
  return request.boardAccess.boardId
}

function getObjectIdParam(request: Request, key: string): string {
  const value = request.params[key]
  if (typeof value !== 'string' || !/^[\da-f]{24}$/i.test(value)) {
    throw new ApiError(400, `Invalid ${key}.`)
  }
  return value
}

export const listBoardsController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  response.status(200).json({ boards: await listBoards(access.workspaceId) })
})

export const createBoardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createBoardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const actor = getActor(request)
  const board = await createBoard(access, actor.id, input)
  response.status(201).json({ board })
})

export const getBoardController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  const board = await getBoardDetails(access.workspaceId, getBoardId(request))
  response.status(200).json({ board })
})

export const updateBoardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateBoardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const board = await updateBoard(access.workspaceId, getBoardId(request), input)
  response.status(200).json({ board })
})

export const deleteBoardController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  await deleteBoard(access.workspaceId, getBoardId(request))
  response.status(204).end()
})

export const createListController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createListSchema, request, response)
  if (!input) return

  const list = await createList(getBoardId(request), input.title)
  response.status(201).json({ list })
})

export const updateListController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateListSchema, request, response)
  if (!input) return

  const list = await updateList(
    getBoardId(request),
    getObjectIdParam(request, 'listId'),
    input.title,
  )
  response.status(200).json({ list })
})

export const deleteListController: RequestHandler = controller(async (request, response) => {
  await deleteList(getBoardId(request), getObjectIdParam(request, 'listId'))
  response.status(204).end()
})

export const reorderListsController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(reorderListsSchema, request, response)
  if (!input) return

  const lists = await reorderLists(getBoardId(request), input.listIds)
  response.status(200).json({ lists })
})

export const createCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createCardSchema, request, response)
  if (!input) return

  const card = await createCard(
    getWorkspaceAccess(request),
    getBoardId(request),
    getObjectIdParam(request, 'listId'),
    getActor(request).id,
    input,
  )
  response.status(201).json({ card })
})

export const updateCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateCardSchema, request, response)
  if (!input) return

  const card = await updateCard(
    getWorkspaceAccess(request),
    getBoardId(request),
    getObjectIdParam(request, 'cardId'),
    input,
  )
  response.status(200).json({ card })
})

export const deleteCardController: RequestHandler = controller(async (request, response) => {
  await deleteCard(getBoardId(request), getObjectIdParam(request, 'cardId'))
  response.status(204).end()
})

export const moveCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(moveCardSchema, request, response)
  if (!input) return

  const card = await moveCard(
    getBoardId(request),
    getObjectIdParam(request, 'cardId'),
    input.listId,
    input.position,
  )
  response.status(200).json({ card })
})
