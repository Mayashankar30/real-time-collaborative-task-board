import type { ErrorRequestHandler, RequestHandler } from 'express'
import { ApiError } from '../errors/api-error.js'

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: 'Not found.' })
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }

  if (error instanceof ApiError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }

  if (error instanceof SyntaxError && 'body' in error) {
    response.status(400).json({ error: 'Malformed JSON request.' })
    return
  }

  const errorName = error instanceof Error ? error.name : 'UnknownError'
  console.error(`Unhandled API error (${errorName}).`)
  response.status(500).json({ error: 'Internal server error.' })
}
