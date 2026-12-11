import bcrypt from 'bcrypt'
import type { Types } from 'mongoose'
import { createAuthToken } from '../auth/auth.token.js'
import type { LoginInput, RegisterInput } from '../auth/auth.schemas.js'
import type { AuthenticatedUser } from '../auth/auth.types.js'
import { ApiError } from '../errors/api-error.js'
import { User } from '../models/user.model.js'

const BCRYPT_ROUNDS = 12
const MAX_FAILED_LOGIN_ATTEMPTS = 5
const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000
const DUMMY_PASSWORD_HASH = bcrypt.hash('syncboard-invalid-login-credential', BCRYPT_ROUNDS)
const pinPattern = /^\d{6}$/

async function compareDummyPassword(password: string): Promise<void> {
  await bcrypt.compare(password, await DUMMY_PASSWORD_HASH)
}

async function recordFailedLogin(userId: Types.ObjectId, now: Date): Promise<void> {
  const resetExpiredLock = {
    $and: [
      { $ne: [{ $ifNull: ['$loginLockedUntil', null] }, null] },
      { $lte: ['$loginLockedUntil', now] },
    ],
  }

  await User.collection.updateOne(
    {
      _id: userId,
      $or: [{ loginLockedUntil: { $exists: false } }, { loginLockedUntil: { $lte: now } }],
    },
    [
      {
        $set: {
          loginFailedAttempts: {
            $add: [
              {
                $cond: [resetExpiredLock, 0, { $ifNull: ['$loginFailedAttempts', 0] }],
              },
              1,
            ],
          },
        },
      },
      {
        $set: {
          loginLockedUntil: {
            $cond: [
              { $gte: ['$loginFailedAttempts', MAX_FAILED_LOGIN_ATTEMPTS] },
              new Date(now.getTime() + LOGIN_LOCKOUT_DURATION_MS),
              '$$REMOVE',
            ],
          },
        },
      },
    ],
  )
}

function toAuthenticatedUser(user: {
  _id: Types.ObjectId
  email: string
  displayName: string
}): AuthenticatedUser {
  return {
    id: user._id.toString(),
    email: user.email,
    displayName: user.displayName,
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000
}

export async function registerUser(input: RegisterInput) {
  if (await User.exists({ email: input.email })) {
    throw new ApiError(409, 'An account with this email already exists.')
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS)

  try {
    const user = await User.create({
      email: input.email,
      displayName: input.displayName,
      passwordHash,
      credentialType: 'pin',
    })

    return {
      user: toAuthenticatedUser(user),
      token: await createAuthToken(user._id.toString()),
    }
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ApiError(409, 'An account with this email already exists.')
    }

    throw error
  }
}

export async function loginUser(input: LoginInput) {
  const user = await User.findOne({ email: input.email }).select(
    '+passwordHash +credentialType +loginFailedAttempts +loginLockedUntil',
  )
  const now = new Date()

  if (!user) {
    await compareDummyPassword(input.password)
    throw new ApiError(401, 'Invalid email or password.')
  }

  if (user.loginLockedUntil && user.loginLockedUntil > now) {
    await compareDummyPassword(input.password)
    throw new ApiError(401, 'Invalid email or password.')
  }

  const pinFormatValid = user.credentialType !== 'pin' || pinPattern.test(input.password)
  const passwordMatches = pinFormatValid
    ? await bcrypt.compare(input.password, user.passwordHash)
    : (await compareDummyPassword(input.password), false)

  if (!passwordMatches) {
    await recordFailedLogin(user._id, now)
    throw new ApiError(401, 'Invalid email or password.')
  }

  const loginState = await User.updateOne(
    {
      _id: user._id,
      $or: [{ loginLockedUntil: { $exists: false } }, { loginLockedUntil: { $lte: new Date() } }],
    },
    { $set: { loginFailedAttempts: 0 }, $unset: { loginLockedUntil: 1 } },
  )
  if (!loginState.matchedCount) {
    throw new ApiError(401, 'Invalid email or password.')
  }

  return {
    user: toAuthenticatedUser(user),
    token: await createAuthToken(user._id.toString()),
  }
}

export async function getAuthenticatedUser(userId: string) {
  const user = await User.findById(userId).select('_id email displayName').lean()

  if (!user) {
    return null
  }

  return {
    id: user._id.toString(),
    email: user.email,
    displayName: user.displayName,
  } satisfies AuthenticatedUser
}
