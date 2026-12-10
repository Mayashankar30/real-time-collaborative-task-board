import nodemailer from 'nodemailer'
import { env } from '../config/env.js'
import { ApiError } from '../errors/api-error.js'
import type { WorkspaceInvitationEmail } from '../workspaces/workspace.types.js'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }
    return entities[character] ?? character
  })
}

export async function sendWorkspaceInvitationEmail(
  invitation: WorkspaceInvitationEmail,
): Promise<void> {
  if (!env.SMTP_HOST) {
    throw new ApiError(503, 'Workspace email invitations are not configured.')
  }

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    ...(env.SMTP_USER && env.SMTP_PASSWORD
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
  })
  const workspaceName = escapeHtml(invitation.workspaceName)
  const inviterName = escapeHtml(invitation.inviterName)
  const invitationUrl = escapeHtml(invitation.invitationUrl)
  const role = escapeHtml(invitation.role)

  try {
    await transporter.sendMail({
      from: env.SMTP_FROM,
      to: invitation.email,
      subject: `Invitation to join ${invitation.workspaceName} on SyncBoard`,
      text: `${invitation.inviterName} invited you to join ${invitation.workspaceName} as a ${invitation.role}. Accept the invitation: ${invitation.invitationUrl}`,
      html: `<p>${inviterName} invited you to join <strong>${workspaceName}</strong> as a ${role}.</p><p><a href="${invitationUrl}">Accept invitation</a></p><p>This invitation expires on ${invitation.expiresAt.toISOString()}.</p>`,
    })
  } catch {
    throw new ApiError(502, 'The invitation email could not be delivered. Please try again.')
  }
}
