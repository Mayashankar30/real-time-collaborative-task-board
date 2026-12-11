import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, test } from 'node:test'
import request from 'supertest'
import { env } from '../config/env.js'
import { connectMongo, disconnectMongo } from '../database/mongo.connection.js'
import { createApp } from '../app.js'
import { initializeModels } from '../models/index.js'
import { User } from '../models/user.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'
import { ApiError } from '../errors/api-error.js'
import type { WorkspaceInvitationEmail } from './workspace.types.js'

const origin = 'http://localhost:5173'
const invitationEmails: WorkspaceInvitationEmail[] = []
const testPassword = '123456'
const app = createApp({
  invitationMailer: async (message) => {
    invitationEmails.push(message)
    if (message.email === 'mail-failure@example.test') {
      throw new ApiError(502, 'Simulated mail delivery failure.')
    }
  },
})
let testUserCounter = 0

interface TestUser {
  agent: ReturnType<typeof request.agent>
  id: string
  email: string
}

async function createUser(label: string): Promise<TestUser> {
  const email = `phase3-${process.pid}-${++testUserCounter}-${label}@example.test`
  const agent = request.agent(app)
  const response = await agent
    .post('/api/auth/register')
    .set('Origin', origin)
    .send({ email, displayName: label, password: testPassword })

  assert.equal(response.status, 201)
  return { agent, id: response.body.user.id as string, email }
}

function invitationToken(inviteEmail: string): string {
  const email = [...invitationEmails].reverse().find((message) => message.email === inviteEmail)
  assert.ok(email, `Expected an invitation email for ${inviteEmail}`)
  const token = new URLSearchParams(new URL(email.invitationUrl).hash.slice(1)).get('token')
  assert.ok(token)
  return token
}

before(async () => {
  await connectMongo()
  await initializeModels()
})

after(async () => {
  await Promise.all([
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    User.deleteMany({ email: /^phase3-/ }),
  ])
  await disconnectMongo()
})

test('workspace APIs scope access and enforce Owner, Admin, Member, and Viewer permissions', async (t) => {
  invitationEmails.length = 0
  const [owner, admin, member, viewer, outsider, rejectUser, expiredUser] = await Promise.all([
    createUser('owner'),
    createUser('admin'),
    createUser('member'),
    createUser('viewer'),
    createUser('outsider'),
    createUser('reject'),
    createUser('expired'),
  ])

  const invalidWorkspace = await owner.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: '   ', description: 'A team', extra: true })
  assert.equal(invalidWorkspace.status, 400)

  const created = await owner.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Product Team', description: 'Planning and delivery' })
  assert.equal(created.status, 201)
  const workspaceId = created.body.workspace.id as string
  assert.equal(created.body.workspace.role, 'Owner')

  await t.test(
    'lists workspaces by membership and hides inaccessible workspace details',
    async () => {
      const ownerList = await owner.agent.get('/api/workspaces')
      assert.equal(ownerList.status, 200)
      assert.equal(ownerList.body.workspaces.length, 1)

      const outsiderList = await outsider.agent.get('/api/workspaces')
      assert.equal(outsiderList.status, 200)
      assert.equal(outsiderList.body.workspaces.length, 0)

      const forbiddenRead = await outsider.agent.get(`/api/workspaces/${workspaceId}`)
      assert.equal(forbiddenRead.status, 404)
      const forbiddenUpdate = await outsider.agent
        .patch(`/api/workspaces/${workspaceId}`)
        .set('Origin', origin)
        .send({ name: 'Not allowed' })
      assert.equal(forbiddenUpdate.status, 404)

      const malformedId = await owner.agent.get('/api/workspaces/not-an-object-id')
      assert.equal(malformedId.status, 400)
      const unauthenticated = await request(app).get('/api/workspaces')
      assert.equal(unauthenticated.status, 401)
    },
  )

  async function invite(email: string, role: 'Admin' | 'Member' | 'Viewer') {
    const response = await owner.agent
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Origin', origin)
      .send({ email, role })
    return response
  }

  await t.test(
    'creates hashed expiring invitations and accepts only for the invited email',
    async () => {
      const adminInvite = await invite(admin.email, 'Admin')
      assert.equal(adminInvite.status, 201)
      const emailMessage = invitationEmails[invitationEmails.length - 1]
      assert.ok(emailMessage)
      const invitationUrl = new URL(emailMessage.invitationUrl)
      assert.equal(invitationUrl.origin, env.FRONTEND_URL)
      assert.equal(invitationUrl.pathname, '/invitations/accept')
      assert.ok(invitationUrl.hash.startsWith('#token='))
      assert.equal('tokenHash' in adminInvite.body.invitation, false)
      assert.equal('token' in adminInvite.body.invitation, false)
      const adminToken = invitationToken(admin.email)
      const invitationRecord = await WorkspaceMember.findOne({ email: admin.email })
        .select('+tokenHash')
        .lean()
      assert.ok(invitationRecord)
      assert.equal(
        invitationRecord.tokenHash,
        createHash('sha256').update(adminToken).digest('hex'),
      )
      assert.notEqual(invitationRecord.tokenHash, adminToken)

      const wrongAccount = await outsider.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(wrongAccount.status, 403)

      const wrongAccountAcceptance = await outsider.agent
        .post('/api/invitations/accept')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(wrongAccountAcceptance.status, 403)

      const preview = await admin.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(preview.status, 200)
      assert.equal(preview.body.invitation.role, 'Admin')

      const unauthenticatedPreview = await request(app)
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(unauthenticatedPreview.status, 401)

      const invalidPreview = await admin.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: 'A'.repeat(43) })
      assert.equal(invalidPreview.status, 404)

      const acceptedAdmin = await admin.agent
        .post('/api/invitations/accept')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(acceptedAdmin.status, 200)
      assert.equal(acceptedAdmin.body.membership.role, 'Admin')

      const duplicateAcceptance = await admin.agent
        .post('/api/invitations/accept')
        .set('Origin', origin)
        .send({ token: adminToken })
      assert.equal(duplicateAcceptance.status, 404)
      assert.match(duplicateAcceptance.body.error, /already been accepted/i)

      const duplicateInvite = await invite(admin.email, 'Member')
      assert.equal(duplicateInvite.status, 409)

      const ownerEmailInvite = await invite(owner.email, 'Member')
      assert.equal(ownerEmailInvite.status, 409)

      const adminCannotInviteAdmin = await admin.agent
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .set('Origin', origin)
        .send({ email: 'new-admin@example.test', role: 'Admin' })
      assert.equal(adminCannotInviteAdmin.status, 403)

      const emailFailure = await owner.agent
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .set('Origin', origin)
        .send({ email: 'mail-failure@example.test', role: 'Member' })
      assert.equal(emailFailure.status, 502)
      assert.equal(
        await WorkspaceMember.countDocuments({
          workspaceId,
          email: 'mail-failure@example.test',
        }),
        0,
      )
    },
  )

  await t.test('applies hierarchy rules to workspace updates and member management', async () => {
    const memberInvite = await invite(member.email, 'Member')
    assert.equal(memberInvite.status, 201)
    const memberToken = invitationToken(member.email)
    const memberLogout = await member.agent.post('/api/auth/logout').set('Origin', origin)
    assert.equal(memberLogout.status, 204)
    const memberLogin = await member.agent
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ email: member.email, password: testPassword })
    assert.equal(memberLogin.status, 200)
    assert.equal(
      (
        await member.agent
          .post('/api/invitations/accept')
          .set('Origin', origin)
          .send({ token: memberToken })
      ).status,
      200,
    )

    const viewerInvite = await invite(viewer.email, 'Viewer')
    assert.equal(viewerInvite.status, 201)
    const viewerToken = invitationToken(viewer.email)
    assert.equal(
      (
        await viewer.agent
          .post('/api/invitations/accept')
          .set('Origin', origin)
          .send({ token: viewerToken })
      ).status,
      200,
    )

    const ownerMembers = await owner.agent.get(`/api/workspaces/${workspaceId}/members`)
    assert.equal(ownerMembers.status, 200)
    assert.equal(ownerMembers.body.members.length, 4)
    assert.equal(
      ownerMembers.body.members.find((item: { role: string }) => item.role === 'Owner')?.role,
      'Owner',
    )
    const viewerMembers = await viewer.agent.get(`/api/workspaces/${workspaceId}/members`)
    assert.equal(viewerMembers.status, 200)
    assert.equal(viewerMembers.body.members.length, 4)
    assert.ok(
      viewerMembers.body.members.every(
        (item: Record<string, unknown>) => !Object.hasOwn(item, 'role'),
      ),
    )

    const adminUpdate = await admin.agent
      .patch(`/api/workspaces/${workspaceId}`)
      .set('Origin', origin)
      .send({ description: 'Updated by an admin' })
    assert.equal(adminUpdate.status, 200)

    const memberUpdate = await member.agent
      .patch(`/api/workspaces/${workspaceId}`)
      .set('Origin', origin)
      .send({ name: 'Not permitted' })
    assert.equal(memberUpdate.status, 403)
    const viewerListInvitations = await viewer.agent.get(
      `/api/workspaces/${workspaceId}/invitations`,
    )
    assert.equal(viewerListInvitations.status, 403)

    const memberRecord = await WorkspaceMember.findOne({
      workspaceId,
      userId: member.id,
      status: 'active',
    })
    const viewerRecord = await WorkspaceMember.findOne({
      workspaceId,
      userId: viewer.id,
      status: 'active',
    })
    assert.ok(memberRecord)
    assert.ok(viewerRecord)

    const invalidMemberId = await owner.agent
      .delete(`/api/workspaces/${workspaceId}/members/not-an-object-id`)
      .set('Origin', origin)
    assert.equal(invalidMemberId.status, 400)

    const adminPromoteMember = await admin.agent
      .patch(`/api/workspaces/${workspaceId}/members/${memberRecord.id}/role`)
      .set('Origin', origin)
      .send({ role: 'Admin' })
    assert.equal(adminPromoteMember.status, 403)

    const ownerPromotesMember = await owner.agent
      .patch(`/api/workspaces/${workspaceId}/members/${memberRecord.id}/role`)
      .set('Origin', origin)
      .send({ role: 'Admin' })
    assert.equal(ownerPromotesMember.status, 200)

    const adminCannotRemoveAdmin = await admin.agent
      .delete(`/api/workspaces/${workspaceId}/members/${memberRecord.id}`)
      .set('Origin', origin)
    assert.equal(adminCannotRemoveAdmin.status, 403)

    const ownerId = owner.id
    const demoteOwner = await owner.agent
      .patch(`/api/workspaces/${workspaceId}/members/${ownerId}/role`)
      .set('Origin', origin)
      .send({ role: 'Member' })
    assert.equal(demoteOwner.status, 403)
    const removeOwner = await owner.agent
      .delete(`/api/workspaces/${workspaceId}/members/${ownerId}`)
      .set('Origin', origin)
    assert.equal(removeOwner.status, 403)

    const adminRemoveViewer = await admin.agent
      .delete(`/api/workspaces/${workspaceId}/members/${viewerRecord.id}`)
      .set('Origin', origin)
    assert.equal(adminRemoveViewer.status, 204)
  })

  await t.test(
    'rejects and revokes invitations, expires stale tokens, and limits deletion to the Owner',
    async () => {
      const rejectedInvite = await invite(rejectUser.email, 'Member')
      assert.equal(rejectedInvite.status, 201)
      const rejectedToken = invitationToken(rejectUser.email)
      const wrongReject = await outsider.agent
        .post('/api/invitations/reject')
        .set('Origin', origin)
        .send({ token: rejectedToken })
      assert.equal(wrongReject.status, 403)
      const rejected = await rejectUser.agent
        .post('/api/invitations/reject')
        .set('Origin', origin)
        .send({ token: rejectedToken })
      assert.equal(rejected.status, 204)
      const rejectedPreview = await rejectUser.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: rejectedToken })
      assert.equal(rejectedPreview.status, 404)

      const revokedInvite = await invite('revoked-user@example.test', 'Member')
      assert.equal(revokedInvite.status, 201)
      const revokedToken = invitationToken('revoked-user@example.test')
      const invitationRecord = await WorkspaceMember.findOne({
        workspaceId,
        email: 'revoked-user@example.test',
        status: 'invited',
      }).lean()
      assert.ok(invitationRecord)
      const revoked = await owner.agent
        .delete(`/api/workspaces/${workspaceId}/invitations/${invitationRecord._id}`)
        .set('Origin', origin)
      assert.equal(revoked.status, 204)
      const revokedPreview = await owner.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: revokedToken })
      assert.equal(revokedPreview.status, 404)
      assert.match(revokedPreview.body.error, /revoked/i)
      const revokedAcceptance = await owner.agent
        .post('/api/invitations/accept')
        .set('Origin', origin)
        .send({ token: revokedToken })
      assert.equal(revokedAcceptance.status, 404)

      const expiredInvite = await invite(expiredUser.email, 'Viewer')
      assert.equal(expiredInvite.status, 201)
      const expiredToken = invitationToken(expiredUser.email)
      await WorkspaceMember.updateOne(
        { workspaceId, email: expiredUser.email },
        { $set: { expiresAt: new Date(Date.now() - 60_000) } },
      )
      const expiredPreview = await expiredUser.agent
        .post('/api/invitations/preview')
        .set('Origin', origin)
        .send({ token: expiredToken })
      assert.equal(expiredPreview.status, 404)
      assert.match(expiredPreview.body.error, /expired/i)

      const adminDelete = await admin.agent
        .delete(`/api/workspaces/${workspaceId}`)
        .set('Origin', origin)
      assert.equal(adminDelete.status, 403)

      const ownerDelete = await owner.agent
        .delete(`/api/workspaces/${workspaceId}`)
        .set('Origin', origin)
      assert.equal(ownerDelete.status, 204)
      assert.equal(await Workspace.findById(workspaceId), null)
      assert.equal(await WorkspaceMember.countDocuments({ workspaceId }), 0)
    },
  )
})
