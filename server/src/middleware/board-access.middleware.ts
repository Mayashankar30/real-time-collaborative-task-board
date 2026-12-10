import type { RequestHandler } from 'express'
import { ApiError } from '../errors/api-error.js'
import { Board } from '../models/board.model.js'

const objectIdPattern = /^[\da-f]{24}$/i

export const loadBoardAccess: RequestHandler = async (request, response, next) => {
  const boardId = request.params.boardId
  const workspaceId = request.workspaceAccess?.workspaceId

  if (typeof boardId !== 'string' || !objectIdPattern.test(boardId)) {
    response.status(400).json({ error: 'Invalid board ID.' })
    return
  }

  if (!workspaceId) {
    next(new ApiError(500, 'Workspace access was not initialized.'))
    return
  }

  try {
    const board = await Board.findOne({ _id: boardId, workspaceId }).select('_id').lean()

    if (!board) {
      response.status(404).json({ error: 'Board not found.' })
      return
    }

    request.boardAccess = { boardId: board._id.toString() }
    next()
  } catch (error) {
    next(error)
  }
}
