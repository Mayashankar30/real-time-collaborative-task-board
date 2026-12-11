import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import request from 'supertest'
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
  const email = `phase4-${process.pid}-${++userCounter}-${label}@example.test`
  const agent = request.agent(app)
  const response = await agent
    .post('/api/auth/register')
    .set('Origin', origin)
    .send({ email, displayName: label, password: '123456' })

  assert.equal(response.status, 201)
  const id = response.body.user.id as string
  userIds.push(id)
  return { agent, id, email }
}

function workspacePath(workspaceId: string): string {
  return `/api/workspaces/${workspaceId}/boards`
}

before(async () => {
  await connectMongo()
  await initializeModels()
})

after(async () => {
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
    workspaceIds.length ? Workspace.deleteMany({ _id: { $in: workspaceIds } }) : Promise.resolve(),
    userIds.length ? User.deleteMany({ _id: { $in: userIds } }) : Promise.resolve(),
  ])
  await disconnectMongo()
})

test('board, list, and card APIs enforce workspace roles and keep positions consistent', async (t) => {
  const [owner, admin, member, viewer, outsider] = await Promise.all([
    createUser('owner'),
    createUser('admin'),
    createUser('member'),
    createUser('viewer'),
    createUser('outsider'),
  ])

  const ownerWorkspaceResponse = await owner.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Board API Workspace' })
  assert.equal(ownerWorkspaceResponse.status, 201)
  const workspaceId = ownerWorkspaceResponse.body.workspace.id as string
  workspaceIds.push(workspaceId)

  const outsiderWorkspaceResponse = await outsider.agent
    .post('/api/workspaces')
    .set('Origin', origin)
    .send({ name: 'Separate Workspace' })
  assert.equal(outsiderWorkspaceResponse.status, 201)
  const outsiderWorkspaceId = outsiderWorkspaceResponse.body.workspace.id as string
  workspaceIds.push(outsiderWorkspaceId)

  await WorkspaceMember.create([
    {
      workspaceId,
      userId: admin.id,
      email: admin.email,
      role: 'Admin',
      status: 'active',
      invitedBy: owner.id,
    },
    {
      workspaceId,
      userId: member.id,
      email: member.email,
      role: 'Member',
      status: 'active',
      invitedBy: owner.id,
    },
    {
      workspaceId,
      userId: viewer.id,
      email: viewer.email,
      role: 'Viewer',
      status: 'active',
      invitedBy: owner.id,
    },
  ])

  const invalidBoard = await owner.agent
    .post(workspacePath(workspaceId))
    .set('Origin', origin)
    .send({ title: '  ', ignored: true })
  assert.equal(invalidBoard.status, 400)

  const boardResponse = await owner.agent
    .post(workspacePath(workspaceId))
    .set('Origin', origin)
    .send({ title: 'Launch Plan', description: 'Release checklist' })
  assert.equal(boardResponse.status, 201)
  const boardId = boardResponse.body.board.id as string
  assert.equal(await Activity.countDocuments({ workspaceId, boardId, action: 'board.created' }), 1)
  let foreignBoardId = ''

  await t.test('creates and updates boards, while workspace membership scopes reads', async () => {
    const listResponse = await owner.agent.get(workspacePath(workspaceId))
    assert.equal(listResponse.status, 200)
    assert.equal(listResponse.body.boards.length, 1)

    const details = await viewer.agent.get(`${workspacePath(workspaceId)}/${boardId}`)
    assert.equal(details.status, 200)
    assert.equal(details.body.board.title, 'Launch Plan')
    assert.deepEqual(details.body.board.lists, [])

    const updated = await admin.agent
      .patch(`${workspacePath(workspaceId)}/${boardId}`)
      .set('Origin', origin)
      .send({ title: 'Release Plan', description: 'Updated by an Admin' })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.board.title, 'Release Plan')

    const memberCreate = await member.agent
      .post(workspacePath(workspaceId))
      .set('Origin', origin)
      .send({ title: 'Member Board' })
    assert.equal(memberCreate.status, 403)

    const viewerCreate = await viewer.agent
      .post(workspacePath(workspaceId))
      .set('Origin', origin)
      .send({ title: 'Viewer Board' })
    assert.equal(viewerCreate.status, 403)

    const viewerUpdate = await viewer.agent
      .patch(`${workspacePath(workspaceId)}/${boardId}`)
      .set('Origin', origin)
      .send({ title: 'Not allowed' })
    assert.equal(viewerUpdate.status, 403)
  })

  await t.test(
    'creates, renames, deletes, and reorders lists without cross-board access',
    async () => {
      const firstList = await owner.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists`)
        .set('Origin', origin)
        .send({ title: 'Backlog' })
      const secondList = await admin.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists`)
        .set('Origin', origin)
        .send({ title: 'In progress' })
      assert.equal(firstList.status, 201)
      assert.equal(secondList.status, 201)
      const firstListId = firstList.body.list.id as string
      const secondListId = secondList.body.list.id as string
      assert.equal(firstList.body.list.position, 0)
      assert.equal(secondList.body.list.position, 1)

      const renamed = await admin.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/lists/${secondListId}`)
        .set('Origin', origin)
        .send({ title: 'Doing' })
      assert.equal(renamed.status, 200)
      assert.equal(renamed.body.list.title, 'Doing')

      const reordered = await owner.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/lists/reorder`)
        .set('Origin', origin)
        .send({ listIds: [secondListId, firstListId] })
      assert.equal(reordered.status, 200)
      assert.deepEqual(
        reordered.body.lists.map((list: { id: string }) => list.id),
        [secondListId, firstListId],
      )
      assert.deepEqual(
        reordered.body.lists.map((list: { position: number }) => list.position),
        [0, 1],
      )

      const viewerCreate = await viewer.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists`)
        .set('Origin', origin)
        .send({ title: 'Blocked' })
      assert.equal(viewerCreate.status, 403)
      const viewerRename = await viewer.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}`)
        .set('Origin', origin)
        .send({ title: 'Blocked' })
      assert.equal(viewerRename.status, 403)
      const viewerDelete = await viewer.agent
        .delete(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}`)
        .set('Origin', origin)
      assert.equal(viewerDelete.status, 403)
      const viewerReorder = await viewer.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/lists/reorder`)
        .set('Origin', origin)
        .send({ listIds: [firstListId, secondListId] })
      assert.equal(viewerReorder.status, 403)

      const outsiderBoard = await outsider.agent
        .post(workspacePath(outsiderWorkspaceId))
        .set('Origin', origin)
        .send({ title: 'Private Board' })
      assert.equal(outsiderBoard.status, 201)
      foreignBoardId = outsiderBoard.body.board.id as string
      const foreignBoardRead = await owner.agent.get(
        `${workspacePath(workspaceId)}/${foreignBoardId}`,
      )
      assert.equal(foreignBoardRead.status, 404)

      const foreignListUpdate = await owner.agent
        .patch(`${workspacePath(workspaceId)}/${foreignBoardId}/lists/${firstListId}`)
        .set('Origin', origin)
        .send({ title: 'Cross workspace' })
      assert.equal(foreignListUpdate.status, 404)
    },
  )

  const firstListId = (await List.findOne({ boardId, name: 'Backlog' }).lean())?._id.toString()
  const secondListId = (await List.findOne({ boardId, name: 'Doing' }).lean())?._id.toString()
  assert.ok(firstListId)
  assert.ok(secondListId)

  await t.test(
    'creates and edits cards, validates assignees, and supports move/reorder',
    async () => {
      const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      const firstCard = await member.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({
          clientMutationId: '00000000-0000-4000-8000-000000000001',
          title: 'Prepare release notes',
          description: 'Draft a short summary.',
          assigneeId: member.id,
          dueDate,
          priority: 'High',
          labels: ['release', 'docs'],
        })
      assert.equal(firstCard.status, 201)
      const firstCardId = firstCard.body.card.id as string
      assert.equal(firstCard.body.card.assignee.displayName, 'member')
      assert.equal(firstCard.body.card.priority, 'High')
      assert.deepEqual(firstCard.body.card.labels, ['release', 'docs'])
      assert.equal(firstCard.body.card.version, 1)
      assert.equal(
        await Activity.countDocuments({
          workspaceId,
          boardId,
          targetId: firstCardId,
          action: 'card.created',
        }),
        1,
      )
      assert.equal(await Notification.countDocuments({ recipientId: member.id }), 0)

      const replayedCreate = await member.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({
          clientMutationId: '00000000-0000-4000-8000-000000000001',
          title: 'Prepare release notes',
          description: 'Draft a short summary.',
          assigneeId: member.id,
          dueDate,
          priority: 'High',
          labels: ['release', 'docs'],
        })
      assert.equal(replayedCreate.status, 201)
      assert.equal(replayedCreate.body.card.id, firstCardId)

      const secondCard = await member.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({ title: 'Check deployment' })
      assert.equal(secondCard.status, 201)
      const secondCardId = secondCard.body.card.id as string
      const viewerCard = await member.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({ title: 'Viewer-owned task', assigneeId: viewer.id })
      assert.equal(viewerCard.status, 201)
      const viewerCardId = viewerCard.body.card.id as string
      await Card.updateOne({ _id: secondCardId }, { $unset: { version: 1 } })
      const legacyCardDetails = await member.agent.get(`${workspacePath(workspaceId)}/${boardId}`)
      const legacyCard = legacyCardDetails.body.board.lists
        .flatMap((list: { cards: Array<{ id: string; version: number }> }) => list.cards)
        .find((card: { id: string }) => card.id === secondCardId)
      assert.equal(legacyCard.version, 1)

      const invalidAssignee = await member.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({ title: 'Invalid owner', assigneeId: outsider.id })
      assert.equal(invalidAssignee.status, 400)

      const viewerCreate = await viewer.agent
        .post(`${workspacePath(workspaceId)}/${boardId}/lists/${firstListId}/cards`)
        .set('Origin', origin)
        .send({ title: 'Read only' })
      assert.equal(viewerCreate.status, 403)

      const updated = await member.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}`)
        .set('Origin', origin)
        .send({
          expectedVersion: 1,
          title: 'Verify deployment',
          priority: 'Urgent',
          assigneeId: owner.id,
        })
      assert.equal(updated.status, 200)
      assert.equal(updated.body.card.title, 'Verify deployment')
      assert.equal(updated.body.card.assigneeId, owner.id)
      assert.equal(updated.body.card.version, 2)
      assert.equal(
        await Activity.countDocuments({
          workspaceId,
          boardId,
          targetId: secondCardId,
          action: 'card.assigned',
        }),
        1,
      )
      assert.equal(
        await Notification.countDocuments({
          recipientId: owner.id,
          type: 'card.assigned',
          relatedEntityId: secondCardId,
        }),
        1,
      )

      const staleUpdate = await member.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}`)
        .set('Origin', origin)
        .send({ expectedVersion: 1, priority: 'Low', assigneeId: member.id })
      assert.equal(staleUpdate.status, 409)
      assert.equal(staleUpdate.body.currentCard.version, 2)
      assert.equal(staleUpdate.body.currentCard.title, 'Verify deployment')
      assert.equal(staleUpdate.body.currentCard.priority, 'Urgent')
      assert.equal(staleUpdate.body.currentCard.assigneeId, owner.id)

      const moved = await member.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}/move`)
        .set('Origin', origin)
        .send({ listId: secondListId, position: 0, expectedVersion: 2 })
      assert.equal(moved.status, 200)
      assert.equal(moved.body.card.listId, secondListId)
      assert.equal(moved.body.card.version, 3)

      const viewerMove = await viewer.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${viewerCardId}/move`)
        .set('Origin', origin)
        .send({ listId: secondListId, position: 0, expectedVersion: 1 })
      assert.equal(viewerMove.status, 403)

      const staleMove = await member.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}/move`)
        .set('Origin', origin)
        .send({ listId: firstListId, position: 0, expectedVersion: 2 })
      assert.equal(staleMove.status, 409)
      assert.equal(staleMove.body.currentCard.version, 3)
      assert.equal(staleMove.body.currentCard.listId, secondListId)

      const staleDelete = await member.agent
        .delete(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}`)
        .set('Origin', origin)
        .send({ expectedVersion: 2 })
      assert.equal(staleDelete.status, 409)
      assert.equal(staleDelete.body.currentCard.version, 3)
      assert.ok(await Card.findById(secondCardId))

      const reordered = await member.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${firstCardId}/move`)
        .set('Origin', origin)
        .send({ listId: firstListId, position: 0, expectedVersion: 1 })
      assert.equal(reordered.status, 200)
      assert.equal(reordered.body.card.position, 0)
      assert.equal(reordered.body.card.version, 2)

      const concurrentUpdates = await Promise.all([
        member.agent
          .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${firstCardId}`)
          .set('Origin', origin)
          .send({ expectedVersion: 2, title: 'Winner title' }),
        owner.agent
          .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${firstCardId}`)
          .set('Origin', origin)
          .send({ expectedVersion: 2, priority: 'Urgent' }),
      ])
      assert.deepEqual(concurrentUpdates.map((response) => response.status).sort(), [200, 409])
      const conflictResponse = concurrentUpdates.find((response) => response.status === 409)
      const successfulResponse = concurrentUpdates.find((response) => response.status === 200)
      assert.ok(conflictResponse)
      assert.ok(successfulResponse)
      assert.equal(conflictResponse.body.currentCard.version, 3)
      assert.equal(successfulResponse.body.card.version, 3)
      assert.notEqual(
        conflictResponse.body.currentCard.title === 'Winner title',
        conflictResponse.body.currentCard.priority === 'Urgent',
      )

      const viewerUpdate = await viewer.agent
        .patch(`${workspacePath(workspaceId)}/${boardId}/cards/${firstCardId}`)
        .set('Origin', origin)
        .send({ expectedVersion: 1, title: 'Not allowed' })
      assert.equal(viewerUpdate.status, 403)
      assert.equal(viewerUpdate.body.currentCard, undefined)

      const details = await viewer.agent.get(`${workspacePath(workspaceId)}/${boardId}`)
      assert.equal(details.status, 200)
      const firstList = details.body.board.lists.find(
        (list: { id: string }) => list.id === firstListId,
      )
      assert.deepEqual(
        firstList.cards.map((card: { id: string }) => card.id),
        [viewerCardId],
      )
      assert.equal(firstList.cards[0].title, 'Viewer-owned task')
      assert.equal(
        firstList.cards.some((card: { id: string }) => card.id === firstCardId),
        false,
      )
      assert.equal(
        firstList.cards.some((card: { id: string }) => card.id === secondCardId),
        false,
      )

      const memberRecord = await WorkspaceMember.findOne({
        workspaceId,
        userId: member.id,
        status: 'active',
      })
      assert.ok(memberRecord)
      const removed = await owner.agent
        .delete(`${workspacePath(workspaceId).replace('/boards', '')}/members/${memberRecord.id}`)
        .set('Origin', origin)
      assert.equal(removed.status, 204)
      const unassignedCard = await Card.findById(firstCardId).lean()
      assert.equal(unassignedCard?.assigneeId, null)
      assert.equal(unassignedCard?.version, 4)

      const viewerDelete = await viewer.agent
        .delete(`${workspacePath(workspaceId)}/${boardId}/cards/${firstCardId}`)
        .set('Origin', origin)
        .send({ expectedVersion: 4 })
      assert.equal(viewerDelete.status, 403)

      const cardDelete = await owner.agent
        .delete(`${workspacePath(workspaceId)}/${boardId}/cards/${secondCardId}`)
        .set('Origin', origin)
        .send({ expectedVersion: 3 })
      assert.equal(cardDelete.status, 200)
      assert.equal(await Card.findById(secondCardId), null)
    },
  )

  await t.test('deletes lists and boards with their child data', async () => {
    const lists = await List.find({ boardId }).sort({ position: 1 }).lean()
    const listToDelete = lists[lists.length - 1]
    assert.ok(listToDelete)
    const listId = listToDelete._id.toString()

    const deletion = await admin.agent
      .delete(`${workspacePath(workspaceId)}/${boardId}/lists/${listId}`)
      .set('Origin', origin)
    assert.equal(deletion.status, 204)
    assert.equal(await List.findById(listId), null)
    assert.equal(await Card.countDocuments({ listId }), 0)

    const viewerDelete = await viewer.agent
      .delete(`${workspacePath(workspaceId)}/${boardId}`)
      .set('Origin', origin)
    assert.equal(viewerDelete.status, 403)

    const boardDelete = await owner.agent
      .delete(`${workspacePath(workspaceId)}/${boardId}`)
      .set('Origin', origin)
    assert.equal(boardDelete.status, 204)
    assert.equal(await Board.findById(boardId), null)
    assert.equal(await List.countDocuments({ boardId }), 0)
    assert.equal(await Card.countDocuments({ listId: { $in: lists.map((list) => list._id) } }), 0)

    const foreignList = await outsider.agent
      .post(`${workspacePath(outsiderWorkspaceId)}/${foreignBoardId}/lists`)
      .set('Origin', origin)
      .send({ title: 'Child list' })
    assert.equal(foreignList.status, 201)
    const foreignListId = foreignList.body.list.id as string
    const foreignCard = await outsider.agent
      .post(`${workspacePath(outsiderWorkspaceId)}/${foreignBoardId}/lists/${foreignListId}/cards`)
      .set('Origin', origin)
      .send({ title: 'Child card' })
    assert.equal(foreignCard.status, 201)
    const foreignCardId = foreignCard.body.card.id as string
    const deleteWorkspace = await outsider.agent
      .delete(`/api/workspaces/${outsiderWorkspaceId}`)
      .set('Origin', origin)
    assert.equal(deleteWorkspace.status, 204)
    assert.equal(await Board.findById(foreignBoardId), null)
    assert.equal(await List.findById(foreignListId), null)
    assert.equal(await Card.findById(foreignCardId), null)
  })
})
