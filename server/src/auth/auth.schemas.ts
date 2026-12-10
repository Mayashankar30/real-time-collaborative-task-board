import { z } from 'zod'

const emailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((email) => email.toLowerCase())

const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters.')
  .max(72, 'Password must not exceed bcrypt’s 72-character limit.')
  .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'Password must not exceed bcrypt’s 72-byte limit.',
  })

export const registerSchema = z
  .object({
    email: emailSchema,
    displayName: z.string().trim().min(1).max(80),
    password: passwordSchema,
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
