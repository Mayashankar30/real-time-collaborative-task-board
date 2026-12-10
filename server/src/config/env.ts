import 'dotenv/config'
import { z } from 'zod'

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
    MONGODB_URI: z
      .string()
      .refine(
        (value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'),
        'MONGODB_URI must use mongodb:// or mongodb+srv://',
      ),
    JWT_SECRET: z
      .string()
      .min(32)
      .refine((secret) => !secret.toLowerCase().includes('change-this'), {
        message: 'JWT_SECRET must be replaced with a unique random value.',
      }),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    CLIENT_URL: z.string().url().default('http://localhost:5173'),
    SMTP_HOST: z.string().trim().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().trim().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    SMTP_FROM: z.string().trim().min(1).default('SyncBoard <no-reply@syncboard.local>'),
  })
  .refine((value) => Boolean(value.SMTP_USER) === Boolean(value.SMTP_PASSWORD), {
    message: 'SMTP_USER and SMTP_PASSWORD must be configured together.',
    path: ['SMTP_PASSWORD'],
  })
  .refine((value) => !value.SMTP_USER || Boolean(value.SMTP_HOST), {
    message: 'SMTP_HOST is required when SMTP authentication is configured.',
    path: ['SMTP_HOST'],
  })

const parsedEnv = envSchema.safeParse(process.env)

if (!parsedEnv.success) {
  throw new Error(`Invalid server environment: ${z.prettifyError(parsedEnv.error)}`)
}

export const env = parsedEnv.data
