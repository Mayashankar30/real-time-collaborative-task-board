import assert from 'node:assert/strict'
import bcrypt from 'bcrypt'
import { after, before, test } from 'node:test'
import { connectMongo, disconnectMongo } from '../database/mongo.connection.js'
import { User } from '../models/user.model.js'
import { loginUser, registerUser } from '../services/auth.service.js'

const userIds: string[] = []
let userCounter = 0

async function createPinUser() {
  const result = await registerUser({
    email: `syncboard-auth-${process.pid}-${++userCounter}@example.test`,
    displayName: 'PIN Test User',
    password: '012345',
  })
  userIds.push(result.user.id)
  return result.user.id
}

before(async () => {
  await connectMongo()
})

after(async () => {
  if (userIds.length) await User.deleteMany({ _id: { $in: userIds } })
  await disconnectMongo()
})

test('new accounts authenticate with a six-digit PIN and reject incorrect or malformed PINs', async () => {
  const userId = await createPinUser()
  const user = await User.findById(userId).select('+credentialType +passwordHash').lean()
  assert.equal(user?.credentialType, 'pin')

  for (const password of ['12345', '0123456', 'abcdef', '112345']) {
    await assert.rejects(loginUser({ email: user!.email, password }), /Invalid email or password/)
  }

  const result = await loginUser({ email: user!.email, password: '012345' })
  assert.equal(result.user.id, userId)
  assert.equal(typeof result.token, 'string')
  assert.notEqual(user?.passwordHash, '012345')
  const resetAttempts = await User.findById(userId).select('+loginFailedAttempts').lean()
  assert.equal(resetAttempts?.loginFailedAttempts, 0)
})

test('legacy bcrypt accounts keep authenticating with their existing password', async () => {
  const password = 'Legacy SyncBoard Password!'
  const user = await User.create({
    email: `syncboard-legacy-${process.pid}-${++userCounter}@example.test`,
    displayName: 'Legacy Test User',
    passwordHash: await bcrypt.hash(password, 12),
  })
  userIds.push(user._id.toString())

  const result = await loginUser({ email: user.email, password })
  assert.equal(result.user.id, user._id.toString())
})

test('five consecutive PIN failures create a temporary account lockout', async () => {
  const userId = await createPinUser()
  const user = await User.findById(userId).select('email').lean()
  assert.ok(user)

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(
      loginUser({ email: user.email, password: '999999' }),
      /Invalid email or password/,
    )
  }

  const lockedUser = await User.findById(userId)
    .select('+loginFailedAttempts +loginLockedUntil')
    .lean()
  assert.equal(lockedUser?.loginFailedAttempts, 5)
  assert.ok(lockedUser?.loginLockedUntil && lockedUser.loginLockedUntil > new Date())
  await assert.rejects(
    loginUser({ email: user.email, password: '012345' }),
    /Invalid email or password/,
  )

  await User.updateOne({ _id: userId }, { $set: { loginLockedUntil: new Date(0) } })
  const afterExpiry = await loginUser({ email: user.email, password: '012345' })
  assert.equal(afterExpiry.user.id, userId)
  const resetState = await User.findById(userId)
    .select('+loginFailedAttempts +loginLockedUntil')
    .lean()
  assert.equal(resetState?.loginFailedAttempts, 0)
  assert.equal(resetState?.loginLockedUntil, undefined)
})
