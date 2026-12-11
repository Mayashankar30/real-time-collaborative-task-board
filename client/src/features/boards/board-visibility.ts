import type { BoardDetails } from './board.api'

export function boardVisibleToRole(
  board: BoardDetails,
  role: string | undefined,
  userId: string | undefined,
): BoardDetails {
  if (role !== 'Viewer') return board

  return {
    ...board,
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.filter((card) => card.assigneeId === userId && !card.syncStatus),
    })),
  }
}
