import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { login, logout, me, register } from '../controllers/auth.controller.js'
import { requireAuthentication } from '../middleware/auth.middleware.js'
import { requireTrustedOrigin } from '../middleware/trusted-origin.middleware.js'

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

export const authRouter = Router()

authRouter.post('/register', authRateLimit, requireTrustedOrigin, register)
authRouter.post('/login', authRateLimit, requireTrustedOrigin, login)
authRouter.post('/logout', requireTrustedOrigin, logout)
authRouter.get('/me', requireAuthentication, me)
