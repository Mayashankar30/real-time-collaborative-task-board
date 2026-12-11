import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { connectMongo, disconnectMongo } from '../database/mongo.connection.js'
import { Activity } from '../models/activity.model.js'
import { Notification } from '../models/notification.model.js'
import { User } from '../models/user.model.js'
import { Workspace } from '../models/workspace.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { initializeModels } from '../models/index.js'
import { publishCollaborationActivity } from '../services/collaboration.service.js'

const origin = 'http://localhost:5173'
const app = createApp()
const workspaceIds: string[] = []
const userIds: string[] = []
let userCounter = 0

interface TestUser {
  agent: ReturnType<typeof request.agent>
  id: string
  email: string
}

async function createUser(label: string): Promise<TestUser> {
  const agent = request.agent(app)
  const email = `phase8-${process.pid}-${++userCounter}-${label}@example.test`
  const response = await agent.post('/api/auth/register').set('Origin', origin).send({
    email,
    displayName: label,
    password: '123456',
  })
  assert.equal(response.status, 201)
  const id = response.body.user.id as string
  userIds.push(id)
  return { agent, id, email }
}

before(async () => {
  await connectMongo()
  await initializeModels()
})

after(async () => {
  await Promise.all([
    workspaceIds.length ? Activity.deleteMany({ workspaceId: { $in: workspaceIds } }) : null,
    userIds.length ? Notification.deleteMany({ recipientId: { $in: userIds } }) : null,
    workspaceIds.length ? WorkspaceMember.deleteMany({ workspaceId: { $in: workspaceIds } }) : null,
    workspaceIds.length ? Workspace.deleteMany({ _id: { $in: workspaceIds } }) : null,
    userIds.length ? User.deleteMany({ _id: { $in: userIds } }) : null,
  ])
  await disconnectMongo()
})

test('activity APIs allow Owners and Admins and deny Members and Viewers', async () => {
  const [owner, admin, member, viewer, outsider] = await Promise.all([
    createUser('owner'),
    createUser('admin'),
    createUser('member'),
    createUser('viewer'),
    createUser('outsider'),
  ])
  const workspaceResponse = await owner.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Activity Workspace' })
  assert.equal(workspaceResponse.status, 201)
  const workspaceId = workspaceResponse.body.workspace.id as string
  workspaceIds.push(workspaceId)
  await Promise.all([
    WorkspaceMember.create({
      workspaceId,
      userId: admin.id,
      email: admin.email,
      role: 'Admin',
      status: 'active',
      invitedBy: owner.id,
    }),
    WorkspaceMember.create({
      workspaceId,
      userId: member.id,
      email: member.email,
      role: 'Member',
      status: 'active',
      invitedBy: owner.id,
    }),
    WorkspaceMember.create({
      workspaceId,
      userId: viewer.id,
      email: viewer.email,
      role: 'Viewer',
      status: 'active',
      invitedBy: owner.id,
    }),
  ])

  const firstEvent = {
    eventKey: `phase8-test:${process.pid}:first`,
    workspaceId,
    boardId: '65a000000000000000000001',
    actorId: owner.id,
    actorName: 'Activity Owner',
    action: 'board.created' as const,
    targetType: 'board' as const,
    details: 'created board “Roadmap”',
  }
  await publishCollaborationActivity(firstEvent)
  await publishCollaborationActivity(firstEvent)
  await Promise.all([
    publishCollaborationActivity({
      ...firstEvent,
      eventKey: `phase8-test:${process.pid}:second`,
      action: 'list.created',
      targetType: 'list',
      details: 'created list “In progress”',
    }),
    publishCollaborationActivity({
      ...firstEvent,
      eventKey: `phase8-test:${process.pid}:third`,
      actorId: member.id,
      actorName: 'Activity Member',
      action: 'card.updated',
      targetType: 'card',
      details: 'updated priority on “Roadmap task”',
      notifications: [
        {
          recipientId: owner.id,
          type: 'card.updated',
          message: 'A task you are assigned to was updated.',
        },
        {
          recipientId: outsider.id,
          type: 'card.updated',
          message: 'This notification must not be delivered to another recipient.',
        },
      ],
    }),
  ])

  await publishCollaborationActivity({
    ...firstEvent,
    eventKey: `phase8-test:${process.pid}:fourth`,
    actorId: member.id,
    actorName: 'Activity Member',
    action: 'card.assigned',
    targetType: 'card',
    details: 'assigned “Roadmap task”',
    notifications: [
      {
        recipientId: owner.id,
        type: 'card.assigned',
        message: 'You were assigned a task.',
      },
    ],
  })

  assert.equal(await Activity.countDocuments({ workspaceId }), 4)
  assert.equal(await Notification.countDocuments({ recipientId: owner.id }), 2)
  assert.equal(await Notification.countDocuments({ recipientId: outsider.id }), 1)

  const activityPath = `/api/workspaces/${workspaceId}/activities`
  const firstActivityPage = await owner.agent.get(`${activityPath}?limit=3`)
  assert.equal(firstActivityPage.status, 200)
  assert.equal(firstActivityPage.body.activities.length, 3)
  assert.ok(firstActivityPage.body.nextCursor)
  const secondActivityPage = await owner.agent.get(
    `${activityPath}?limit=3&cursor=${firstActivityPage.body.nextCursor}`,
  )
  assert.equal(secondActivityPage.status, 200)
  assert.equal(secondActivityPage.body.activities.length, 1)
  assert.equal(secondActivityPage.body.nextCursor, null)
  assert.equal((await admin.agent.get(activityPath)).status, 200)
  assert.equal((await member.agent.get(activityPath)).status, 403)
  assert.equal((await viewer.agent.get(activityPath)).status, 403)
  assert.equal((await outsider.agent.get(activityPath)).status, 404)

  const activityPagination = await owner.agent.get(`${activityPath}?boardId=not-an-id`)
  assert.equal(activityPagination.status, 400)
  const boardActivities = await owner.agent.get(
    `${activityPath}?boardId=${firstEvent.boardId}&limit=10`,
  )
  assert.equal(boardActivities.status, 200)
  assert.equal(boardActivities.body.activities.length, 4)
  const adminBoardActivities = await admin.agent.get(
    `${activityPath}?boardId=${firstEvent.boardId}&limit=10`,
  )
  assert.equal(adminBoardActivities.status, 200)
  assert.equal(adminBoardActivities.body.activities.length, 4)
  assert.equal(
    (await member.agent.get(`${activityPath}?boardId=${firstEvent.boardId}`)).status,
    403,
  )
  assert.equal(
    (await viewer.agent.get(`${activityPath}?boardId=${firstEvent.boardId}`)).status,
    403,
  )
  assert.equal(await Activity.countDocuments({ workspaceId }), 4)

  const notificationsPage = await owner.agent.get('/api/notifications?limit=1')
  assert.equal(notificationsPage.status, 200)
  assert.equal(notificationsPage.body.notifications.length, 1)
  assert.ok(notificationsPage.body.nextCursor)
  assert.equal((await owner.agent.get('/api/notifications/unread-count')).body.unreadCount, 2)
  assert.equal((await outsider.agent.get('/api/notifications')).body.notifications.length, 1)

  const ownerNotification = await Notification.findOne({ recipientId: owner.id }).lean()
  assert.ok(ownerNotification)
  const crossUserRead = await outsider.agent
    .patch(`/api/notifications/${ownerNotification._id.toString()}/read`)
    .set('Origin', origin)
  assert.equal(crossUserRead.status, 404)

  const markRead = await owner.agent
    .patch(`/api/notifications/${ownerNotification._id.toString()}/read`)
    .set('Origin', origin)
  assert.equal(markRead.status, 200)
  assert.equal(markRead.body.unreadCount, 1)
  assert.equal((await owner.agent.get('/api/notifications/unread-count')).body.unreadCount, 1)

  await publishCollaborationActivity({
    ...firstEvent,
    eventKey: `phase8-test:${process.pid}:fifth`,
    actorId: member.id,
    actorName: 'Activity Member',
    action: 'card.updated',
    targetType: 'card',
    details: 'updated “Roadmap task”',
    notifications: [
      {
        recipientId: owner.id,
        type: 'card.assigned',
        message: 'You were assigned a task.',
      },
    ],
  })
  const markAllRead = await owner.agent.patch('/api/notifications/read-all').set('Origin', origin)
  assert.equal(markAllRead.status, 200)
  assert.equal(markAllRead.body.unreadCount, 0)
})
