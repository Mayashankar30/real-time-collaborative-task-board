import type { RequestHandler } from 'express'
import { isAllowedOrigin } from '../config/cors.js'

export const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  if (!isAllowedOrigin(request.get('origin'))) {
    response.status(403).json({ error: 'Invalid request origin.' })
    return
  }

  next()
}
