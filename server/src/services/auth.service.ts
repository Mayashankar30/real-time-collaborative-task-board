import bcrypt from 'bcrypt'
import type { Types } from 'mongoose'
import { createAuthToken } from '../auth/auth.token.js'
import type { LoginInput, RegisterInput } from '../auth/auth.schemas.js'
import type { AuthenticatedUser } from '../auth/auth.types.js'
import { ApiError } from '../errors/api-error.js'
import { User } from '../models/user.model.js'

const BCRYPT_ROUNDS = 12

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
  const user = await User.findOne({ email: input.email }).select('+passwordHash')

  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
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
