import type { DatabaseHealthResponse, HealthResponse } from '@syncboard/shared'
import { Router } from 'express'
import { pingMongo } from '../database/mongo.connection.js'

export const healthRouter = Router()

healthRouter.get('/', (_request, response) => {
  const result: HealthResponse = {
    status: 'ok',
    timestamp: new Date().toISOString(),
  }

  response.json(result)
})

healthRouter.get('/database', async (_request, response) => {
  try {
    await pingMongo()

    const result: DatabaseHealthResponse = {
      status: 'ok',
      database: 'mongodb',
      timestamp: new Date().toISOString(),
    }

    response.json(result)
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError'
    console.error(`MongoDB health check failed (${errorName}).`)

    const result: DatabaseHealthResponse = {
      status: 'unavailable',
      database: 'mongodb',
      timestamp: new Date().toISOString(),
    }

    response.status(503).json(result)
  }
})
