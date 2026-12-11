import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardVisibleToRole } from '../src/features/boards/board-visibility.ts'
import type { BoardDetails } from '../src/features/boards/board.api.ts'

const board: BoardDetails = {
  id: 'board-1',
  title: 'Roadmap',
  description: '',
  position: 0,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  lists: [
    {
      id: 'list-1',
      title: 'In progress',
      boardId: 'board-1',
      position: 0,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      cards: [
        {
          id: 'assigned',
          title: 'My task',
          description: '',
          listId: 'list-1',
          assigneeId: 'viewer-1',
          assignee: { id: 'viewer-1', email: 'viewer@example.test', displayName: 'Viewer' },
          dueDate: null,
          priority: 'Medium',
          labels: [],
          position: 0,
          version: 1,
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
        {
          id: 'unassigned',
          title: 'Another task',
          description: '',
          listId: 'list-1',
          assigneeId: null,
          assignee: null,
          dueDate: null,
          priority: 'Medium',
          labels: [],
          position: 1,
          version: 1,
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
        {
          id: 'pending',
          title: 'Unconfirmed local change',
          description: '',
          listId: 'list-1',
          assigneeId: 'viewer-1',
          assignee: { id: 'viewer-1', email: 'viewer@example.test', displayName: 'Viewer' },
          dueDate: null,
          priority: 'High',
          labels: [],
          position: 2,
          version: 1,
          syncStatus: 'pending',
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      ],
    },
  ],
}

test('Viewer board projection keeps only cards assigned to that user', () => {
  const visible = boardVisibleToRole(board, 'Viewer', 'viewer-1')

  assert.deepEqual(
    visible.lists[0]?.cards.map((card) => card.id),
    ['assigned'],
  )
  assert.equal(visible.lists[0]?.title, 'In progress')
})

test('unassigned cards stay hidden when the Viewer identity is unavailable', () => {
  const visible = boardVisibleToRole(board, 'Viewer', undefined)

  assert.deepEqual(visible.lists[0]?.cards, [])
})

test('non-Viewer board projections preserve every card', () => {
  assert.equal(boardVisibleToRole(board, 'Member', 'viewer-1'), board)
})
