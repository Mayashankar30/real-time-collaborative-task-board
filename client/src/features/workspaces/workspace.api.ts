import { z } from 'zod'
import { useAuthStore } from '../auth/auth.store'
import { fetchApi, isTransientApiFailure } from '../offline/api-connectivity'
import {
  cacheWorkspaces,
  cacheWorkspaceMembers,
  getCachedWorkspaces,
  getCachedWorkspaceMembers,
  purgeWorkspaceCache,
} from '../offline/offline.database'
import { useOfflineStore } from '../offline/offline.store'

const workspaceRoleSchema = z.enum(['Owner', 'Admin', 'Member', 'Viewer'])
const memberRoleSchema = z.enum(['Admin', 'Member', 'Viewer'])

const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  ownerId: z.string(),
  role: workspaceRoleSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
})

const memberSchema = z.object({
  id: z.string(),
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: workspaceRoleSchema.optional(),
  joinedAt: z.string().nullable(),
})

const invitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: memberRoleSchema,
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
})

const invitationPreviewSchema = z.object({
  workspace: z.object({ id: z.string(), name: z.string() }),
  email: z.string(),
  role: memberRoleSchema,
  expiresAt: z.string(),
})

const apiErrorSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.string()).optional(),
})

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>
export type WorkspaceMemberRole = z.infer<typeof memberRoleSchema>
export type Workspace = z.infer<typeof workspaceSchema>
export type WorkspaceMember = z.infer<typeof memberSchema>
export type WorkspaceInvitation = z.infer<typeof invitationSchema>
export type WorkspaceInvitationPreview = z.infer<typeof invitationPreviewSchema>

export class WorkspaceApiError extends Error {
  public readonly status: number
  public readonly fieldErrors?: Record<string, string>

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message)
    this.name = 'WorkspaceApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T> | null,
  options: { method?: string; body?: object } = {},
): Promise<T | undefined> {
  const response = await fetchApi(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })

  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const parsedError = apiErrorSchema.safeParse(payload)
    throw new WorkspaceApiError(
      parsedError.success ? parsedError.data.error : 'The request could not be completed.',
      response.status,
      parsedError.success ? parsedError.data.fieldErrors : undefined,
    )
  }

  if (!schema) return undefined

  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new WorkspaceApiError('The server returned an unexpected response.', response.status)
  }

  return parsed.data
}

const workspaceListResponse = z.object({ workspaces: z.array(workspaceSchema) })
const workspaceResponse = z.object({ workspace: workspaceSchema })
const membersResponse = z.object({ members: z.array(memberSchema) })
const invitationsResponse = z.object({ invitations: z.array(invitationSchema) })
const invitationResponse = z.object({ invitation: invitationSchema })
const previewResponse = z.object({ invitation: invitationPreviewSchema })
const membershipResponse = z.object({
  membership: z.object({ workspaceId: z.string(), role: memberRoleSchema }),
})
const memberResponse = z.object({
  member: z.object({ id: z.string(), role: memberRoleSchema }),
})

export async function fetchWorkspaces(): Promise<Workspace[]> {
  const userId = useAuthStore.getState().user?.id
  try {
    const result = await request('/api/workspaces', workspaceListResponse)
    if (userId) {
      try {
        const previous = await getCachedWorkspaces(userId)
        const nextWorkspaces = result!.workspaces
        if (previous) {
          const currentIds = new Set(nextWorkspaces.map((workspace) => workspace.id))
          await Promise.all(
            previous
              .filter((workspace) => !currentIds.has(workspace.id))
              .map((workspace) => purgeWorkspaceCache(userId, workspace.id)),
          )
        }
        await cacheWorkspaces(userId, nextWorkspaces)
        useOfflineStore.getState().setStorageError(null)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(error instanceof Error ? error.message : 'Unable to cache workspaces.')
      }
    }
    return result!.workspaces
  } catch (error) {
    if (userId && isOfflineApiError(error)) {
      try {
        const cached = await getCachedWorkspaces(userId)
        if (cached) return cached
      } catch (storageError) {
        useOfflineStore
          .getState()
          .setStorageError(
            storageError instanceof Error
              ? storageError.message
              : 'Unable to read cached workspaces.',
          )
      }
    }
    throw error
  }
}

export async function createWorkspaceRequest(input: {
  name: string
  description: string
}): Promise<Workspace> {
  const result = await request('/api/workspaces', workspaceResponse, {
    method: 'POST',
    body: input,
  })
  return result!.workspace
}

export async function updateWorkspaceRequest(
  workspaceId: string,
  input: { name?: string; description?: string },
): Promise<Workspace> {
  const result = await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    workspaceResponse,
    {
      method: 'PATCH',
      body: input,
    },
  )
  return result!.workspace
}

export async function deleteWorkspaceRequest(workspaceId: string): Promise<void> {
  await request(`/api/workspaces/${encodeURIComponent(workspaceId)}`, null, { method: 'DELETE' })
}

export async function fetchWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const userId = useAuthStore.getState().user?.id
  try {
    const result = await request(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/members`,
      membersResponse,
    )
    if (userId) {
      try {
        await cacheWorkspaceMembers(userId, workspaceId, result!.members)
        useOfflineStore.getState().setStorageError(null)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(error instanceof Error ? error.message : 'Unable to cache members.')
      }
    }
    return result!.members
  } catch (error) {
    if (userId && isOfflineApiError(error)) {
      try {
        const cached = await getCachedWorkspaceMembers(userId, workspaceId)
        if (cached) return cached
      } catch (storageError) {
        useOfflineStore
          .getState()
          .setStorageError(
            storageError instanceof Error ? storageError.message : 'Unable to read cached members.',
          )
      }
    }
    throw error
  }
}

function isOfflineApiError(error: unknown): boolean {
  return isTransientApiFailure(error) || (error instanceof WorkspaceApiError && error.status >= 500)
}

export async function fetchWorkspaceInvitations(
  workspaceId: string,
): Promise<WorkspaceInvitation[]> {
  const result = await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`,
    invitationsResponse,
  )
  return result!.invitations
}

export async function inviteWorkspaceMember(
  workspaceId: string,
  input: { email: string; role: WorkspaceMemberRole },
): Promise<WorkspaceInvitation> {
  const result = await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`,
    invitationResponse,
    { method: 'POST', body: input },
  )
  return result!.invitation
}

export async function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: string,
): Promise<void> {
  await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations/${encodeURIComponent(invitationId)}`,
    null,
    { method: 'DELETE' },
  )
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  memberId: string,
  role: WorkspaceMemberRole,
): Promise<void> {
  await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}/role`,
    memberResponse,
    { method: 'PATCH', body: { role } },
  )
}

export async function removeWorkspaceMemberRequest(
  workspaceId: string,
  memberId: string,
): Promise<void> {
  await request(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
    null,
    { method: 'DELETE' },
  )
}

export async function previewInvitation(token: string): Promise<WorkspaceInvitationPreview> {
  const result = await request('/api/invitations/preview', previewResponse, {
    method: 'POST',
    body: { token },
  })
  return result!.invitation
}

export async function acceptInvitation(
  token: string,
): Promise<{ workspaceId: string; role: WorkspaceMemberRole }> {
  const result = await request('/api/invitations/accept', membershipResponse, {
    method: 'POST',
    body: { token },
  })
  return result!.membership
}

export async function rejectInvitation(token: string): Promise<void> {
  await request('/api/invitations/reject', null, { method: 'POST', body: { token } })
}

export function getWorkspaceErrorMessage(error: unknown): string {
  if (error instanceof WorkspaceApiError) return error.message
  return 'Unable to reach SyncBoard. Check your connection and try again.'
}
