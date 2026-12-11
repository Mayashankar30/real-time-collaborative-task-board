import { randomUUID } from 'node:crypto'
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
  deleteCardSchema,
  moveCardSchema,
  reorderListsSchema,
  updateBoardSchema,
  updateCardSchema,
  updateListSchema,
} from '../boards/board.schemas.js'
import { broadcastBoardEvent, broadcastWorkspaceEvent } from '../realtime/socket.server.js'
import { publishCollaborationActivity } from '../services/collaboration.service.js'
import type {
  RealtimeBoardSummary,
  RealtimeCardSummary,
  RealtimeListSummary,
} from '@syncboard/shared'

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

function isoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function realtimeBoard(board: Awaited<ReturnType<typeof createBoard>>): RealtimeBoardSummary {
  return {
    ...board,
    createdAt: isoDate(board.createdAt),
    updatedAt: isoDate(board.updatedAt),
  }
}

function realtimeList(list: Awaited<ReturnType<typeof createList>>): RealtimeListSummary {
  return {
    ...list,
    createdAt: isoDate(list.createdAt),
    updatedAt: isoDate(list.updatedAt),
  }
}

function realtimeCard(card: Awaited<ReturnType<typeof createCard>>): RealtimeCardSummary {
  return {
    ...card,
    dueDate: card.dueDate ? isoDate(card.dueDate) : null,
    createdAt: isoDate(card.createdAt),
    updatedAt: isoDate(card.updatedAt),
  }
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
  await publishCollaborationActivity({
    eventKey: `board:created:${board.id}`,
    workspaceId: access.workspaceId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'board.created',
    targetType: 'board',
    targetId: board.id,
    details: `created board “${board.title}”`,
  })
  broadcastWorkspaceEvent(request, access.workspaceId, {
    event: 'board:created',
    payload: {
      workspaceId: access.workspaceId,
      boardId: board.id,
      entityId: board.id,
      data: realtimeBoard(board),
    },
  })
  response.status(201).json({ board })
})

export const getBoardController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  const viewerId = access.role === 'Viewer' ? getActor(request).id : undefined
  const board = await getBoardDetails(access.workspaceId, getBoardId(request), viewerId)
  response.status(200).json({ board })
})

export const updateBoardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateBoardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  const board = await updateBoard(access.workspaceId, boardId, input)
  await publishCollaborationActivity({
    eventKey: `board:updated:${board.id}:${board.updatedAt.toISOString()}`,
    workspaceId: access.workspaceId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'board.updated',
    targetType: 'board',
    targetId: board.id,
    details: `updated board “${board.title}”`,
  })
  broadcastWorkspaceEvent(request, access.workspaceId, {
    event: 'board:updated',
    payload: {
      workspaceId: access.workspaceId,
      boardId,
      entityId: board.id,
      data: realtimeBoard(board),
    },
  })
  response.status(200).json({ board })
})

export const deleteBoardController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  await deleteBoard(access.workspaceId, boardId)
  await publishCollaborationActivity({
    eventKey: `board:deleted:${boardId}`,
    workspaceId: access.workspaceId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'board.deleted',
    targetType: 'board',
    targetId: boardId,
    details: 'deleted a board',
  })
  broadcastWorkspaceEvent(request, access.workspaceId, {
    event: 'board:deleted',
    payload: { workspaceId: access.workspaceId, boardId, entityId: boardId },
  })
  response.status(204).end()
})

export const createListController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createListSchema, request, response)
  if (!input) return

  const boardId = getBoardId(request)
  const access = getWorkspaceAccess(request)
  const actor = getActor(request)
  const list = await createList(boardId, input.title)
  await publishCollaborationActivity({
    eventKey: `list:created:${list.id}`,
    workspaceId: access.workspaceId,
    boardId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'list.created',
    targetType: 'list',
    targetId: list.id,
    details: `created list “${list.title}”`,
  })
  broadcastBoardEvent(request, access.workspaceId, boardId, {
    event: 'list:created',
    payload: {
      workspaceId: access.workspaceId,
      boardId,
      entityId: list.id,
      data: realtimeList(list),
    },
  })
  response.status(201).json({ list })
})

export const updateListController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateListSchema, request, response)
  if (!input) return

  const boardId = getBoardId(request)
  const access = getWorkspaceAccess(request)
  const actor = getActor(request)
  const list = await updateList(boardId, getObjectIdParam(request, 'listId'), input.title)
  await publishCollaborationActivity({
    eventKey: `list:updated:${list.id}:${list.updatedAt.toISOString()}`,
    workspaceId: access.workspaceId,
    boardId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'list.updated',
    targetType: 'list',
    targetId: list.id,
    details: `renamed a list to “${list.title}”`,
  })
  broadcastBoardEvent(request, access.workspaceId, boardId, {
    event: 'list:updated',
    payload: {
      workspaceId: access.workspaceId,
      boardId,
      entityId: list.id,
      data: realtimeList(list),
    },
  })
  response.status(200).json({ list })
})

export const deleteListController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const listId = getObjectIdParam(request, 'listId')
  const actor = getActor(request)
  const board = await getBoardDetails(access.workspaceId, boardId)
  const listTitle = board.lists.find((item) => item.id === listId)?.title
  await deleteList(boardId, listId)
  await publishCollaborationActivity({
    eventKey: `list:deleted:${listId}`,
    workspaceId: access.workspaceId,
    boardId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'list.deleted',
    targetType: 'list',
    targetId: listId,
    details: `deleted list${listTitle ? ` “${listTitle}”` : ''}`,
  })
  broadcastBoardEvent(request, access.workspaceId, boardId, {
    event: 'list:deleted',
    payload: {
      workspaceId: access.workspaceId,
      boardId,
      entityId: listId,
    },
  })
  response.status(204).end()
})

export const reorderListsController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(reorderListsSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  const lists = await reorderLists(boardId, input.listIds)
  await publishCollaborationActivity({
    eventKey: `list:reordered:${boardId}:${randomUUID()}`,
    workspaceId: access.workspaceId,
    boardId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'list.reordered',
    targetType: 'board',
    targetId: boardId,
    details: 'reordered board lists',
  })
  broadcastBoardEvent(request, access.workspaceId, boardId, {
    event: 'list:reordered',
    payload: {
      workspaceId: access.workspaceId,
      boardId,
      entityId: boardId,
      data: lists.map(realtimeList),
    },
  })
  response.status(200).json({ lists })
})

export const createCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createCardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  const card = await createCard(
    access,
    boardId,
    getObjectIdParam(request, 'listId'),
    actor.id,
    input,
  )
  await publishCollaborationActivity({
    eventKey: `card:created:${card.id}`,
    workspaceId: access.workspaceId,
    boardId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: 'card.created',
    targetType: 'card',
    targetId: card.id,
    details: `created card “${card.title}”`,
  })
  if (card.assigneeId) {
    await publishCollaborationActivity({
      eventKey: `card:assigned:${card.id}:v${card.version}`,
      workspaceId: access.workspaceId,
      boardId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'card.assigned',
      targetType: 'card',
      targetId: card.id,
      details: `assigned “${card.title}”`,
      notifications: [
        {
          recipientId: card.assigneeId,
          type: 'card.assigned' as const,
          message: `${actor.displayName} assigned you to “${card.title}”.`,
          relatedEntityId: card.id,
        },
      ],
    })
  }
  broadcastBoardEvent(
    request,
    access.workspaceId,
    boardId,
    {
      event: 'card:created',
      payload: {
        workspaceId: access.workspaceId,
        boardId,
        entityId: card.id,
        data: realtimeCard(card),
      },
    },
    card.assigneeId ? [card.assigneeId] : [],
  )
  response.status(201).json({ card })
})

export const updateCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateCardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  const { expectedVersion, ...fields } = input
  const beforeBoard = await getBoardDetails(access.workspaceId, boardId)
  const previousCard = beforeBoard.lists
    .flatMap((list) => list.cards)
    .find((item) => item.id === getObjectIdParam(request, 'cardId'))
  const card = await updateCard(
    access,
    boardId,
    getObjectIdParam(request, 'cardId'),
    expectedVersion,
    fields,
  )
  const assignmentChanged =
    fields.assigneeId !== undefined && fields.assigneeId !== (previousCard?.assigneeId ?? null)
  const updatedFields = Object.keys(fields).filter((field) => field !== 'assigneeId')
  if (updatedFields.length) {
    const action = 'card.updated'
    const labels: Record<string, string> = {
      title: 'title',
      description: 'description',
      dueDate: 'due date',
      priority: 'priority',
      labels: 'labels',
    }
    const assignedRecipient =
      !assignmentChanged && card.assigneeId !== actor.id ? card.assigneeId : null
    await publishCollaborationActivity({
      eventKey: `card:updated:${card.id}:v${card.version}`,
      workspaceId: access.workspaceId,
      boardId,
      actorId: actor.id,
      actorName: actor.displayName,
      action,
      targetType: 'card',
      targetId: card.id,
      details: `updated ${updatedFields.map((field) => labels[field] ?? field).join(', ')} on “${card.title}”`,
      notifications: assignedRecipient
        ? [
            {
              recipientId: assignedRecipient,
              type: 'card.updated',
              message: `${actor.displayName} updated “${card.title}”.`,
              relatedEntityId: card.id,
            },
          ]
        : [],
    })
  }
  if (assignmentChanged) {
    const assigned = Boolean(card.assigneeId)
    await publishCollaborationActivity({
      eventKey: `card:${assigned ? 'assigned' : 'unassigned'}:${card.id}:v${card.version}`,
      workspaceId: access.workspaceId,
      boardId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: assigned ? 'card.assigned' : 'card.unassigned',
      targetType: 'card',
      targetId: card.id,
      details: assigned ? `assigned “${card.title}”` : `unassigned “${card.title}”`,
      notifications: [
        ...(previousCard?.assigneeId && previousCard.assigneeId !== card.assigneeId
          ? [
              {
                recipientId: previousCard.assigneeId,
                type: 'card.updated' as const,
                message: `${actor.displayName} unassigned you from “${card.title}”.`,
                relatedEntityId: card.id,
              },
            ]
          : []),
        ...(card.assigneeId
          ? [
              {
                recipientId: card.assigneeId,
                type: 'card.assigned' as const,
                message: `${actor.displayName} assigned you to “${card.title}”.`,
                relatedEntityId: card.id,
              },
            ]
          : []),
      ],
    })
  }
  broadcastBoardEvent(
    request,
    access.workspaceId,
    boardId,
    {
      event: 'card:updated',
      payload: {
        workspaceId: access.workspaceId,
        boardId,
        entityId: card.id,
        data: realtimeCard(card),
      },
    },
    [
      ...new Set(
        [previousCard?.assigneeId, card.assigneeId].filter((id): id is string => Boolean(id)),
      ),
    ],
  )
  response.status(200).json({ card })
})

export const deleteCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(deleteCardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const cardId = getObjectIdParam(request, 'cardId')
  const actor = getActor(request)
  const beforeBoard = await getBoardDetails(access.workspaceId, boardId)
  const previousCard = beforeBoard.lists
    .flatMap((list) => list.cards)
    .find((item) => item.id === cardId)
  const updatedCards = await deleteCard(boardId, cardId, input.expectedVersion)
  if (previousCard) {
    await publishCollaborationActivity({
      eventKey: `card:deleted:${cardId}:v${input.expectedVersion}`,
      workspaceId: access.workspaceId,
      boardId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'card.deleted',
      targetType: 'card',
      targetId: cardId,
      details: `deleted card “${previousCard.title}”`,
      notifications: previousCard.assigneeId
        ? [
            {
              recipientId: previousCard.assigneeId,
              type: 'card.updated',
              message: `${actor.displayName} deleted “${previousCard.title}”.`,
              relatedEntityId: cardId,
            },
          ]
        : [],
    })
  }
  broadcastBoardEvent(
    request,
    access.workspaceId,
    boardId,
    {
      event: 'card:deleted',
      payload: {
        workspaceId: access.workspaceId,
        boardId,
        entityId: cardId,
      },
    },
    previousCard?.assigneeId ? [previousCard.assigneeId] : [],
  )
  for (const card of updatedCards) {
    broadcastBoardEvent(
      request,
      access.workspaceId,
      boardId,
      {
        event: 'card:reordered',
        payload: {
          workspaceId: access.workspaceId,
          boardId,
          entityId: card.id,
          data: realtimeCard(card),
        },
      },
      card.assigneeId ? [card.assigneeId] : [],
    )
  }
  response.status(200).json({ updatedCards })
})

export const moveCardController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(moveCardSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const boardId = getBoardId(request)
  const actor = getActor(request)
  const beforeBoard = await getBoardDetails(access.workspaceId, boardId)
  const cardId = getObjectIdParam(request, 'cardId')
  const previousCard = beforeBoard.lists
    .flatMap((list) => list.cards)
    .find((item) => item.id === cardId)
  const sourceListTitle = beforeBoard.lists.find((list) => list.id === previousCard?.listId)?.title
  const destinationListTitle = beforeBoard.lists.find((list) => list.id === input.listId)?.title
  const result = await moveCard(
    boardId,
    cardId,
    input.listId,
    input.position,
    input.expectedVersion,
  )
  const { card, sourceListId, updatedCards } = result
  if (previousCard && previousCard.version !== card.version) {
    const changedLists = previousCard.listId !== card.listId
    await publishCollaborationActivity({
      eventKey: `card:moved:${card.id}:v${card.version}`,
      workspaceId: access.workspaceId,
      boardId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'card.moved',
      targetType: 'card',
      targetId: card.id,
      details: changedLists
        ? `moved “${card.title}” from “${sourceListTitle ?? 'a list'}” to “${destinationListTitle ?? 'another list'}”`
        : `reordered “${card.title}” in “${sourceListTitle ?? 'a list'}”`,
      notifications: previousCard.assigneeId
        ? [
            {
              recipientId: previousCard.assigneeId,
              type: 'card.updated',
              message: `${actor.displayName} moved “${card.title}”.`,
              relatedEntityId: card.id,
            },
          ]
        : [],
    })
  }
  for (const updatedCard of updatedCards) {
    const isMovedCard = updatedCard.id === card.id
    const event = isMovedCard && sourceListId !== card.listId ? 'card:moved' : 'card:reordered'
    broadcastBoardEvent(
      request,
      access.workspaceId,
      boardId,
      {
        event,
        payload: {
          workspaceId: access.workspaceId,
          boardId,
          entityId: updatedCard.id,
          data: realtimeCard(updatedCard),
          ...(isMovedCard ? { sourceListId } : {}),
        },
      },
      updatedCard.assigneeId ? [updatedCard.assigneeId] : [],
    )
  }
  response.status(200).json({ card, updatedCards })
})
