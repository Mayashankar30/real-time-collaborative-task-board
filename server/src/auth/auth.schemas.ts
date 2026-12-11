import { z } from 'zod'

const emailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((email) => email.toLowerCase())

const pinSchema = z.string().regex(/^\d{6}$/, 'PIN must be exactly 6 numeric digits.')

export const registerSchema = z
  .object({
    email: emailSchema,
    displayName: z.string().trim().min(1).max(80),
    password: pinSchema,
  })
  .strict()

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(1)
      .max(72)
      .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
        message: 'Password must not exceed bcrypt’s 72-byte limit.',
      }),
  })
  .strict()

export type RegisterInput = z.output<typeof registerSchema>
export type LoginInput = z.output<typeof loginSchema>
