import { Router } from 'express'
import { loadBoardAccess } from '../middleware/board-access.middleware.js'
import { requireTrustedOrigin } from '../middleware/trusted-origin.middleware.js'
import { requireWorkspacePermission } from '../middleware/workspace-access.middleware.js'
import {
  createBoardController,
  createCardController,
  createListController,
  deleteBoardController,
  deleteCardController,
  deleteListController,
  getBoardController,
  listBoardsController,
  moveCardController,
  reorderListsController,
  updateBoardController,
  updateCardController,
  updateListController,
} from '../controllers/board.controller.js'

export const boardRouter = Router({ mergeParams: true })

boardRouter.get('/', listBoardsController)
boardRouter.post(
  '/',
  requireTrustedOrigin,
  requireWorkspacePermission('manageBoards'),
  createBoardController,
)

boardRouter.use('/:boardId', loadBoardAccess)
boardRouter.get('/:boardId', getBoardController)
boardRouter.patch(
  '/:boardId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageBoards'),
  updateBoardController,
)
boardRouter.delete(
  '/:boardId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageBoards'),
  deleteBoardController,
)

boardRouter.post(
  '/:boardId/lists',
  requireTrustedOrigin,
  requireWorkspacePermission('manageLists'),
  createListController,
)
boardRouter.patch(
  '/:boardId/lists/reorder',
  requireTrustedOrigin,
  requireWorkspacePermission('manageLists'),
  reorderListsController,
)
boardRouter.patch(
  '/:boardId/lists/:listId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageLists'),
  updateListController,
)
boardRouter.delete(
  '/:boardId/lists/:listId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageLists'),
  deleteListController,
)

boardRouter.post(
  '/:boardId/lists/:listId/cards',
  requireTrustedOrigin,
  requireWorkspacePermission('manageCards'),
  createCardController,
)
boardRouter.patch(
  '/:boardId/cards/:cardId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageCards'),
  updateCardController,
)
boardRouter.patch(
  '/:boardId/cards/:cardId/move',
  requireTrustedOrigin,
  requireWorkspacePermission('manageCards'),
  moveCardController,
)
boardRouter.delete(
  '/:boardId/cards/:cardId',
  requireTrustedOrigin,
  requireWorkspacePermission('manageCards'),
  deleteCardController,
)
