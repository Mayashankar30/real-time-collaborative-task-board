import assert from 'node:assert/strict'
import express from 'express'
import { test } from 'node:test'
import request from 'supertest'
import { errorHandler } from './error-handler.js'

test('returns actionable service-unavailable response for standalone transaction errors', async () => {
  const app = express()
  const error = Object.assign(
    new Error('Transaction numbers are only allowed on a replica set member or mongos'),
    { code: 20, codeName: 'IllegalOperation' },
  )

  app.get('/transaction', (_request, _response, next) => next(error))
  app.use(errorHandler)

  const response = await request(app).get('/transaction')

  assert.equal(response.status, 503)
  assert.deepEqual(response.body, {
    error: 'This operation requires MongoDB configured as a replica set or mongos.',
  })
})
