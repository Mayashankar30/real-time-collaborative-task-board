import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveApiUrl } from '../src/features/offline/api-url'

test('keeps API paths relative when no separate API origin is configured', () => {
  assert.equal(resolveApiUrl('/api/auth/me'), '/api/auth/me')
})

test('resolves API paths against the configured API origin', () => {
  assert.equal(
    resolveApiUrl('/api/auth/me?include=profile', 'https://api.syncboard.example'),
    'https://api.syncboard.example/api/auth/me?include=profile',
  )
})
