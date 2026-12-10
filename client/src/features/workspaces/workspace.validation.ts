import { z } from 'zod'

export const workspaceFormSchema = z.object({
  name: z.string().trim().min(1, 'Enter a workspace name.').max(100),
  description: z.string().trim().max(500, 'Description must be 500 characters or fewer.'),
})

export const invitationFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  role: z.enum(['Admin', 'Member', 'Viewer']),
})

export function getWorkspaceFieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(
    error.issues.map((issue) => [issue.path.join('.') || 'form', issue.message]),
  )
}
