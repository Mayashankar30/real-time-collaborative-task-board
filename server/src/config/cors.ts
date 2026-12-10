import { env } from './env.js'

const localDevelopmentOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return false
  }

  return (
    origin === env.CORS_ORIGIN ||
    (env.NODE_ENV === 'development' && localDevelopmentOrigin.test(origin))
  )
}
