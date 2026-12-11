import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getAuthRedirectState, getRequestedDestination } from '../src/features/auth/auth-navigation'

test('preserves the invitation path and token through auth route changes', () => {
  const initialState = {
    from: {
      pathname: '/invitations/accept',
      search: '?source=email',
      hash: '#token=opaque-invitation-token',
    },
  }

  const signupState = getAuthRedirectState(initialState)
  assert.deepEqual(signupState, initialState)
  assert.equal(
    getRequestedDestination(signupState),
    '/invitations/accept?source=email#token=opaque-invitation-token',
  )
})

test('rejects malformed or external auth destinations', () => {
  assert.equal(getAuthRedirectState(null), null)
  assert.equal(getAuthRedirectState({ from: { pathname: '//example.test' } }), null)
  assert.equal(getAuthRedirectState({ from: { pathname: '/invitations/accept', hash: 42 } }), null)
  assert.equal(getRequestedDestination({ from: { pathname: '//example.test' } }), '/')
})
