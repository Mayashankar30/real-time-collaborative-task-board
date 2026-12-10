import type { RequestHandler } from 'express'
import { ZodError } from 'zod'
import {
  AUTH_COOKIE_NAME,
  authCookieClearOptions,
  authCookieOptions,
} from '../auth/auth.constants.js'
import { loginSchema, registerSchema } from '../auth/auth.schemas.js'
import { ApiError } from '../errors/api-error.js'
import { loginUser, registerUser } from '../services/auth.service.js'

function sendValidationError(error: ZodError, response: Parameters<RequestHandler>[1]) {
  const fieldErrors = Object.fromEntries(
    error.issues.map((issue) => [issue.path.join('.') || 'request', issue.message]),
  )

  response.status(400).json({ error: 'Validation failed.', fieldErrors })
}

export const register: RequestHandler = async (request, response, next) => {
  const parsed = registerSchema.safeParse(request.body)

  if (!parsed.success) {
    sendValidationError(parsed.error, response)
    return
  }

  try {
    const result = await registerUser(parsed.data)
    response.cookie(AUTH_COOKIE_NAME, result.token, authCookieOptions)
    response.status(201).json({ user: result.user })
  } catch (error) {
    next(error)
  }
}

export const login: RequestHandler = async (request, response, next) => {
  const parsed = loginSchema.safeParse(request.body)

  if (!parsed.success) {
    sendValidationError(parsed.error, response)
    return
  }

  try {
    const result = await loginUser(parsed.data)
    response.cookie(AUTH_COOKIE_NAME, result.token, authCookieOptions)
    response.status(200).json({ user: result.user })
  } catch (error) {
    next(error)
  }
}

export const logout: RequestHandler = (_request, response) => {
  response.clearCookie(AUTH_COOKIE_NAME, authCookieClearOptions)
  response.status(204).end()
}

export const me: RequestHandler = (request, response, next) => {
  if (!request.authUser) {
    next(new ApiError(401, 'Authentication required.'))
    return
  }

  response.status(200).json({ user: request.authUser })
}
