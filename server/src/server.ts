import { createServer } from 'node:http'
import { app } from './app.js'
import { env } from './config/env.js'
import { connectMongo, disconnectMongo } from './database/mongo.connection.js'
import { initializeModels } from './models/index.js'
import { attachSocketServer } from './realtime/socket.server.js'

function redactSensitiveText(value: string): string {
  return value
    .replace(/\bmongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[REDACTED_MONGODB_URI]')
    .replace(
      /(["']?[\w.-]*(?:password|passwd|pwd|secret|token|credential|authorization|cookie|api[_-]?key|mongodb[_-]?uri)[\w.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,\s;}]+)/gi,
      '$1[REDACTED]',
    )
}

function logServerError(context: string, error: unknown): void {
  if (!(error instanceof Error)) {
    console.error(`${context} (UnknownError): A non-Error value was thrown; details omitted.`)
    console.error('Stack trace unavailable.')
    return
  }

  const name = redactSensitiveText(error.name || 'Error')
  const message = redactSensitiveText(error.message || 'No error message provided.')
  console.error(`${context} (${name}): ${message}`)
  console.error(error.stack ? redactSensitiveText(error.stack) : 'Stack trace unavailable.')
}

async function startServer() {
  try {
    await connectMongo()
    await initializeModels()
  } catch (error: unknown) {
    logServerError(
      'SyncBoard API startup aborted. Check database availability, credentials, and network access.',
      error,
    )
    process.exitCode = 1
    return
  }

  const server = createServer(app)
  const io = attachSocketServer(server)
  server.listen(env.PORT, '0.0.0.0', () => {
    console.info(`SyncBoard API listening on http://0.0.0.0:${env.PORT}`)
  })

  server.on('error', (error: unknown) => {
    logServerError('Failed to start SyncBoard API', error)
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
