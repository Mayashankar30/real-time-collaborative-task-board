import { z } from 'zod'
import { workspaceMemberRoles } from './workspace.types.js'

export const createWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).default(''),
  })
  .strict()

export const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: 'At least one field must be provided.',
  })

export const inviteWorkspaceMemberSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((email) => email.toLowerCase()),
    role: z.enum(workspaceMemberRoles).default('Member'),
  })
  .strict()

export const changeWorkspaceMemberRoleSchema = z
  .object({
    role: z.enum(workspaceMemberRoles),
  })
  .strict()

export const invitationTokenSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict()
