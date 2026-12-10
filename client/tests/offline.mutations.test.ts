import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyOfflineOperations,
  createOfflineCard,
  createOfflineDeleteOperation,
} from '../src/features/offline/offline.mutations.ts'
import type {
  BoardCard,
  BoardDetails,
  BoardList,
  CardInput,
} from '../src/features/boards/board.api.ts'
import type { Workspace } from '../src/features/workspaces/workspace.api.ts'
import type { OfflineCardOperation } from '../src/features/offline/offline.types.ts'

const timestamp = '2026-01-01T00:00:00.000Z'
const input: CardInput = {
  title: 'New task',
  description: '',
  assigneeId: null,
  dueDate: null,
  priority: 'Medium',
  labels: [],
}

function createCard(id: string, listId: string, position: number): BoardCard {
  return {
    id,
    title: id,
    description: '',
    listId,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    priority: 'Medium',
    labels: [],
    position,
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function createBoard(): BoardDetails {
  const firstList: BoardList = {
    id: 'list-1',
    title: 'To do',
    boardId: 'board-1',
    position: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    cards: [createCard('card-1', 'list-1', 0), createCard('card-2', 'list-1', 1)],
  }
  const secondList: BoardList = {
    id: 'list-2',
    title: 'Doing',
    boardId: 'board-1',
    position: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    cards: [],
  }
  return {
    id: 'board-1',
    title: 'Board',
    description: '',
    position: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    lists: [firstList, secondList],
  }
}

const workspace: Workspace = {
  id: 'workspace-1',
  name: 'Workspace',
  description: '',
  ownerId: 'owner-1',
  role: 'Owner',
  createdAt: timestamp,
  updatedAt: timestamp,
}

test('offline card creation uses a temporary ID and retains its queued input', () => {
  const result = createOfflineCard(
    'user-1',
    workspace.id,
    createBoard(),
    'list-1',
    input,
    [],
    workspace,
  )

  assert.match(result.card.id, /^temp:/)
  assert.equal(result.card.syncStatus, 'pending')
  assert.equal(result.operation.kind, 'create')
  assert.equal(result.operation.input.title, input.title)
  assert.equal(result.operation.tempCardId, result.card.id)
})

test('offline operations replay by sequence and only affect their board', () => {
  const operations: OfflineCardOperation[] = [
    {
      operationId: 'update',
      userId: 'user-1',
      workspaceId: workspace.id,
      boardId: 'board-1',
      sequence: 2,
      createdAt: timestamp,
      status: 'pending',
      attempts: 0,
      retryable: true,
      kind: 'update',
      cardId: 'card-1',
      expectedVersion: 1,
      changes: { title: 'Updated offline' },
      assignee: null,
    },
    {
      operationId: 'move',
      userId: 'user-1',
      workspaceId: workspace.id,
      boardId: 'board-1',
      sequence: 1,
      createdAt: timestamp,
      status: 'pending',
      attempts: 0,
      retryable: true,
      kind: 'move',
      cardId: 'card-1',
      expectedVersion: 1,
      listId: 'list-2',
      position: 0,
    },
    {
      operationId: 'other-board',
      userId: 'user-1',
      workspaceId: workspace.id,
      boardId: 'board-2',
      sequence: 3,
      createdAt: timestamp,
      status: 'pending',
      attempts: 0,
      retryable: true,
      kind: 'delete',
      cardId: 'card-1',
      expectedVersion: 1,
    },
  ]

  const updated = applyOfflineOperations(createBoard(), operations)
  const card = updated.lists.find((list) => list.id === 'list-2')?.cards[0]

  assert.equal(card?.title, 'Updated offline')
  assert.equal(card?.syncStatus, 'pending')
  assert.equal(updated.lists.find((list) => list.id === 'list-1')?.cards[0].id, 'card-2')
})

test('offline delete removes a card and compacts local positions', () => {
  const board = createBoard()
  const result = createOfflineDeleteOperation(
    'user-1',
    workspace.id,
    board,
    board.lists[0].cards[0],
  )
  const list = result.board.lists[0]

  assert.equal(list.cards.length, 1)
  assert.equal(list.cards[0].id, 'card-2')
  assert.equal(list.cards[0].position, 0)
  assert.equal(list.cards[0].syncStatus, 'pending')
  assert.equal(result.operation.kind, 'delete')
})
