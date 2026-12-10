import { env } from '../config/env.js'

export const AUTH_COOKIE_NAME = 'syncboard_session'
export const AUTH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60
const AUTH_COOKIE_MAX_AGE_MS = AUTH_TOKEN_TTL_SECONDS * 1000

const secureCookie = env.NODE_ENV === 'production' || env.COOKIE_SAME_SITE === 'none'

export const authCookieOptions = {
  httpOnly: true,
  secure: secureCookie,
  sameSite: env.COOKIE_SAME_SITE,
  path: '/',
  maxAge: AUTH_COOKIE_MAX_AGE_MS,
} as const

export const authCookieClearOptions = {
  httpOnly: true,
  secure: secureCookie,
  sameSite: env.COOKIE_SAME_SITE,
  path: '/',
} as const

export const AUTH_JWT_ISSUER = 'syncboard-api'
export const AUTH_JWT_AUDIENCE = 'syncboard-web'
