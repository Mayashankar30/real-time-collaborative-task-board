import { z } from 'zod'

const emailSchema = z
  .string()
  .trim()
  .email('Enter a valid email address.')
  .max(254, 'Email address is too long.')
  .transform((email) => email.toLowerCase())

const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(72, 'Password must be 72 characters or fewer.')
  .refine((password) => new TextEncoder().encode(password).byteLength <= 72, {
    message: 'Password must be 72 bytes or fewer.',
  })

export const loginFormSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(72, 'Password must be 72 characters or fewer.')
    .refine((password) => new TextEncoder().encode(password).byteLength <= 72, {
      message: 'Password must be 72 bytes or fewer.',
    }),
})

export const signupFormSchema = z
  .object({
    displayName: z.string().trim().min(1, 'Enter your name.').max(80),
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  })

export type LoginFormValues = z.output<typeof loginFormSchema>
export type SignupFormValues = z.output<typeof signupFormSchema>

export function getFieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(
    error.issues.map((issue) => [issue.path.join('.') || 'form', issue.message]),
  )
}
