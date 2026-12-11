import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loginSchema, registerSchema } from './auth.schemas.js'

const register = (password: string) =>
  registerSchema.safeParse({
    email: 'user@example.test',
    displayName: 'SyncBoard User',
    password,
  })

test('registration accepts exactly six numeric digits', () => {
  assert.equal(register('012345').success, true)
})

test('registration rejects short, long, alphabetic, and special-character PINs', () => {
  assert.equal(register('12345').success, false)
  assert.equal(register('1234567').success, false)
  assert.equal(register('12a456').success, false)
  assert.equal(register('12!456').success, false)
})

test('login schema retains legacy password inputs for existing accounts', () => {
  assert.equal(
    loginSchema.safeParse({ email: 'user@example.test', password: 'Legacy password 123!' }).success,
    true,
  )
})
