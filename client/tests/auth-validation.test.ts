import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signupFormSchema } from '../src/features/auth/auth.validation'

const signup = (password: string) =>
  signupFormSchema.safeParse({
    displayName: 'SyncBoard User',
    email: 'user@example.test',
    password,
    confirmPassword: password,
  })

test('accepts a six-digit PIN at registration', () => {
  assert.equal(signup('012345').success, true)
})

test('rejects PINs with the wrong length or non-numeric characters', () => {
  assert.equal(signup('12345').success, false)
  assert.equal(signup('1234567').success, false)
  assert.equal(signup('12a456').success, false)
  assert.equal(signup('12!456').success, false)
})
