import { createServer } from 'node:http'
import { app } from './app.js'
import { env } from './config/env.js'
import { connectMongo, disconnectMongo } from './database/mongo.connection.js'
import { initializeModels } from './models/index.js'
import { attachSocketServer } from './realtime/socket.server.js'

async function startServer() {
  try {
    await connectMongo()
    await initializeModels()
  } catch {
    console.error(
      'SyncBoard API startup aborted. Check database availability, credentials, and network access.',
    )
    process.exitCode = 1
    return
  }

  const server = createServer(app)
  const io = attachSocketServer(server)
  server.listen(env.PORT, () => {
    console.info(`SyncBoard API listening on http://localhost:${env.PORT}`)
  })

  server.on('error', (error) => {
    console.error(`Failed to start SyncBoard API (${error.name}).`)
    process.exitCode = 1
  })

  const shutdown = () => {
    io.close(() => {
      void disconnectMongo().catch(() => {
        console.error('Failed to close the MongoDB connection cleanly.')
        process.exitCode = 1
      })
    })
  }

  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

void startServer()
