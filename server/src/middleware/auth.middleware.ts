import type { RequestHandler } from 'express'
import { AUTH_COOKIE_NAME, authCookieClearOptions } from '../auth/auth.constants.js'
import { verifyAuthToken } from '../auth/auth.token.js'
import { getAuthenticatedUser } from '../services/auth.service.js'

const objectIdPattern = /^[\da-f]{24}$/i

function unauthorized(response: Parameters<RequestHandler>[1]) {
  response.clearCookie(AUTH_COOKIE_NAME, authCookieClearOptions)
  response.status(401).json({ error: 'Authentication required.' })
}

export const requireAuthentication: RequestHandler = async (request, response, next) => {
  const token: unknown = request.cookies?.[AUTH_COOKIE_NAME]

  if (typeof token !== 'string') {
    response.status(401).json({ error: 'Authentication required.' })
    return
  }

  let userId: string

  try {
    const { payload } = await verifyAuthToken(token)

    if (typeof payload.sub !== 'string' || !objectIdPattern.test(payload.sub)) {
      unauthorized(response)
      return
    }

    userId = payload.sub
  } catch {
    unauthorized(response)
    return
  }

  try {
    const user = await getAuthenticatedUser(userId)

    if (!user) {
      unauthorized(response)
      return
    }

    request.authUser = user
    next()
  } catch (error) {
    next(error)
  }
}
