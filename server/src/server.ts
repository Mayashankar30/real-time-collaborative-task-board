import { app } from './app.js'
import { env } from './config/env.js'
import { connectMongo, disconnectMongo } from './database/mongo.connection.js'
import { initializeModels } from './models/index.js'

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

  const server = app.listen(env.PORT, () => {
    console.info(`SyncBoard API listening on http://localhost:${env.PORT}`)
  })

  server.on('error', (error) => {
    console.error(`Failed to start SyncBoard API (${error.name}).`)
    process.exitCode = 1
  })

  const shutdown = () => {
    server.close((error) => {
      if (error) {
        console.error('Failed to close the SyncBoard API server cleanly.')
        process.exitCode = 1
      }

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
