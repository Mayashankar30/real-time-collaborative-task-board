import mongoose, { type ClientSession, type Types } from 'mongoose'
import { withMongoTransaction } from '../database/mongo.connection.js'
import { ApiError } from '../errors/api-error.js'
import { Board } from '../models/board.model.js'
import { Card } from '../models/card.model.js'
import { List } from '../models/list.model.js'
import { User } from '../models/user.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'

type Priority = 'Low' | 'Medium' | 'High' | 'Urgent'

interface WorkspaceContext {
  workspaceId: string
  ownerId: string
}

interface BoardRecord {
  _id: Types.ObjectId
  name: string
  description?: string
  position: number
  createdAt: Date
  updatedAt: Date
}

interface ListRecord {
  _id: Types.ObjectId
  name: string
  boardId: Types.ObjectId
  position: number
  createdAt: Date
  updatedAt: Date
}

interface CardRecord {
  _id: Types.ObjectId
  title: string
  description: string
  listId: Types.ObjectId
  assigneeId: Types.ObjectId | null
  createdBy: Types.ObjectId
  dueDate: Date | null
  priority: Priority
  labels: string[]
  position: number
  createdAt: Date
  updatedAt: Date
}

interface UserSummary {
  _id: Types.ObjectId
  email: string
  displayName: string
}

interface CardInput {
  title: string
  description: string
  assigneeId: string | null
  dueDate: string | null
  priority: Priority
  labels: string[]
}

function boardSummary(board: BoardRecord) {
  return {
    id: board._id.toString(),
    title: board.name,
    description: board.description ?? '',
    position: board.position,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
  }
}

function listSummary(list: ListRecord, position = list.position) {
  return {
    id: list._id.toString(),
    title: list.name,
    boardId: list.boardId.toString(),
    position,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  }
}

function cardSummary(card: CardRecord, usersById: Map<string, UserSummary>) {
  const assignee = card.assigneeId ? usersById.get(card.assigneeId.toString()) : undefined

  return {
    id: card._id.toString(),
    title: card.title,
    description: card.description,
    listId: card.listId.toString(),
    assigneeId: card.assigneeId?.toString() ?? null,
    assignee: assignee
      ? {
          id: assignee._id.toString(),
          email: assignee.email,
          displayName: assignee.displayName,
        }
      : null,
    dueDate: card.dueDate,
    priority: card.priority,
    labels: card.labels,
    position: card.position,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
  }
}

async function assertAssigneeIsMember(
  context: WorkspaceContext,
  assigneeId: string | null,
  session: ClientSession,
): Promise<void> {
  if (!assigneeId || assigneeId === context.ownerId) {
    return
  }

  const membership = await WorkspaceMember.findOne({
    workspaceId: context.workspaceId,
    userId: assigneeId,
    status: 'active',
  })
    .select('_id')
    .session(session)
    .lean()

  if (!membership) {
    throw new ApiError(400, 'Assignee must be an active member of this workspace.')
  }
}

function verifyExactOrder(
  requestedIds: string[],
  records: Array<{ _id: Types.ObjectId }>,
  subject: string,
): void {
  const requestedSet = new Set(requestedIds)
  const existingSet = new Set(records.map((record) => record._id.toString()))

  if (
    requestedSet.size !== requestedIds.length ||
    requestedIds.length !== records.length ||
    [...requestedSet].some((id) => !existingSet.has(id))
  ) {
    throw new ApiError(400, `The ${subject} order must contain every item exactly once.`)
  }
}

async function compactLists(boardId: string, session: ClientSession) {
  const lists = await List.find({ boardId }).sort({ position: 1, _id: 1 }).session(session).lean()
  if (lists.length) {
    await List.bulkWrite(
      lists.map((list, position) => ({
        updateOne: {
          filter: { _id: list._id, boardId },
          update: { $set: { position, updatedAt: new Date() } },
        },
      })),
      { session },
    )
  }
  await Board.updateOne({ _id: boardId }, { $set: { nextListPosition: lists.length } }, { session })
  return lists.map((list, position) => listSummary(list, position))
}

async function compactCards(listId: string, session: ClientSession): Promise<void> {
  const cards = await Card.find({ listId }).sort({ position: 1, _id: 1 }).session(session).lean()
  if (cards.length) {
    await Card.bulkWrite(
      cards.map((card, position) => ({
        updateOne: {
          filter: { _id: card._id, listId },
          update: { $set: { position, updatedAt: new Date() } },
        },
      })),
      { session },
    )
  }
  await List.updateOne({ _id: listId }, { $set: { nextCardPosition: cards.length } }, { session })
}

async function getCardInBoard(
  boardId: string,
  cardId: string,
  session?: ClientSession,
): Promise<CardRecord> {
  let cardQuery = Card.findById(cardId)
  if (session) cardQuery = cardQuery.session(session)
  const card = await cardQuery.lean()

  if (!card) {
    throw new ApiError(404, 'Card not found.')
  }

  let listQuery = List.findOne({ _id: card.listId, boardId }).select('_id')
  if (session) listQuery = listQuery.session(session)
  const list = await listQuery.lean()

  if (!list) {
    throw new ApiError(404, 'Card not found.')
  }

  return card
}

async function getCardSummary(boardId: string, cardId: string) {
  const card = await getCardInBoard(boardId, cardId)
  const users = card.assigneeId
    ? await User.find({ _id: card.assigneeId }).select('email displayName').lean()
    : []
  const usersById = new Map(users.map((user) => [user._id.toString(), user]))
  return cardSummary(card, usersById)
}

export async function listBoards(workspaceId: string) {
  const boards = await Board.find({ workspaceId }).sort({ position: 1, createdAt: 1 }).lean()
  return boards.map(boardSummary)
}

export async function createBoard(
  context: WorkspaceContext,
  creatorId: string,
  input: { title: string; description: string },
) {
  const board = await withMongoTransaction(async (session) => {
    const workspace = await Workspace.findById(context.workspaceId).session(session)

    if (!workspace) {
      throw new ApiError(404, 'Workspace not found.')
    }

    const lastBoard = await Board.findOne({ workspaceId: context.workspaceId })
      .sort({ position: -1, _id: -1 })
      .select('position')
      .session(session)
      .lean()
    const position = Math.max(workspace.nextBoardPosition ?? 0, (lastBoard?.position ?? -1) + 1)
    workspace.nextBoardPosition = position + 1
    await workspace.save({ session })

    const [createdBoard] = await Board.create(
      [
        {
          name: input.title,
          description: input.description,
          workspaceId: context.workspaceId,
          createdBy: creatorId,
          position,
        },
      ],
      { session },
    )
    return createdBoard
  })

  return boardSummary(board)
}

export async function getBoardDetails(workspaceId: string, boardId: string) {
  const board = await Board.findOne({ _id: boardId, workspaceId }).lean()

  if (!board) {
    throw new ApiError(404, 'Board not found.')
  }

  const lists = await List.find({ boardId }).sort({ position: 1, _id: 1 }).lean()
  const listIds = lists.map((list) => list._id)
  const cards = listIds.length
    ? await Card.find({ listId: { $in: listIds } })
        .sort({ listId: 1, position: 1, _id: 1 })
        .lean()
    : []
  const assigneeIds = cards.flatMap((card) => (card.assigneeId ? [card.assigneeId] : []))
  const users = assigneeIds.length
    ? await User.find({ _id: { $in: assigneeIds } })
        .select('email displayName')
        .lean()
    : []
  const usersById = new Map(users.map((user) => [user._id.toString(), user]))
  const cardsByList = new Map<string, CardRecord[]>()

  for (const card of cards) {
    const listKey = card.listId.toString()
    const listCards = cardsByList.get(listKey) ?? []
    listCards.push(card)
    cardsByList.set(listKey, listCards)
  }

  return {
    ...boardSummary(board),
    lists: lists.map((list) => ({
      ...listSummary(list),
      cards: (cardsByList.get(list._id.toString()) ?? []).map((card) =>
        cardSummary(card, usersById),
      ),
    })),
  }
}

export async function updateBoard(
  workspaceId: string,
  boardId: string,
  input: { title?: string; description?: string },
) {
  const update: { name?: string; description?: string } = {}
  if (input.title !== undefined) update.name = input.title
  if (input.description !== undefined) update.description = input.description

  const board = await Board.findOneAndUpdate(
    { _id: boardId, workspaceId },
    { $set: update },
    { returnDocument: 'after', runValidators: true },
  ).lean()

  if (!board) {
    throw new ApiError(404, 'Board not found.')
  }

  return boardSummary(board)
}

export async function deleteBoard(workspaceId: string, boardId: string): Promise<void> {
  await withMongoTransaction(async (session) => {
    const board = await Board.findOneAndDelete({ _id: boardId, workspaceId }).session(session)
    if (!board) {
      throw new ApiError(404, 'Board not found.')
    }

    const lists = await List.find({ boardId }).select('_id').session(session).lean()
    const listIds = lists.map((list) => list._id)
    if (listIds.length) {
      await Card.deleteMany({ listId: { $in: listIds } }, { session })
    }
    await List.deleteMany({ boardId }, { session })

    const remaining = await Board.find({ workspaceId })
      .sort({ position: 1, _id: 1 })
      .session(session)
      .lean()
    if (remaining.length) {
      await Board.bulkWrite(
        remaining.map((item, position) => ({
          updateOne: {
            filter: { _id: item._id },
            update: { $set: { position, updatedAt: new Date() } },
          },
        })),
        { session },
      )
    }
    await Workspace.updateOne(
      { _id: workspaceId },
      { $set: { nextBoardPosition: remaining.length } },
      { session },
    )
  })
}

export async function createList(boardId: string, title: string) {
  const list = await withMongoTransaction(async (session) => {
    const board = await Board.findById(boardId).session(session)
    if (!board) {
      throw new ApiError(404, 'Board not found.')
    }

    const lastList = await List.findOne({ boardId })
      .sort({ position: -1, _id: -1 })
      .select('position')
      .session(session)
      .lean()
    const position = Math.max(board.nextListPosition ?? 0, (lastList?.position ?? -1) + 1)
    board.nextListPosition = position + 1
    await board.save({ session })

    const [createdList] = await List.create([{ name: title, boardId, position }], { session })
    return createdList
  })

  return listSummary(list)
}

export async function updateList(boardId: string, listId: string, title: string) {
  const list = await List.findOneAndUpdate(
    { _id: listId, boardId },
    { $set: { name: title } },
    { returnDocument: 'after', runValidators: true },
  ).lean()

  if (!list) {
    throw new ApiError(404, 'List not found.')
  }

  return listSummary(list)
}

export async function deleteList(boardId: string, listId: string): Promise<void> {
  await withMongoTransaction(async (session) => {
    const list = await List.findOneAndDelete({ _id: listId, boardId }).session(session)
    if (!list) {
      throw new ApiError(404, 'List not found.')
    }

    await Card.deleteMany({ listId }, { session })
    await compactLists(boardId, session)
  })
}

export async function reorderLists(boardId: string, listIds: string[]) {
  const lists = await List.find({ boardId }).sort({ position: 1, _id: 1 }).lean()
  verifyExactOrder(listIds, lists, 'list')

  await withMongoTransaction(async (session) => {
    const currentLists = await List.find({ boardId }).session(session).lean()
    verifyExactOrder(listIds, currentLists, 'list')

    await List.bulkWrite(
      listIds.map((id, position) => ({
        updateOne: {
          filter: { _id: id, boardId },
          update: { $set: { position, updatedAt: new Date() } },
        },
      })),
      { session },
    )
    await Board.updateOne(
      { _id: boardId },
      { $set: { nextListPosition: listIds.length } },
      { session },
    )
  })

  const reordered = await List.find({ boardId }).sort({ position: 1, _id: 1 }).lean()
  return reordered.map(listSummary)
}

export async function createCard(
  context: WorkspaceContext,
  boardId: string,
  listId: string,
  creatorId: string,
  input: CardInput,
) {
  const card = await withMongoTransaction(async (session) => {
    const list = await List.findOne({ _id: listId, boardId }).session(session)
    if (!list) {
      throw new ApiError(404, 'List not found.')
    }

    await assertAssigneeIsMember(context, input.assigneeId, session)
    const lastCard = await Card.findOne({ listId })
      .sort({ position: -1, _id: -1 })
      .select('position')
      .session(session)
      .lean()
    const position = Math.max(list.nextCardPosition ?? 0, (lastCard?.position ?? -1) + 1)
    list.nextCardPosition = position + 1
    await list.save({ session })

    const [createdCard] = await Card.create(
      [
        {
          title: input.title,
          description: input.description,
          listId,
          assigneeId: input.assigneeId,
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
          priority: input.priority,
          labels: input.labels,
          createdBy: creatorId,
          position,
        },
      ],
      { session },
    )
    return createdCard
  })

  return getCardSummary(boardId, card._id.toString())
}

export async function updateCard(
  context: WorkspaceContext,
  boardId: string,
  cardId: string,
  input: Partial<CardInput>,
) {
  await withMongoTransaction(async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    if (input.assigneeId !== undefined) {
      await assertAssigneeIsMember(context, input.assigneeId, session)
    }

    const document = await Card.findById(card._id).session(session)
    if (!document) {
      throw new ApiError(404, 'Card not found.')
    }
    if (input.title !== undefined) document.title = input.title
    if (input.description !== undefined) document.description = input.description
    if (input.assigneeId !== undefined) {
      document.assigneeId = input.assigneeId ? new mongoose.Types.ObjectId(input.assigneeId) : null
    }
    if (input.dueDate !== undefined) {
      document.dueDate = input.dueDate ? new Date(input.dueDate) : null
    }
    if (input.priority !== undefined) document.priority = input.priority
    if (input.labels !== undefined) document.labels = input.labels
    await document.save({ session })
  })

  return getCardSummary(boardId, cardId)
}

export async function deleteCard(boardId: string, cardId: string): Promise<void> {
  await withMongoTransaction(async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    await Card.deleteOne({ _id: card._id }, { session })
    await compactCards(card.listId.toString(), session)
  })
}

export async function moveCard(
  boardId: string,
  cardId: string,
  destinationListId: string,
  position: number,
) {
  await withMongoTransaction(async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    const sourceListId = card.listId.toString()
    const destinationList = await List.findOne({ _id: destinationListId, boardId }).session(session)
    if (!destinationList) {
      throw new ApiError(404, 'Destination list not found.')
    }

    const sourceCards = await Card.find({ listId: sourceListId })
      .sort({ position: 1, _id: 1 })
      .session(session)
      .lean()
    const movingCard = sourceCards.find((item) => item._id.toString() === cardId)
    if (!movingCard) {
      throw new ApiError(404, 'Card not found.')
    }

    const now = new Date()
    if (sourceListId === destinationListId) {
      const reordered = sourceCards.filter((item) => item._id.toString() !== cardId)
      if (position > reordered.length) {
        throw new ApiError(400, 'Card position is outside the list.')
      }
      reordered.splice(position, 0, movingCard)
      if (reordered.length) {
        await Card.bulkWrite(
          reordered.map((item, nextPosition) => ({
            updateOne: {
              filter: { _id: item._id, listId: sourceListId },
              update: { $set: { position: nextPosition, updatedAt: now } },
            },
          })),
          { session },
        )
      }
      await List.updateOne(
        { _id: sourceListId },
        { $set: { nextCardPosition: reordered.length } },
        { session },
      )
      return
    }

    const destinationCards = await Card.find({ listId: destinationListId })
      .sort({ position: 1, _id: 1 })
      .session(session)
      .lean()
    if (position > destinationCards.length) {
      throw new ApiError(400, 'Card position is outside the destination list.')
    }

    const remainingSourceCards = sourceCards.filter((item) => item._id.toString() !== cardId)
    const reorderedDestination = [...destinationCards]
    reorderedDestination.splice(position, 0, movingCard)
    const writes = [
      ...remainingSourceCards.map((item, nextPosition) => ({
        updateOne: {
          filter: { _id: item._id, listId: sourceListId },
          update: { $set: { position: nextPosition, updatedAt: now } },
        },
      })),
      ...reorderedDestination.map((item, nextPosition) => ({
        updateOne: {
          filter: { _id: item._id },
          update: {
            $set: {
              listId: destinationListId,
              position: nextPosition,
              updatedAt: now,
            },
          },
        },
      })),
    ]
    await Card.bulkWrite(writes, { session })
    await List.updateOne(
      { _id: sourceListId },
      { $set: { nextCardPosition: remainingSourceCards.length } },
      { session },
    )
    await List.updateOne(
      { _id: destinationListId },
      { $set: { nextCardPosition: reorderedDestination.length } },
      { session },
    )
  })

  return getCardSummary(boardId, cardId)
}
