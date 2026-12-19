import { env } from './env.js'

const localDevelopmentOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/

export const corsMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
export const corsAllowedHeaders = ['Content-Type', 'Authorization']

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return false
  }

  return (
    origin === env.CLIENT_URL ||
    (env.NODE_ENV === 'development' && localDevelopmentOrigin.test(origin))
  )
}
