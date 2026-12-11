import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AuthError } from '../components/AuthError'
import { getAuthErrorMessage } from '../features/auth/auth.api'
import { useAuthStore } from '../features/auth/auth.store'
import {
  fetchWorkspaceInvitations,
  fetchWorkspaceMembers,
  getWorkspaceErrorMessage,
  inviteWorkspaceMember,
  removeWorkspaceMemberRequest,
  revokeWorkspaceInvitation,
  updateWorkspaceMemberRole,
  type WorkspaceInvitation,
  type WorkspaceMember,
  type WorkspaceMemberRole,
  type WorkspaceRole,
} from '../features/workspaces/workspace.api'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import {
  getWorkspaceFieldErrors,
  invitationFormSchema,
  workspaceFormSchema,
} from '../features/workspaces/workspace.validation'

const buttonClass =
  'rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50'
const fieldClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-400'

function mayManageMember(actorRole: WorkspaceRole, targetRole: WorkspaceRole | undefined): boolean {
  if (!targetRole) return false
  if (targetRole === 'Owner') return false
  if (actorRole === 'Owner') return true
  return actorRole === 'Admin' && (targetRole === 'Member' || targetRole === 'Viewer')
}

function mayRevokeInvitation(actorRole: WorkspaceRole, inviteRole: WorkspaceMemberRole): boolean {
  return actorRole === 'Owner' || (actorRole === 'Admin' && inviteRole !== 'Admin')
}

interface WorkspaceEditFormProps {
  initialName: string
  initialDescription: string
  isSaving: boolean
  onSave: (values: { name: string; description: string }) => Promise<void>
  onCancel: () => void
}

function WorkspaceEditForm({
  initialName,
  initialDescription,
  isSaving,
  onSave,
  onCancel,
}: WorkspaceEditFormProps) {
  const [values, setValues] = useState({ name: initialName, description: initialDescription })
  const [errors, setErrors] = useState<Record<string, string>>({})

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = workspaceFormSchema.safeParse(values)
    if (!parsed.success) {
      setErrors(getWorkspaceFieldErrors(parsed.error))
      return
    }

    setErrors({})
    await onSave(parsed.data)
  }

  return (
    <form className="mt-4 max-w-2xl space-y-3" onSubmit={(event) => void handleSubmit(event)}>
      <label className="sr-only" htmlFor="edit-workspace-name">
        Workspace name
      </label>
      <input
        id="edit-workspace-name"
        className={fieldClass}
        maxLength={100}
        value={values.name}
        onChange={(event) => setValues({ ...values, name: event.target.value })}
      />
      {errors.name && <p className="text-xs text-rose-300">{errors.name}</p>}
      <label className="sr-only" htmlFor="edit-workspace-description">
        Workspace description
      </label>
      <textarea
        id="edit-workspace-description"
        className={fieldClass}
        rows={3}
        maxLength={500}
        value={values.description}
        onChange={(event) => setValues({ ...values, description: event.target.value })}
      />
      {errors.description && <p className="text-xs text-rose-300">{errors.description}</p>}
      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={isSaving}>
          {isSaving ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function HomePage() {
  const user = useAuthStore((state) => state.user)
  const logout = useAuthStore((state) => state.logout)
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const isLoadingWorkspaces = useWorkspaceStore((state) => state.isLoading)
  const workspaceLoadError = useWorkspaceStore((state) => state.error)
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const selectWorkspace = useWorkspaceStore((state) => state.selectWorkspace)
  const createWorkspace = useWorkspaceStore((state) => state.createWorkspace)
  const updateWorkspace = useWorkspaceStore((state) => state.updateWorkspace)
  const deleteWorkspace = useWorkspaceStore((state) => state.deleteWorkspace)
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId)

  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([])
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isInviting, setIsInviting] = useState(false)
  const [createValues, setCreateValues] = useState({ name: '', description: '' })
  const [inviteValues, setInviteValues] = useState({ email: '', role: 'Member' })
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({})
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({})

  const canInvite = activeWorkspace?.role === 'Owner' || activeWorkspace?.role === 'Admin'
  const canEditWorkspace = canInvite
  const canDeleteWorkspace = activeWorkspace?.role === 'Owner'
  const workspaceLoadMessage = workspaceLoadError
  const isLoadingDetails = Boolean(activeWorkspace && loadedWorkspaceId !== activeWorkspace.id)
  const visibleMembers = activeWorkspace && loadedWorkspaceId === activeWorkspace.id ? members : []
  const visibleInvitations =
    activeWorkspace && loadedWorkspaceId === activeWorkspace.id ? invitations : []

  useEffect(() => {
    void loadWorkspaces()
  }, [loadWorkspaces])

  useEffect(() => {
    if (!activeWorkspaceId) return

    let active = true
    const memberRequest = fetchWorkspaceMembers(activeWorkspaceId)
    const invitationRequest = canInvite
      ? fetchWorkspaceInvitations(activeWorkspaceId)
      : Promise.resolve([])

    void Promise.all([memberRequest, invitationRequest])
      .then(([nextMembers, nextInvitations]) => {
        if (!active) return
        setMembers(nextMembers)
        setInvitations(nextInvitations)
      })
      .catch((error: unknown) => {
        if (active) {
          setMembers([])
          setInvitations([])
          setActionError(getWorkspaceErrorMessage(error))
        }
      })
      .finally(() => {
        if (active) setLoadedWorkspaceId(activeWorkspaceId)
      })

    return () => {
      active = false
    }
  }, [activeWorkspaceId, canInvite])

  const activeMemberCount = visibleMembers.length

  async function handleSignOut() {
    setActionError(null)
    setIsSigningOut(true)
    try {
      await logout()
    } catch (error) {
      setActionError(getAuthErrorMessage(error))
    } finally {
      setIsSigningOut(false)
    }
  }

  async function handleCreateWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setActionError(null)
    const parsed = workspaceFormSchema.safeParse(createValues)
    if (!parsed.success) {
      setCreateErrors(getWorkspaceFieldErrors(parsed.error))
      return
    }

    setCreateErrors({})
    setIsCreating(true)
    try {
      await createWorkspace(parsed.data)
      setCreateValues({ name: '', description: '' })
      setShowCreateForm(false)
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    } finally {
      setIsCreating(false)
    }
  }

  async function handleSaveWorkspace(values: { name: string; description: string }) {
    if (!activeWorkspace) return
    setActionError(null)
    setIsSaving(true)
    try {
      await updateWorkspace(activeWorkspace.id, values)
      setIsEditing(false)
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteWorkspace() {
    if (
      !activeWorkspace ||
      !window.confirm(`Delete "${activeWorkspace.name}" and its membership?`)
    ) {
      return
    }
    setActionError(null)
    try {
      await deleteWorkspace(activeWorkspace.id)
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeWorkspace) return
    setActionError(null)
    const parsed = invitationFormSchema.safeParse(inviteValues)
    if (!parsed.success) {
      setInviteErrors(getWorkspaceFieldErrors(parsed.error))
      return
    }

    setInviteErrors({})
    setIsInviting(true)
    try {
      await inviteWorkspaceMember(activeWorkspace.id, parsed.data)
      setInviteValues({ email: '', role: 'Member' })
      const nextInvitations = await fetchWorkspaceInvitations(activeWorkspace.id)
      setInvitations(nextInvitations)
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    } finally {
      setIsInviting(false)
    }
  }

  async function handleRoleChange(member: WorkspaceMember, role: WorkspaceMemberRole) {
    if (!activeWorkspace) return
    setActionError(null)
    try {
      await updateWorkspaceMemberRole(activeWorkspace.id, member.id, role)
      setMembers(await fetchWorkspaceMembers(activeWorkspace.id))
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    }
  }

  async function handleRemoveMember(member: WorkspaceMember) {
    if (
      !activeWorkspace ||
      !window.confirm(`Remove ${member.displayName} from ${activeWorkspace.name}?`)
    ) {
      return
    }
    setActionError(null)
    try {
      await removeWorkspaceMemberRequest(activeWorkspace.id, member.id)
      setMembers(await fetchWorkspaceMembers(activeWorkspace.id))
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    }
  }

  async function handleRevokeInvitation(invitation: WorkspaceInvitation) {
    if (!activeWorkspace) return
    setActionError(null)
    try {
      await revokeWorkspaceInvitation(activeWorkspace.id, invitation.id)
      setInvitations((current) => current.filter((item) => item.id !== invitation.id))
    } catch (error) {
      setActionError(getWorkspaceErrorMessage(error))
    }
  }

  function handleWorkspaceSelect(workspaceId: string) {
    setActionError(null)
    setIsEditing(false)
    selectWorkspace(workspaceId)
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4 sm:px-8">
        <Link to="/" className="text-lg font-semibold tracking-tight">
          SyncBoard
        </Link>
        <div className="flex items-center gap-4">
          <span className="hidden text-sm text-slate-400 sm:inline">
            {user?.email || 'Offline session'}
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            className={buttonClass}
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:py-10">
        <aside className="h-fit rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-semibold text-slate-300">Workspaces</h1>
            <button
              type="button"
              onClick={() => setShowCreateForm((value) => !value)}
              className="rounded-md px-2 py-1 text-sm font-semibold text-cyan-300 hover:bg-slate-800"
              aria-label="Create workspace"
            >
              + New
            </button>
          </div>
          {isLoadingWorkspaces ? (
            <p role="status" className="mt-4 text-sm text-slate-400">
              Loading workspaces…
            </p>
          ) : workspaces.length ? (
            <label className="mt-4 block">
              <span className="sr-only">Switch workspace</span>
              <select
                value={activeWorkspaceId ?? ''}
                onChange={(event) => handleWorkspaceSelect(event.target.value)}
                className={fieldClass}
              >
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="mt-4 text-sm leading-6 text-slate-400">
              Create a workspace to start collaborating.
            </p>
          )}
          {showCreateForm && (
            <form
              className="mt-5 space-y-3 border-t border-slate-800 pt-4"
              onSubmit={handleCreateWorkspace}
            >
              <label className="block text-xs font-medium text-slate-300" htmlFor="create-name">
                Workspace name
              </label>
              <input
                id="create-name"
                className={fieldClass}
                value={createValues.name}
                maxLength={100}
                onChange={(event) => setCreateValues({ ...createValues, name: event.target.value })}
                required
              />
              {createErrors.name && <p className="text-xs text-rose-300">{createErrors.name}</p>}
              <label
                className="block text-xs font-medium text-slate-300"
                htmlFor="create-description"
              >
                Description
              </label>
              <textarea
                id="create-description"
                className={fieldClass}
                rows={3}
                value={createValues.description}
                maxLength={500}
                onChange={(event) =>
                  setCreateValues({ ...createValues, description: event.target.value })
                }
              />
              {createErrors.description && (
                <p className="text-xs text-rose-300">{createErrors.description}</p>
              )}
              <button
                type="submit"
                className="w-full rounded-lg bg-cyan-400 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-60"
                disabled={isCreating}
              >
                {isCreating ? 'Creating…' : 'Create workspace'}
              </button>
            </form>
          )}
        </aside>

        <section className="min-w-0">
          {(actionError || workspaceLoadMessage) && (
            <div className="mb-5">
              <AuthError message={actionError ?? workspaceLoadMessage ?? ''} />
            </div>
          )}

          {!isLoadingWorkspaces && workspaces.length === 0 && !showCreateForm && (
            <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 px-6 py-16 text-center">
              <p className="text-sm font-medium text-cyan-300">Your team starts here</p>
              <h2 className="mt-2 text-2xl font-semibold">Create your first workspace</h2>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-400">
                Workspaces bring your team together. Invite colleagues and choose the right access
                level for each person.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="mt-6 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-300"
              >
                Create a workspace
              </button>
            </div>
          )}

          {activeWorkspace && (
            <div className="space-y-6">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-7">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-300">
                      {activeWorkspace.role === 'Viewer'
                        ? 'Workspace overview'
                        : `${activeWorkspace.role} workspace`}
                    </p>
                    {canEditWorkspace && isEditing ? (
                      <WorkspaceEditForm
                        key={activeWorkspace.id}
                        initialName={activeWorkspace.name}
                        initialDescription={activeWorkspace.description}
                        isSaving={isSaving}
                        onSave={handleSaveWorkspace}
                        onCancel={() => setIsEditing(false)}
                      />
                    ) : (
                      <>
                        <h2 className="mt-2 break-words text-3xl font-semibold tracking-tight">
                          {activeWorkspace.name}
                        </h2>
                        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                          {activeWorkspace.description || 'No workspace description yet.'}
                        </p>
                      </>
                    )}
                  </div>
                  {canEditWorkspace && !isEditing && (
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setIsEditing(true)}
                    >
                      Edit details
                    </button>
                  )}
                  {canDeleteWorkspace && !isEditing && (
                    <button
                      type="button"
                      className="rounded-lg border border-rose-900/70 px-3 py-2 text-sm font-medium text-rose-300 hover:bg-rose-950/50"
                      onClick={() => void handleDeleteWorkspace()}
                    >
                      Delete
                    </button>
                  )}
                </div>
                <div className="mt-6 flex flex-wrap gap-3 text-xs text-slate-400">
                  <span className="rounded-full border border-slate-700 px-3 py-1.5">
                    {activeMemberCount} {activeMemberCount === 1 ? 'member' : 'members'}
                  </span>
                  {activeWorkspace.role !== 'Viewer' && (
                    <span className="rounded-full border border-slate-700 px-3 py-1.5">
                      Your role: {activeWorkspace.role}
                    </span>
                  )}
                </div>
                <Link
                  to={`/workspaces/${activeWorkspace.id}/boards`}
                  className="mt-6 inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
                >
                  Open boards <span aria-hidden="true">→</span>
                </Link>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold">Members</h3>
                    <p className="mt-1 text-sm text-slate-400">
                      People with access to this workspace.
                    </p>
                  </div>
                  {isLoadingDetails && (
                    <span role="status" className="text-xs text-slate-400">
                      Refreshing…
                    </span>
                  )}
                </div>
                <div className="mt-5 divide-y divide-slate-800">
                  {visibleMembers.map((member) => {
                    const canManage =
                      activeWorkspace.role !== 'Viewer' &&
                      mayManageMember(activeWorkspace.role, member.role)
                    return (
                      <div
                        key={member.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{member.displayName}</p>
                          <p className="truncate text-xs text-slate-400">{member.email}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {activeWorkspace.role !== 'Viewer' &&
                            member.role &&
                            (member.role === 'Owner' || !canManage ? (
                              <span className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300">
                                {member.role}
                              </span>
                            ) : (
                              <select
                                aria-label={`Role for ${member.displayName}`}
                                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200"
                                value={member.role}
                                onChange={(event) =>
                                  void handleRoleChange(
                                    member,
                                    event.target.value as WorkspaceMemberRole,
                                  )
                                }
                              >
                                {(activeWorkspace.role === 'Owner'
                                  ? ['Admin', 'Member', 'Viewer']
                                  : ['Member', 'Viewer']
                                ).map((role) => (
                                  <option key={role} value={role}>
                                    {role}
                                  </option>
                                ))}
                              </select>
                            ))}
                          {canManage && (
                            <button
                              type="button"
                              className="rounded-md px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
                              onClick={() => void handleRemoveMember(member)}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {!isLoadingDetails && visibleMembers.length === 0 && (
                    <p className="py-4 text-sm text-slate-400">No members found.</p>
                  )}
                </div>
              </section>

              {canInvite && (
                <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-7">
                    <h3 className="text-lg font-semibold">Invite a teammate</h3>
                    <p className="mt-1 text-sm text-slate-400">
                      An expiring invitation link will be delivered by email.
                    </p>
                    <form className="mt-5 space-y-4" onSubmit={handleInvite} noValidate>
                      <div>
                        <label
                          htmlFor="invite-email"
                          className="mb-1.5 block text-xs font-medium text-slate-300"
                        >
                          Email address
                        </label>
                        <input
                          id="invite-email"
                          type="email"
                          autoComplete="email"
                          className={fieldClass}
                          placeholder="teammate@company.com"
                          value={inviteValues.email}
                          onChange={(event) =>
                            setInviteValues({ ...inviteValues, email: event.target.value })
                          }
                        />
                        {inviteErrors.email && (
                          <p className="mt-1 text-xs text-rose-300">{inviteErrors.email}</p>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="invite-role"
                          className="mb-1.5 block text-xs font-medium text-slate-300"
                        >
                          Workspace role
                        </label>
                        <select
                          id="invite-role"
                          className={fieldClass}
                          value={inviteValues.role}
                          onChange={(event) =>
                            setInviteValues({ ...inviteValues, role: event.target.value })
                          }
                        >
                          {activeWorkspace.role === 'Owner' && <option value="Admin">Admin</option>}
                          <option value="Member">Member</option>
                          <option value="Viewer">Viewer</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        disabled={isInviting}
                        className="rounded-lg bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-60"
                      >
                        {isInviting ? 'Sending invitation…' : 'Send invitation'}
                      </button>
                    </form>
                  </div>

                  <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-7">
                    <h3 className="text-lg font-semibold">Pending invitations</h3>
                    <p className="mt-1 text-sm text-slate-400">
                      Invitations expire after seven days.
                    </p>
                    <div className="mt-5 divide-y divide-slate-800">
                      {visibleInvitations.map((invitation) => (
                        <div
                          key={invitation.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{invitation.email}</p>
                            <p className="text-xs text-slate-400">
                              {invitation.role}
                              {invitation.expiresAt
                                ? ` · expires ${new Date(invitation.expiresAt).toLocaleDateString()}`
                                : ''}
                            </p>
                          </div>
                          {mayRevokeInvitation(activeWorkspace.role, invitation.role) && (
                            <button
                              type="button"
                              className="rounded-md px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
                              onClick={() => void handleRevokeInvitation(invitation)}
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      ))}
                      {!visibleInvitations.length && (
                        <p className="py-3 text-sm text-slate-400">No pending invitations.</p>
                      )}
                    </div>
                  </div>
                </section>
              )}

              <section className="rounded-2xl border border-slate-800 bg-slate-900/40 px-5 py-8 text-center">
                <p className="text-sm font-medium text-cyan-300">Plan work together</p>
                <p className="mt-2 text-sm text-slate-400">
                  Create boards, organize lists, and move cards through your team’s workflow.
                </p>
                <Link
                  to={`/workspaces/${activeWorkspace.id}/boards`}
                  className="mt-4 inline-flex text-sm font-medium text-cyan-300 hover:text-cyan-200"
                >
                  Browse workspace boards →
                </Link>
              </section>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
