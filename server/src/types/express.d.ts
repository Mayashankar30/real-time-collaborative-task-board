import type { AuthenticatedUser } from '../auth/auth.types.js'

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser
    }
  }
}

export {}
