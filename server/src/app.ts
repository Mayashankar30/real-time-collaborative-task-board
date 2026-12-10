import cors from 'cors'
import cookieParser from 'cookie-parser'
import express from 'express'
import helmet from 'helmet'
import { authRouter } from './auth/auth.route.js'
import { isAllowedOrigin } from './config/cors.js'
import { errorHandler, notFoundHandler } from './middleware/error-handler.js'
import { healthRouter } from './routes/health.route.js'

export const app = express()

app.disable('x-powered-by')
app.use(helmet())
app.use(
  cors({
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
  }),
)
app.use(express.json({ limit: '16kb' }))
app.use(cookieParser())
app.use('/api/auth', authRouter)
app.use('/health', healthRouter)
app.use(notFoundHandler)
app.use(errorHandler)
