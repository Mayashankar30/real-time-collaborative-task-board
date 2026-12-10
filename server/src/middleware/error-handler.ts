import type { ErrorRequestHandler, RequestHandler } from 'express'
import { ApiError } from '../errors/api-error.js'

const standaloneTransactionMessage =
  'Transaction numbers are only allowed on a replica set member or mongos'

function isStandaloneTransactionError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    error.message.includes(standaloneTransactionMessage) &&
    'code' in error &&
    error.code === 20 &&
    'codeName' in error &&
    error.codeName === 'IllegalOperation'
  )
}

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: 'Not found.' })
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }

  if (error instanceof ApiError) {
    response.status(error.statusCode).json({ ...error.details, error: error.message })
    return
  }

  if (error instanceof SyntaxError && 'body' in error) {
    response.status(400).json({ error: 'Malformed JSON request.' })
    return
  }

  if (isStandaloneTransactionError(error)) {
    console.error(`MongoDB transaction unavailable: ${error.message}`)
    response.status(503).json({
      error: 'This operation requires MongoDB configured as a replica set or mongos.',
    })
    return
  }

  const errorName = error instanceof Error ? error.name : 'UnknownError'
  console.error(`Unhandled API error (${errorName}).`)
  response.status(500).json({ error: 'Internal server error.' })
}
