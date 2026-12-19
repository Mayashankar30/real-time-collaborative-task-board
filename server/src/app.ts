import cors from 'cors'
import cookieParser from 'cookie-parser'
import express from 'express'
import helmet from 'helmet'
import { authRouter } from './auth/auth.route.js'
import { corsAllowedHeaders, corsMethods, isAllowedOrigin } from './config/cors.js'
import { env } from './config/env.js'
import { errorHandler, notFoundHandler } from './middleware/error-handler.js'
import { healthRouter } from './routes/health.route.js'
import { notificationsRouter } from './routes/notifications.route.js'
import { searchRouter } from './search/search.route.js'
import { invitationRouter } from './workspaces/invitation.route.js'
import { createWorkspaceRouter } from './workspaces/workspace.route.js'
import type { WorkspaceInvitationMailer } from './workspaces/workspace.types.js'

interface AppDependencies {
  invitationMailer?: WorkspaceInvitationMailer
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express()

  app.disable('x-powered-by')
  if (env.NODE_ENV === 'production') app.set('trust proxy', 1)
  app.use(helmet())
  app.use(
    cors({
      origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
      credentials: true,
      methods: corsMethods,
      allowedHeaders: corsAllowedHeaders,
      optionsSuccessStatus: 204,
    }),
  )
  app.use(express.json({ limit: '16kb' }))
  app.use(cookieParser())
  app.use('/api/auth', authRouter)
  app.use('/api/notifications', notificationsRouter)
  app.use('/api/search', searchRouter)
  app.use('/api/workspaces', createWorkspaceRouter(dependencies.invitationMailer))
  app.use('/api/invitations', invitationRouter)
  app.use('/health', healthRouter)
  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}

export const app = createApp()
