import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { connectMongo, disconnectMongo } from '../database/mongo.connection.js'
import { Board } from '../models/board.model.js'
import { Card } from '../models/card.model.js'
import { List } from '../models/list.model.js'
import { User } from '../models/user.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'
import { initializeModels } from '../models/index.js'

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
  const email = `phase9-${process.pid}-${++userCounter}-${label}@example.test`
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

async function createWorkspace(user: TestUser, name: string): Promise<string> {
  const response = await user.agent.post('/api/workspaces').set('Origin', origin).send({ name })
  assert.equal(response.status, 201)
  const id = response.body.workspace.id as string
  workspaceIds.push(id)
  return id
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

test('global search scopes access, filters results, and paginates safely', async () => {
  const [searcher, workspaceOwner, assignee, viewer, outsider] = await Promise.all([
    createUser('searcher'),
    createUser('workspace-owner'),
    createUser('assignee'),
    createUser('viewer'),
    createUser('outsider'),
  ])
  const primaryWorkspaceId = await createWorkspace(searcher, 'Orchid Workspace')
  const sharedWorkspaceId = await createWorkspace(workspaceOwner, 'Shared Workspace')
  const privateWorkspaceId = await createWorkspace(outsider, 'Private Workspace')
  await WorkspaceMember.create([
    {
      workspaceId: sharedWorkspaceId,
      userId: searcher.id,
      email: searcher.email,
      role: 'Member',
      status: 'active',
      invitedBy: workspaceOwner.id,
    },
    {
      workspaceId: primaryWorkspaceId,
      userId: assignee.id,
      email: assignee.email,
      role: 'Member',
      status: 'active',
      invitedBy: searcher.id,
    },
    {
      workspaceId: primaryWorkspaceId,
      userId: viewer.id,
      email: viewer.email,
      role: 'Viewer',
      status: 'active',
      invitedBy: searcher.id,
    },
  ])

  const primaryBoard = await Board.create({
    name: 'Compass Board',
    description: 'Board searchable by its name',
    workspaceId: primaryWorkspaceId,
    createdBy: searcher.id,
    position: 0,
  })
  const sharedBoard = await Board.create({
    name: 'Shared Board',
    description: '',
    workspaceId: sharedWorkspaceId,
    createdBy: workspaceOwner.id,
    position: 0,
  })
  const privateBoard = await Board.create({
    name: 'Private Searchneedle Board',
    description: '',
    workspaceId: privateWorkspaceId,
    createdBy: outsider.id,
    position: 0,
  })
  const primaryList = await List.create({
    name: 'Pipeline List',
    boardId: primaryBoard._id,
    position: 0,
  })
  const sharedList = await List.create({
    name: 'Shared List',
    boardId: sharedBoard._id,
    position: 0,
  })
  const privateList = await List.create({
    name: 'Private List',
    boardId: privateBoard._id,
    position: 0,
  })

  const titleMatch = await Card.create({
    title: 'Searchneedle Cardtitleterm',
    description: 'Details unrelated to the title search.',
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 0,
    priority: 'High',
  })
  const viewerCard = await Card.create({
    title: 'Searchneedle ViewerCard',
    description: 'Visible only to its Viewer assignee.',
    listId: primaryList._id,
    assigneeId: viewer.id,
    createdBy: searcher.id,
    position: 8,
  })
  await Card.create({
    title: 'An ordinary card',
    description: 'Descriptionneedle appears in this description.',
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 1,
  })
  await Card.create({
    title: 'Label match card',
    description: '',
    labels: ['Labelneedle'],
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 7,
  })
  await Card.create({
    title: 'Filterkey urgent card',
    description: '',
    listId: primaryList._id,
    assigneeId: assignee.id,
    createdBy: searcher.id,
    position: 2,
    priority: 'Urgent',
  })
  await Card.create({
    title: 'Filterkey low card',
    description: '',
    listId: primaryList._id,
    assigneeId: assignee.id,
    createdBy: searcher.id,
    position: 3,
    priority: 'Low',
  })
  await Card.create({
    title: 'Pagingphrase first',
    description: '',
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 4,
  })
  await Card.create({
    title: 'Pagingphrase second',
    description: '',
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 5,
  })
  await Card.create({
    title: 'Pagingphrase third',
    description: '',
    listId: primaryList._id,
    createdBy: searcher.id,
    position: 6,
  })
  const privateCard = await Card.create({
    title: 'Searchneedle Secretcard',
    description: '',
    listId: privateList._id,
    createdBy: outsider.id,
    position: 0,
  })
  await Card.create({
    title: 'Searchneedle Sharedcard',
    description: '',
    listId: sharedList._id,
    createdBy: workspaceOwner.id,
    position: 0,
  })

  const unauthenticated = await request(app).get('/api/search?q=Searchneedle')
  assert.equal(unauthenticated.status, 401)

  const titleSearch = await searcher.agent.get('/api/search?q=Cardtitleterm')
  assert.equal(titleSearch.status, 200)
  assert.match(titleSearch.headers['cache-control'], /no-store/)
  assert.deepEqual(
    titleSearch.body.results.map((result: { id: string }) => result.id),
    [titleMatch._id.toString()],
  )

  const descriptionSearch = await searcher.agent.get('/api/search?q=Descriptionneedle')
  assert.equal(descriptionSearch.status, 200)
  assert.ok(descriptionSearch.body.results[0].snippet.includes('Descriptionneedle'))
  const labelSearch = await searcher.agent.get('/api/search?q=Labelneedle')
  assert.equal(labelSearch.status, 200)
  assert.equal(labelSearch.body.results[0].title, 'Label match card')

  const viewerSearch = await viewer.agent.get(
    `/api/search?q=Searchneedle&workspaceId=${primaryWorkspaceId}`,
  )
  assert.equal(viewerSearch.status, 200)
  assert.deepEqual(
    viewerSearch.body.results.map((result: { id: string }) => result.id),
    [viewerCard._id.toString()],
  )
  const viewerAssigneeOverride = await viewer.agent.get(
    `/api/search?q=Filterkey&workspaceId=${primaryWorkspaceId}&assigneeId=${assignee.id}`,
  )
  assert.equal(viewerAssigneeOverride.status, 200)
  assert.deepEqual(viewerAssigneeOverride.body.results, [])

  const boardSearch = await searcher.agent.get('/api/search?q=Compass')
  assert.equal(boardSearch.status, 200)
  assert.ok(boardSearch.body.results.some((result: { type: string }) => result.type === 'board'))

  const listSearch = await searcher.agent.get('/api/search?q=Pipeline')
  assert.equal(listSearch.status, 200)
  assert.ok(listSearch.body.results.some((result: { type: string }) => result.type === 'list'))

  const workspaceSearch = await searcher.agent.get('/api/search?q=Orchid')
  assert.equal(workspaceSearch.status, 200)
  assert.ok(
    workspaceSearch.body.results.some((result: { type: string }) => result.type === 'workspace'),
  )

  const filteredSearch = await searcher.agent.get(
    `/api/search?q=Filterkey&workspaceId=${primaryWorkspaceId}&boardId=${primaryBoard._id}&assigneeId=${assignee.id}&priority=Urgent`,
  )
  assert.equal(filteredSearch.status, 200)
  assert.equal(filteredSearch.body.results.length, 1)
  assert.equal(filteredSearch.body.results[0].type, 'card')
  assert.equal(filteredSearch.body.results[0].title, 'Filterkey urgent card')

  const pagedSearch = await searcher.agent.get('/api/search?q=Pagingphrase&limit=2')
  assert.equal(pagedSearch.status, 200)
  assert.equal(pagedSearch.body.results.length, 2)
  assert.ok(pagedSearch.body.nextCursor)
  const nextPage = await searcher.agent.get(
    `/api/search?q=Pagingphrase&limit=2&cursor=${pagedSearch.body.nextCursor}`,
  )
  assert.equal(nextPage.status, 200)
  assert.equal(nextPage.body.results.length, 1)
  assert.equal(nextPage.body.nextCursor, null)
  assert.equal(
    new Set([
      ...pagedSearch.body.results.map((result: { id: string }) => result.id),
      ...nextPage.body.results.map((result: { id: string }) => result.id),
    ]).size,
    3,
  )
  assert.equal(
    (
      await searcher.agent.get(
        `/api/search?q=Differentphrase&limit=2&cursor=${pagedSearch.body.nextCursor}`,
      )
    ).status,
    400,
  )

  const scopedSearch = await searcher.agent.get('/api/search?q=Searchneedle')
  assert.equal(scopedSearch.status, 200)
  assert.equal(
    scopedSearch.body.results.some(
      (result: { id: string }) => result.id === privateBoard._id.toString(),
    ),
    false,
  )
  assert.equal(
    scopedSearch.body.results.some((result: { id: string }) => result.id === privateWorkspaceId),
    false,
  )
  assert.ok(
    scopedSearch.body.results.some(
      (result: { id: string }) => result.id === titleMatch._id.toString(),
    ),
  )
  const scopedFirstPage = await searcher.agent.get('/api/search?q=Searchneedle&limit=1')
  assert.equal(scopedFirstPage.status, 200)
  assert.ok(scopedFirstPage.body.nextCursor)
  const scopedNextPage = await searcher.agent.get(
    `/api/search?q=Searchneedle&limit=1&cursor=${scopedFirstPage.body.nextCursor}`,
  )
  assert.equal(scopedNextPage.status, 200)
  assert.equal(
    scopedNextPage.body.results.some(
      (result: { id: string }) => result.id === privateCard._id.toString(),
    ),
    false,
  )

  const unauthorizedWorkspace = await searcher.agent.get(
    `/api/search?q=Private&workspaceId=${privateWorkspaceId}`,
  )
  assert.equal(unauthorizedWorkspace.status, 404)
  const unauthorizedBoard = await searcher.agent.get(
    `/api/search?q=Private&boardId=${privateBoard._id}`,
  )
  assert.equal(unauthorizedBoard.status, 404)
  const unauthorizedAssignee = await searcher.agent.get(
    `/api/search?q=Searchneedle&assigneeId=${outsider.id}`,
  )
  assert.equal(unauthorizedAssignee.status, 404)

  assert.equal((await searcher.agent.get('/api/search?q=')).status, 400)
  assert.equal((await searcher.agent.get(`/api/search?q=${'x'.repeat(101)}`)).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&workspaceId=invalid')).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&boardId=invalid')).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&assigneeId=invalid')).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&priority=Critical')).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&status=Open')).status, 400)
  assert.equal((await searcher.agent.get('/api/search?q=needle&cursor=invalid')).status, 400)
  assert.equal(
    (await searcher.agent.get('/api/search?q=NoSuchSearchResult')).body.results.length,
    0,
  )
  assert.equal(
    (
      await searcher.agent.get(
        `/api/search?q=Filterkey&workspaceId=${primaryWorkspaceId}&boardId=${sharedBoard._id}&assigneeId=${assignee.id}`,
      )
    ).status,
    404,
  )
})
