import mongoose, { type ClientSession } from 'mongoose'
import { env } from '../config/env.js'

let connectionAttempt: Promise<typeof mongoose> | null = null

mongoose.connection.on('error', (error: Error) => {
  console.error(`MongoDB connection error (${error.name}).`)
})

mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB connection was lost.')
})

export function connectMongo(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose)
  }

  if (!connectionAttempt) {
    connectionAttempt = mongoose.connect(env.MONGODB_URI).catch(() => {
      connectionAttempt = null
      throw new Error('MongoDB connection failed. Check MONGODB_URI and network access.')
    })
  }

  return connectionAttempt
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect()
  connectionAttempt = null
}

export async function pingMongo(): Promise<void> {
  const database = mongoose.connection.db

  if (mongoose.connection.readyState !== 1 || !database) {
    throw new Error('MongoDB is not connected.')
  }

  await database.admin().ping()
}

export async function withMongoTransaction<Result>(
  operation: (session: ClientSession) => Promise<Result>,
): Promise<Result> {
  const session = await mongoose.startSession()

  try {
    // Transactions require a replica set, including Atlas clusters.
    return await session.withTransaction(() => operation(session))
  } finally {
    await session.endSession()
  }
}
