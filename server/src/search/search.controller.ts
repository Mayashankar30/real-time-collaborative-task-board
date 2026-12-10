import type { RequestHandler } from 'express'
import { ApiError } from '../errors/api-error.js'
import { searchEntities } from './search.service.js'
import { searchQuerySchema } from './search.schemas.js'

export const searchController: RequestHandler = (request, response, next) => {
  const parsed = searchQuerySchema.safeParse(request.query)
  if (!parsed.success) {
    next(new ApiError(400, 'Invalid search parameters.'))
    return
  }
  if (!request.authUser) {
    next(new ApiError(401, 'Authentication required.'))
    return
  }

  void searchEntities(request.authUser.id, parsed.data)
    .then((result) => response.set('Cache-Control', 'private, no-store').status(200).json(result))
    .catch(next)
}
