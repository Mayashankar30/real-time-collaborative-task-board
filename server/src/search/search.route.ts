import { Router } from 'express'
import { requireAuthentication } from '../middleware/auth.middleware.js'
import { searchController } from './search.controller.js'

export const searchRouter = Router()

searchRouter.use(requireAuthentication)
searchRouter.get('/', searchController)
