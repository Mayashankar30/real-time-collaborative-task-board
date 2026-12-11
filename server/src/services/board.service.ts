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
  version?: number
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

interface CreateCardInput extends CardInput {
  clientMutationId?: string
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
    version: card.version ?? 1,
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

function versionOf(card: CardRecord): number {
  return card.version ?? 1
}

function versionCondition(version: number): Record<string, unknown> {
  return version === 1 ? { $or: [{ version: 1 }, { version: { $exists: false } }] } : { version }
}

async function cardSummaries(cards: CardRecord[], session?: ClientSession) {
  const assigneeIds = cards.flatMap((card) => (card.assigneeId ? [card.assigneeId] : []))
  let usersQuery = User.find({ _id: { $in: assigneeIds } }).select('email displayName')
  if (session) usersQuery = usersQuery.session(session)
  const users = assigneeIds.length ? await usersQuery.lean() : []
  const usersById = new Map(users.map((user) => [user._id.toString(), user]))
  return cards.map((card) => cardSummary(card, usersById))
}

const cardConflictMessage = 'This card was updated by another user. Your changes were not saved.'

class CardVersionMismatchError extends Error {}

async function throwCardVersionConflict(boardId: string, cardId: string): Promise<never> {
  const currentCard = await getCardSummary(boardId, cardId)
  throw new ApiError(409, cardConflictMessage, { currentCard })
}

async function withCardTransaction<Result>(
  boardId: string,
  cardId: string,
  operation: (session: ClientSession) => Promise<Result>,
): Promise<Result> {
  try {
    return await withMongoTransaction(operation)
  } catch (error) {
    if (error instanceof CardVersionMismatchError) {
      return throwCardVersionConflict(boardId, cardId)
    }
    throw error
  }
}

async function compactCards(listId: string, session: ClientSession) {
  const cards = await Card.find({ listId }).sort({ position: 1, _id: 1 }).session(session).lean()
  const now = new Date()
  const changedCards = cards.flatMap((card, position) =>
    card.position !== position ? [{ card, position }] : [],
  )
  if (changedCards.length) {
    const result = await Card.bulkWrite(
      changedCards.map(({ card, position }) => {
        const version = versionOf(card)
        return {
          updateOne: {
            filter: { _id: card._id, listId, ...versionCondition(version) },
            update: { $set: { position, version: version + 1, updatedAt: now } },
          },
        }
      }),
      { session },
    )
    if (result.matchedCount !== changedCards.length) {
      throw new CardVersionMismatchError()
    }
  }
  await List.updateOne({ _id: listId }, { $set: { nextCardPosition: cards.length } }, { session })
  const reindexedCards = changedCards.map(({ card, position }) => {
    return {
      ...card,
      position,
      version: versionOf(card) + 1,
      updatedAt: now,
    }
  })
  return cardSummaries(reindexedCards, session)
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

async function findCardForIdempotentCreate(
  boardId: string,
  listId: string,
  creatorId: string,
  clientMutationId: string,
  session?: ClientSession,
): Promise<string | null> {
  let cardQuery = Card.findOne({ createdBy: creatorId, clientMutationId }).select('_id listId')
  if (session) cardQuery = cardQuery.session(session)
  const existing = await cardQuery.lean()
  if (!existing) return null

  let listQuery = List.findOne({ _id: existing.listId, boardId }).select('_id')
  if (session) listQuery = listQuery.session(session)
  const list = await listQuery.lean()
  if (!list || existing.listId.toString() !== listId) {
    throw new ApiError(409, 'This card creation operation has already been used.')
  }
  return existing._id.toString()
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000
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

export async function getBoardDetails(workspaceId: string, boardId: string, assigneeId?: string) {
  const board = await Board.findOne({ _id: boardId, workspaceId }).lean()

  if (!board) {
    throw new ApiError(404, 'Board not found.')
  }

  const lists = await List.find({ boardId }).sort({ position: 1, _id: 1 }).lean()
  const listIds = lists.map((list) => list._id)
  const cards = listIds.length
    ? await Card.find({
        listId: { $in: listIds },
        ...(assigneeId ? { assigneeId } : {}),
      })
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
  input: CreateCardInput,
) {
  let cardId: string
  try {
    cardId = await withMongoTransaction(async (session) => {
      if (input.clientMutationId) {
        const existingId = await findCardForIdempotentCreate(
          boardId,
          listId,
          creatorId,
          input.clientMutationId,
          session,
        )
        if (existingId) return existingId
      }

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
            clientMutationId: input.clientMutationId,
          },
        ],
        { session },
      )
      return createdCard._id.toString()
    })
  } catch (error) {
    if (!input.clientMutationId || !isDuplicateKeyError(error)) throw error
    const existingId = await findCardForIdempotentCreate(
      boardId,
      listId,
      creatorId,
      input.clientMutationId,
    )
    if (!existingId) throw error
    cardId = existingId
  }

  return getCardSummary(boardId, cardId)
}

export async function updateCard(
  context: WorkspaceContext,
  boardId: string,
  cardId: string,
  expectedVersion: number,
  input: Partial<CardInput>,
) {
  const updated = await withCardTransaction(boardId, cardId, async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    if (versionOf(card) !== expectedVersion) {
      return false
    }

    if (input.assigneeId !== undefined) {
      await assertAssigneeIsMember(context, input.assigneeId, session)
    }

    const fields: Record<string, unknown> = {
      version: expectedVersion + 1,
    }
    if (input.title !== undefined) fields.title = input.title
    if (input.description !== undefined) fields.description = input.description
    if (input.assigneeId !== undefined) {
      fields.assigneeId = input.assigneeId ? new mongoose.Types.ObjectId(input.assigneeId) : null
    }
    if (input.dueDate !== undefined) {
      fields.dueDate = input.dueDate ? new Date(input.dueDate) : null
    }
    if (input.priority !== undefined) fields.priority = input.priority
    if (input.labels !== undefined) fields.labels = input.labels

    const result = await Card.updateOne(
      {
        _id: card._id,
        listId: card.listId,
        ...versionCondition(expectedVersion),
      },
      { $set: fields },
      { session, runValidators: true },
    )
    return result.modifiedCount === 1
  })

  if (!updated) {
    return throwCardVersionConflict(boardId, cardId)
  }

  return getCardSummary(boardId, cardId)
}

export async function deleteCard(boardId: string, cardId: string, expectedVersion: number) {
  const result = await withCardTransaction(boardId, cardId, async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    if (versionOf(card) !== expectedVersion) {
      return { conflict: true, updatedCards: [] }
    }

    const deleted = await Card.deleteOne(
      {
        _id: card._id,
        listId: card.listId,
        ...versionCondition(expectedVersion),
      },
      { session },
    )
    if (deleted.deletedCount !== 1) {
      return { conflict: true, updatedCards: [] }
    }
    const updatedCards = await compactCards(card.listId.toString(), session)
    return { conflict: false, updatedCards }
  })

  if (result.conflict) {
    return throwCardVersionConflict(boardId, cardId)
  }
  return result.updatedCards
}

export async function moveCard(
  boardId: string,
  cardId: string,
  destinationListId: string,
  position: number,
  expectedVersion: number,
) {
  const result = await withCardTransaction(boardId, cardId, async (session) => {
    const card = await getCardInBoard(boardId, cardId, session)
    if (versionOf(card) !== expectedVersion) {
      return { conflict: true as const }
    }

    const originalListId = card.listId.toString()
    const destinationList = await List.findOne({ _id: destinationListId, boardId }).session(session)
    if (!destinationList) {
      throw new ApiError(404, 'Destination list not found.')
    }

    const sourceCards = await Card.find({ listId: originalListId })
      .sort({ position: 1, _id: 1 })
      .session(session)
      .lean()
    const movingCard = sourceCards.find((item) => item._id.toString() === cardId)
    if (!movingCard) {
      throw new ApiError(404, 'Card not found.')
    }

    const now = new Date()
    if (originalListId === destinationListId) {
      const reordered = sourceCards.filter((item) => item._id.toString() !== cardId)
      if (position > reordered.length) {
        throw new ApiError(400, 'Card position is outside the list.')
      }
      reordered.splice(position, 0, movingCard)
      const changedCards = reordered.flatMap((item, nextPosition) =>
        item._id.toString() === cardId || item.position !== nextPosition
          ? [{ item, nextPosition }]
          : [],
      )
      if (changedCards.length) {
        const result = await Card.bulkWrite(
          changedCards.map(({ item, nextPosition }) => {
            const version = versionOf(item)
            return {
              updateOne: {
                filter: {
                  _id: item._id,
                  listId: originalListId,
                  ...versionCondition(item._id.toString() === cardId ? expectedVersion : version),
                },
                update: { $set: { position: nextPosition, version: version + 1, updatedAt: now } },
              },
            }
          }),
          { session },
        )
        if (result.matchedCount !== changedCards.length) {
          throw new CardVersionMismatchError()
        }
      }
      await List.updateOne(
        { _id: originalListId },
        { $set: { nextCardPosition: reordered.length } },
        { session },
      )
      const updatedRecords = changedCards.map(({ item, nextPosition }) => {
        return {
          ...item,
          position: nextPosition,
          version: versionOf(item) + 1,
          updatedAt: now,
        }
      })
      return {
        conflict: false as const,
        sourceListId: originalListId,
        updatedCards: await cardSummaries(updatedRecords, session),
      }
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
    const changedSourceCards = remainingSourceCards.flatMap((item, nextPosition) =>
      item.position !== nextPosition ? [{ item, nextPosition }] : [],
    )
    const changedDestinationCards = reorderedDestination.flatMap((item, nextPosition) =>
      item._id.toString() === cardId || item.position !== nextPosition
        ? [{ item, nextPosition }]
        : [],
    )
    const writes = [
      ...changedSourceCards.map(({ item, nextPosition }) => {
        const version = versionOf(item)
        return {
          updateOne: {
            filter: { _id: item._id, listId: originalListId, ...versionCondition(version) },
            update: { $set: { position: nextPosition, version: version + 1, updatedAt: now } },
          },
        }
      }),
      ...changedDestinationCards.map(({ item, nextPosition }) => {
        const version = versionOf(item)
        return {
          updateOne: {
            filter: {
              _id: item._id,
              listId: item._id.toString() === cardId ? originalListId : destinationListId,
              ...versionCondition(item._id.toString() === cardId ? expectedVersion : version),
            },
            update: {
              $set: {
                listId: destinationListId,
                position: nextPosition,
                version: version + 1,
                updatedAt: now,
              },
            },
          },
        }
      }),
    ]
    const writeResult = await Card.bulkWrite(writes, { session })
    if (writeResult.matchedCount !== writes.length) {
      throw new CardVersionMismatchError()
    }
    await List.updateOne(
      { _id: originalListId },
      { $set: { nextCardPosition: remainingSourceCards.length } },
      { session },
    )
    await List.updateOne(
      { _id: destinationListId },
      { $set: { nextCardPosition: reorderedDestination.length } },
      { session },
    )
    const updatedRecords = [
      ...changedSourceCards.map(({ item, nextPosition }) => {
        return {
          ...item,
          position: nextPosition,
          version: versionOf(item) + 1,
          updatedAt: now,
        }
      }),
      ...changedDestinationCards.map(({ item, nextPosition }) => ({
        ...item,
        listId: destinationList._id,
        position: nextPosition,
        version: versionOf(item) + 1,
        updatedAt: now,
      })),
    ]
    return {
      conflict: false as const,
      sourceListId: originalListId,
      updatedCards: await cardSummaries(updatedRecords, session),
    }
  })

  if (result.conflict) {
    return throwCardVersionConflict(boardId, cardId)
  }

  const card = result.updatedCards.find((updatedCard) => updatedCard.id === cardId)
  if (!card) {
    throw new ApiError(500, 'The moved card was not included in the update result.')
  }
  return {
    card,
    sourceListId: result.sourceListId,
    updatedCards: result.updatedCards,
  }
}
