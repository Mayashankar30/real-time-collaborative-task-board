import assert from 'node:assert/strict'
import { createServer, type Server as HttpServer } from 'node:http'
import { after, before, test } from 'node:test'
import request from 'supertest'
import { io, type Socket as ClientSocket } from 'socket.io-client'
import type {
  BoardRealtimeEvent,
  RealtimeActivity,
  RealtimeNotification,
  RealtimeBoardSummary,
  RealtimeCardSummary,
  RealtimeListSummary,
} from '@syncboard/shared'
import { createApp } from '../app.js'
import { connectMongo, disconnectMongo } from '../database/mongo.connection.js'
import { initializeModels } from '../models/index.js'
import { Board } from '../models/board.model.js'
import { Activity } from '../models/activity.model.js'
import { Card } from '../models/card.model.js'
import { List } from '../models/list.model.js'
import { Notification } from '../models/notification.model.js'
import { User } from '../models/user.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'
import { attachSocketServer, closeSocketServer } from './socket.server.js'
import { publishCollaborationActivity } from '../services/collaboration.service.js'

const origin = 'http://localhost:5173'
const app = createApp()
const workspaceIds: string[] = []
const userIds: string[] = []
const sockets: ClientSocket[] = []
let httpServer: HttpServer | undefined
let socketUrl = ''
let userCounter = 0

interface TestUser {
  agent: ReturnType<typeof request.agent>
  id: string
  email: string
  cookie: string
}

type ConnectedSocket = ClientSocket & { id: string }

async function createUser(label: string): Promise<TestUser> {
  const email = `phase5-${process.pid}-${++userCounter}-${label}@example.test`
  const agent = request.agent(app)
  const response = await agent
    .post('/api/auth/register')
    .set('Origin', origin)
    .send({ email, displayName: label, password: '123456' })

  assert.equal(response.status, 201)
  const setCookieHeader = response.headers['set-cookie']
  assert.ok(setCookieHeader)
  const cookieHeaders = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader]
  const cookie = cookieHeaders.find((value) => value.startsWith('syncboard_session='))
  assert.ok(cookie)
  userIds.push(response.body.user.id as string)
  return {
    agent,
    id: response.body.user.id as string,
    email,
    cookie: cookie.split(';', 1)[0],
  }
}

function connectSocket(cookie?: string): Promise<ConnectedSocket> {
  const socket = io(socketUrl, {
    autoConnect: false,
    forceNew: true,
    reconnection: false,
    extraHeaders: cookie ? { Cookie: cookie } : undefined,
  })
  sockets.push(socket)

  return new Promise((resolve, reject) => {
    const handleConnect = () => {
      socket.off('connect_error', handleError)
      const id = socket.id
      if (!id) {
        reject(new Error('Socket connected without an ID.'))
        return
      }
      resolve(Object.assign(socket, { id }))
    }
    const handleError = (error: Error) => {
      socket.off('connect', handleConnect)
      reject(error)
    }
    socket.once('connect', handleConnect)
    socket.once('connect_error', handleError)
    socket.connect()
  })
}

function waitForEvent<Event>(socket: ClientSocket, eventName: string): Promise<Event> {
  return new Promise((resolve) => {
    socket.once(eventName, (payload: Event) => resolve(payload))
  })
}

function didReceiveEvent(socket: ClientSocket, eventName: string): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handleEvent)
      resolve(false)
    }, 100)
    const handleEvent = () => {
      clearTimeout(timer)
      resolve(true)
    }
    socket.once(eventName, handleEvent)
  })
}

before(async () => {
  await connectMongo()
  await initializeModels()
  httpServer = createServer(app)
  attachSocketServer(httpServer)
  await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', resolve))
  const address = httpServer.address()
  assert.ok(address && typeof address !== 'string')
  socketUrl = `http://127.0.0.1:${address.port}`
})

after(async () => {
  for (const socket of sockets) socket.disconnect()
  await closeSocketServer()

  const boards = workspaceIds.length
    ? await Board.find({ workspaceId: { $in: workspaceIds } })
        .select('_id')
        .lean()
    : []
  const boardIds = boards.map((board) => board._id)
  const lists = boardIds.length
    ? await List.find({ boardId: { $in: boardIds } })
        .select('_id')
        .lean()
    : []
  const listIds = lists.map((list) => list._id)
  await Promise.all([
    listIds.length ? Card.deleteMany({ listId: { $in: listIds } }) : Promise.resolve(),
    boardIds.length ? List.deleteMany({ boardId: { $in: boardIds } }) : Promise.resolve(),
    workspaceIds.length
      ? Board.deleteMany({ workspaceId: { $in: workspaceIds } })
      : Promise.resolve(),
    workspaceIds.length
      ? WorkspaceMember.deleteMany({ workspaceId: { $in: workspaceIds } })
      : Promise.resolve(),
    workspaceIds.length
      ? Activity.deleteMany({ workspaceId: { $in: workspaceIds } })
      : Promise.resolve(),
    userIds.length ? Notification.deleteMany({ recipientId: { $in: userIds } }) : Promise.resolve(),
    workspaceIds.length ? Workspace.deleteMany({ _id: { $in: workspaceIds } }) : Promise.resolve(),
    userIds.length ? User.deleteMany({ _id: { $in: userIds } }) : Promise.resolve(),
  ])
  await disconnectMongo()
})

test('Socket.IO authenticates users, authorizes rooms, and relays persisted board changes', async () => {
  await assert.rejects(connectSocket(), /Authentication required/)

  const [owner, member, outsider] = await Promise.all([
    createUser('owner'),
    createUser('member'),
    createUser('outsider'),
  ])
  const workspaceResponse = await owner.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Realtime Workspace' })
  assert.equal(workspaceResponse.status, 201)
  const workspaceId = workspaceResponse.body.workspace.id as string
  workspaceIds.push(workspaceId)

  const membership = await WorkspaceMember.create({
    workspaceId,
    userId: member.id,
    email: member.email,
    role: 'Viewer',
    status: 'active',
    invitedBy: owner.id,
  })

  const ownerSocket = await connectSocket(owner.cookie)
  const memberSocket = await connectSocket(member.cookie)
  const outsiderSocket = await connectSocket(outsider.cookie)
  const ownerJoin = await ownerSocket.emitWithAck('workspace:join', { workspaceId })
  const memberJoin = await memberSocket.emitWithAck('workspace:join', { workspaceId })
  const outsiderJoin = await outsiderSocket.emitWithAck('workspace:join', { workspaceId })
  assert.deepEqual(ownerJoin, { ok: true })
  assert.deepEqual(memberJoin, { ok: true })
  assert.equal(outsiderJoin.ok, false)

  const invalidWorkspaceJoin = await memberSocket.emitWithAck('workspace:join', {
    workspaceId: 'not-an-object-id',
  })
  assert.equal(invalidWorkspaceJoin.ok, false)
  const boardWithoutWorkspace = await outsiderSocket.emitWithAck('board:join', {
    workspaceId,
    boardId: '000000000000000000000001',
  })
  assert.equal(boardWithoutWorkspace.ok, false)

  const boardCreatedForMember = waitForEvent<BoardRealtimeEvent<RealtimeBoardSummary>>(
    memberSocket,
    'board:created',
  )
  let ownerReceivedBoardCreated = false
  const recordOwnerBoardEvent = () => {
    ownerReceivedBoardCreated = true
  }
  ownerSocket.once('board:created', recordOwnerBoardEvent)
  const boardResponse = await owner.agent
    .post(`/api/workspaces/${workspaceId}/boards`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Release Board' })
  assert.equal(boardResponse.status, 201)
  const boardId = boardResponse.body.board.id as string
  const createdBoardEvent = await boardCreatedForMember
  assert.equal(createdBoardEvent.data?.id, boardId)
  await new Promise((resolve) => setTimeout(resolve, 75))
  assert.equal(ownerReceivedBoardCreated, false)

  assert.deepEqual(await ownerSocket.emitWithAck('board:join', { workspaceId, boardId }), {
    ok: true,
  })
  assert.deepEqual(await memberSocket.emitWithAck('board:join', { workspaceId, boardId }), {
    ok: true,
  })
  assert.equal(
    (
      await outsiderSocket.emitWithAck('board:join', {
        workspaceId,
        boardId,
      })
    ).ok,
    false,
  )

  const boardUpdated = waitForEvent<BoardRealtimeEvent<RealtimeBoardSummary>>(
    memberSocket,
    'board:updated',
  )
  const boardUpdateResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Release Board Updated' })
  assert.equal(boardUpdateResponse.status, 200)
  assert.equal((await boardUpdated).data?.title, 'Release Board Updated')

  let receivedFailedBoardUpdate = false
  memberSocket.once('board:updated', () => {
    receivedFailedBoardUpdate = true
  })
  const failedBoardUpdate = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/000000000000000000000001`)
    .set('Origin', origin)
    .send({ title: 'Must not broadcast' })
  assert.equal(failedBoardUpdate.status, 404)
  await new Promise((resolve) => setTimeout(resolve, 75))
  assert.equal(receivedFailedBoardUpdate, false)

  const listCreated = waitForEvent<BoardRealtimeEvent<RealtimeListSummary>>(
    memberSocket,
    'list:created',
  )
  const firstListResponse = await owner.agent
    .post(`/api/workspaces/${workspaceId}/boards/${boardId}/lists`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Backlog' })
  assert.equal(firstListResponse.status, 201)
  const firstListId = firstListResponse.body.list.id as string
  assert.equal((await listCreated).data?.id, firstListId)

  const secondListCreated = waitForEvent<BoardRealtimeEvent<RealtimeListSummary>>(
    memberSocket,
    'list:created',
  )
  const secondListResponse = await owner.agent
    .post(`/api/workspaces/${workspaceId}/boards/${boardId}/lists`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'In progress' })
  assert.equal(secondListResponse.status, 201)
  const secondListId = secondListResponse.body.list.id as string
  await secondListCreated

  const listUpdated = waitForEvent<BoardRealtimeEvent<RealtimeListSummary>>(
    memberSocket,
    'list:updated',
  )
  const listUpdateResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/lists/${firstListId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Ready' })
  assert.equal(listUpdateResponse.status, 200)
  assert.equal((await listUpdated).data?.title, 'Ready')

  const listsReordered = waitForEvent<BoardRealtimeEvent<RealtimeListSummary[]>>(
    memberSocket,
    'list:reordered',
  )
  const reorderResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/lists/reorder`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ listIds: [secondListId, firstListId] })
  assert.equal(reorderResponse.status, 200)
  assert.deepEqual(
    (await listsReordered).data?.map((list) => list.id),
    [secondListId, firstListId],
  )

  const cardCreated = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:created',
  )
  const firstCardResponse = await owner.agent
    .post(`/api/workspaces/${workspaceId}/boards/${boardId}/lists/${firstListId}/cards`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Write release notes', assigneeId: member.id })
  assert.equal(firstCardResponse.status, 201)
  const firstCardId = firstCardResponse.body.card.id as string
  assert.equal((await cardCreated).data?.id, firstCardId)

  let receivedUnassignedCard = false
  const recordUnassignedCard = () => {
    receivedUnassignedCard = true
  }
  memberSocket.once('card:created', recordUnassignedCard)
  const secondCardResponse = await owner.agent
    .post(`/api/workspaces/${workspaceId}/boards/${boardId}/lists/${firstListId}/cards`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ title: 'Verify deployment' })
  assert.equal(secondCardResponse.status, 201)
  const secondCardId = secondCardResponse.body.card.id as string
  await new Promise((resolve) => setTimeout(resolve, 75))
  assert.equal(receivedUnassignedCard, false)
  memberSocket.off('card:created', recordUnassignedCard)

  const cardBeforeSocketAttempt = await Card.findById(firstCardId).lean()
  assert.ok(cardBeforeSocketAttempt)
  memberSocket.emit('card:update', {
    workspaceId,
    boardId,
    cardId: firstCardId,
    title: 'Unauthorized socket update',
  })
  await new Promise((resolve) => setTimeout(resolve, 75))
  const cardAfterSocketAttempt = await Card.findById(firstCardId).lean()
  assert.equal(cardAfterSocketAttempt?.title, cardBeforeSocketAttempt.title)
  assert.equal(cardAfterSocketAttempt?.version, cardBeforeSocketAttempt.version)

  const cardUpdated = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:updated',
  )
  const cardUpdateResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${firstCardId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ expectedVersion: 1, title: 'Finalize release notes' })
  assert.equal(cardUpdateResponse.status, 200)
  const updatedCardEvent = await cardUpdated
  assert.equal(updatedCardEvent.data?.title, 'Finalize release notes')
  assert.equal(updatedCardEvent.data?.version, 2)

  let receivedConflictUpdate = false
  memberSocket.once('card:updated', () => {
    receivedConflictUpdate = true
  })
  const staleCardUpdate = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${firstCardId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ expectedVersion: 1, title: 'Stale release notes' })
  assert.equal(staleCardUpdate.status, 409)
  assert.equal(staleCardUpdate.body.currentCard.version, 2)
  await new Promise((resolve) => setTimeout(resolve, 75))
  assert.equal(receivedConflictUpdate, false)

  const cardMoved = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:moved',
  )
  const moveResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${firstCardId}/move`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ listId: secondListId, position: 0, expectedVersion: 2 })
  assert.equal(moveResponse.status, 200)
  assert.equal((await cardMoved).data?.listId, secondListId)

  const firstCardReordered = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:reordered',
  )
  const secondMoveResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${secondCardId}/move`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ listId: secondListId, position: 0, expectedVersion: 2 })
  assert.equal(secondMoveResponse.status, 200)
  const shiftedCardEvent = await firstCardReordered
  assert.equal(shiftedCardEvent.entityId, firstCardId)
  assert.equal(shiftedCardEvent.data?.position, 1)
  assert.equal(shiftedCardEvent.data?.version, 4)

  const cardReordered = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:reordered',
  )
  const reorderCardResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${firstCardId}/move`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ listId: secondListId, position: 1, expectedVersion: 4 })
  assert.equal(reorderCardResponse.status, 200, JSON.stringify(reorderCardResponse.body))
  assert.equal((await cardReordered).data?.position, 1)

  let receivedUnassignedDelete = false
  const recordUnassignedDelete = () => {
    receivedUnassignedDelete = true
  }
  memberSocket.once('card:deleted', recordUnassignedDelete)
  const compactedCard = waitForEvent<BoardRealtimeEvent<RealtimeCardSummary>>(
    memberSocket,
    'card:reordered',
  )
  const deleteCardResponse = await owner.agent
    .delete(`/api/workspaces/${workspaceId}/boards/${boardId}/cards/${secondCardId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
    .send({ expectedVersion: 3 })
  assert.equal(deleteCardResponse.status, 200)
  await new Promise((resolve) => setTimeout(resolve, 75))
  assert.equal(receivedUnassignedDelete, false)
  memberSocket.off('card:deleted', recordUnassignedDelete)
  const compactedCardEvent = await compactedCard
  assert.equal(compactedCardEvent.entityId, firstCardId)
  assert.equal(compactedCardEvent.data?.position, 0)
  assert.equal(compactedCardEvent.data?.version, 6)

  const listDeleted = waitForEvent<BoardRealtimeEvent>(memberSocket, 'list:deleted')
  const deleteListResponse = await owner.agent
    .delete(`/api/workspaces/${workspaceId}/boards/${boardId}/lists/${firstListId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
  assert.equal(deleteListResponse.status, 204)
  assert.equal((await listDeleted).entityId, firstListId)

  const boardDeleted = waitForEvent<BoardRealtimeEvent>(memberSocket, 'board:deleted')
  const deleteBoardResponse = await owner.agent
    .delete(`/api/workspaces/${workspaceId}/boards/${boardId}`)
    .set('Origin', origin)
    .set('X-SyncBoard-Socket-Id', ownerSocket.id)
  assert.equal(deleteBoardResponse.status, 204)
  assert.equal((await boardDeleted).entityId, boardId)
  assert.equal(await Card.countDocuments({ listId: { $in: [firstListId, secondListId] } }), 0)

  const roleChanged = waitForEvent<{
    workspaceId: string
    role: 'Owner' | 'Admin' | 'Member' | 'Viewer'
  }>(memberSocket, 'workspace:role-changed')
  const roleResponse = await owner.agent
    .patch(`/api/workspaces/${workspaceId}/members/${membership.id}/role`)
    .set('Origin', origin)
    .send({ role: 'Member' })
  assert.equal(roleResponse.status, 200)
  assert.equal((await roleChanged).role, 'Member')

  const accessRevoked = waitForEvent<{ workspaceId: string }>(
    memberSocket,
    'workspace:access-revoked',
  )
  const removeMemberResponse = await owner.agent
    .delete(`/api/workspaces/${workspaceId}/members/${membership.id}`)
    .set('Origin', origin)
  assert.equal(removeMemberResponse.status, 204)
  assert.equal((await accessRevoked).workspaceId, workspaceId)
  assert.equal((await memberSocket.emitWithAck('workspace:join', { workspaceId })).ok, false)
  assert.equal(await Board.countDocuments({ workspaceId }), 0)
})

test('socket disconnect and reconnect requires rejoining authorized rooms', async () => {
  const user = await createUser('reconnect')
  const workspaceResponse = await user.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Reconnect Workspace' })
  assert.equal(workspaceResponse.status, 201)
  const workspaceId = workspaceResponse.body.workspace.id as string
  workspaceIds.push(workspaceId)

  const socket = await connectSocket(user.cookie)
  assert.equal((await socket.emitWithAck('workspace:join', { workspaceId })).ok, true)
  socket.disconnect()
  await new Promise((resolve) => setTimeout(resolve, 50))
  socket.connect()
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', reject)
  })
  assert.equal((await socket.emitWithAck('workspace:join', { workspaceId })).ok, true)
})

test('private notification events are delivered only to the authenticated recipient', async () => {
  const [actor, admin, recipient, viewer, outsider] = await Promise.all([
    createUser('activity-owner'),
    createUser('activity-admin'),
    createUser('activity-member'),
    createUser('activity-viewer'),
    createUser('activity-outsider'),
  ])
  const actorSocket = await connectSocket(actor.cookie)
  const adminSocket = await connectSocket(admin.cookie)
  const adminDetachedSocket = await connectSocket(admin.cookie)
  const recipientSocket = await connectSocket(recipient.cookie)
  const viewerSocket = await connectSocket(viewer.cookie)
  const outsiderSocket = await connectSocket(outsider.cookie)
  const workspaceResponse = await actor.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Private events workspace' })
  assert.equal(workspaceResponse.status, 201)
  const workspaceId = workspaceResponse.body.workspace.id as string
  workspaceIds.push(workspaceId)
  const adminMembership = await WorkspaceMember.create({
    workspaceId,
    userId: admin.id,
    email: admin.email,
    role: 'Admin',
    status: 'active',
    invitedBy: actor.id,
  })
  await Promise.all([
    WorkspaceMember.create({
      workspaceId,
      userId: recipient.id,
      email: recipient.email,
      role: 'Member',
      status: 'active',
      invitedBy: actor.id,
    }),
    WorkspaceMember.create({
      workspaceId,
      userId: viewer.id,
      email: viewer.email,
      role: 'Viewer',
      status: 'active',
      invitedBy: actor.id,
    }),
  ])
  assert.equal((await actorSocket.emitWithAck('workspace:join', { workspaceId })).ok, true)
  assert.equal((await adminSocket.emitWithAck('workspace:join', { workspaceId })).ok, true)
  assert.equal((await recipientSocket.emitWithAck('workspace:join', { workspaceId })).ok, true)
  assert.equal((await viewerSocket.emitWithAck('workspace:join', { workspaceId })).ok, true)
  assert.equal((await outsiderSocket.emitWithAck('workspace:join', { workspaceId })).ok, false)

  const received = waitForEvent<{ notification: RealtimeNotification; unreadCount: number }>(
    recipientSocket,
    'notification:created',
  )
  const activityReceived = waitForEvent<RealtimeActivity>(actorSocket, 'activity:created')
  const adminActivityReceived = waitForEvent<RealtimeActivity>(adminSocket, 'activity:created')
  const memberActivityReceived = didReceiveEvent(recipientSocket, 'activity:created')
  const viewerActivityReceived = didReceiveEvent(viewerSocket, 'activity:created')
  let deliveredToActor = false
  let deliveredToOutsider = false
  let activityDeliveredToOutsider = false
  actorSocket.once('notification:created', () => {
    deliveredToActor = true
  })
  outsiderSocket.once('notification:created', () => {
    deliveredToOutsider = true
  })
  outsiderSocket.once('activity:created', () => {
    activityDeliveredToOutsider = true
  })

  await publishCollaborationActivity({
    eventKey: `socket-phase8:${process.pid}:${Date.now()}`,
    workspaceId,
    actorId: actor.id,
    actorName: 'Activity Actor',
    action: 'board.created',
    targetType: 'board',
    details: 'created a board for realtime history',
    notifications: [
      {
        recipientId: recipient.id,
        type: 'workspace.invitation',
        message: 'A member invited you to a workspace.',
      },
    ],
  })

  const notificationEvent = await received
  const activityEvent = await activityReceived
  const adminActivityEvent = await adminActivityReceived
  assert.equal(adminActivityEvent.workspaceId, workspaceId)
  assert.equal(await memberActivityReceived, false)
  assert.equal(await viewerActivityReceived, false)
  assert.equal(notificationEvent.unreadCount, 1)
  assert.equal(notificationEvent.notification.message, 'A member invited you to a workspace.')
  assert.equal(activityEvent.workspaceId, workspaceId)
  assert.equal(activityEvent.details, 'created a board for realtime history')
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(deliveredToActor, false)
  assert.equal(deliveredToOutsider, false)
  assert.equal(activityDeliveredToOutsider, false)

  const roleChanged = waitForEvent<{ workspaceId: string; role: string }>(
    adminSocket,
    'workspace:role-changed',
  )
  const detachedRoleChanged = waitForEvent<{ workspaceId: string; role: string }>(
    adminDetachedSocket,
    'workspace:role-changed',
  )
  const roleResponse = await actor.agent
    .patch(`/api/workspaces/${workspaceId}/members/${adminMembership.id}/role`)
    .set('Origin', origin)
    .send({ role: 'Member' })
  assert.equal(roleResponse.status, 200)
  assert.equal((await roleChanged).role, 'Member')
  assert.equal((await detachedRoleChanged).role, 'Member')

  const demotedActivity = didReceiveEvent(adminSocket, 'activity:created')
  await publishCollaborationActivity({
    eventKey: `socket-phase8:${process.pid}:${Date.now()}:after-demotion`,
    workspaceId,
    actorId: actor.id,
    actorName: 'Activity Owner',
    action: 'board.updated',
    targetType: 'board',
    details: 'updated a board after an admin role change',
  })
  assert.equal(await demotedActivity, false)
})
