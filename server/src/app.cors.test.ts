import assert from 'node:assert/strict'
import { test } from 'node:test'
import request from 'supertest'
import { authCookieOptions } from './auth/auth.constants.js'
import { app } from './app.js'
import { env } from './config/env.js'
import { corsAllowedHeaders, corsMethods } from './config/cors.js'

test('CORS preflight allows credentials, configured headers, and API methods', async () => {
  assert.equal(authCookieOptions.httpOnly, true)
  assert.equal(
    authCookieOptions.sameSite,
    env.NODE_ENV === 'production' ? 'none' : env.COOKIE_SAME_SITE,
  )
  assert.equal(
    authCookieOptions.secure,
    env.NODE_ENV === 'production' || env.COOKIE_SAME_SITE === 'none',
  )

  const response = await request(app)
    .options('/api/auth/login')
    .set('Origin', env.CLIENT_URL)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type,authorization')

  assert.equal(response.status, 204)
  assert.equal(response.headers['access-control-allow-origin'], env.CLIENT_URL)
  assert.equal(response.headers['access-control-allow-credentials'], 'true')
  assert.deepEqual(
    response.headers['access-control-allow-methods']
      .split(',')
      .map((method: string) => method.trim()),
    corsMethods,
  )
  assert.deepEqual(
    response.headers['access-control-allow-headers']
      .split(',')
      .map((header: string) => header.trim().toLowerCase())
      .sort(),
    corsAllowedHeaders.map((header) => header.toLowerCase()).sort(),
  )
})

test('CORS omits allow-origin for an untrusted frontend origin', async () => {
  const response = await request(app)
    .options('/api/auth/login')
    .set('Origin', 'https://untrusted.example')
    .set('Access-Control-Request-Method', 'POST')

  assert.equal(response.status, 200)
  assert.equal(response.headers['access-control-allow-origin'], undefined)
})
