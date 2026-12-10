import { access, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import { Board } from '../server/dist/models/board.model.js'
import { Card } from '../server/dist/models/card.model.js'
import { List } from '../server/dist/models/list.model.js'
import { User } from '../server/dist/models/user.model.js'
import { Workspace } from '../server/dist/models/workspace.model.js'
import { WorkspaceMember } from '../server/dist/models/workspace-member.model.js'
import { getLoadTestConfig, requireTestPassword } from './safety.mjs'

const accountCount = 50
const outputDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'data')

function toId(document) {
  return document._id.toString()
}

async function createBoardData({ workspaceId, ownerId, prefix, assigneeId = null }) {
  const board = await Board.create({
    name: `${prefix} board`,
    description: 'Isolated Phase 10 load-test fixture.',
    workspaceId,
    createdBy: ownerId,
    position: 0,
    nextListPosition: 2,
  })
  const [firstList, secondList] = await List.create([
    { name: `${prefix} first`, boardId: board._id, position: 0, nextCardPosition: 1 },
    { name: `${prefix} second`, boardId: board._id, position: 1, nextCardPosition: 0 },
  ])
  const card = await Card.create({
    title: `${prefix} seeded card`,
    description: 'A unique card belonging only to this load-test fixture.',
    listId: firstList._id,
    assigneeId,
    createdBy: ownerId,
    dueDate: null,
    priority: 'Medium',
    labels: [],
    position: 0,
    version: 1,
  })

  return {
    boardId: toId(board),
    firstListId: toId(firstList),
    secondListId: toId(secondList),
    cardId: toId(card),
  }
}

async function main() {
  const config = getLoadTestConfig()
  const password = requireTestPassword()
  const fixturePath = resolve(outputDirectory, `fixtures-${config.runId}.json`)
  await mkdir(outputDirectory, { recursive: true })
  let fixtureExists = false
  try {
    await access(fixturePath)
    fixtureExists = true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (fixtureExists) {
    throw new Error('A fixture file already exists for this run ID; no data was seeded.')
  }

  try {
    await mongoose.connect(config.mongoUri)
    const hello = await mongoose.connection.db.admin().command({ hello: 1 })
    if (typeof hello.setName !== 'string') {
      throw new Error('The local MongoDB target is not a replica-set member.')
    }

    await Promise.all([
      User.init(),
      Workspace.init(),
      WorkspaceMember.init(),
      Board.init(),
      List.init(),
      Card.init(),
    ])

    const emails = Array.from(
      { length: accountCount },
      (_, index) =>
        `phase10-${config.runId.toLowerCase()}-user-${String(index + 1).padStart(2, '0')}@invalid.example`,
    )
    if (await User.exists({ email: { $in: emails } })) {
      throw new Error('Accounts for this run ID already exist; no existing data was changed.')
    }

    const passwordHash = await bcrypt.hash(password, 12)
    const accounts = []
    for (let index = 0; index < accountCount; index += 1) {
      const email = emails[index]
      const user = await User.create({
        email,
        displayName: `Phase 10 Load User ${String(index + 1).padStart(2, '0')}`,
        passwordHash,
      })
      const prefix = `PHASE10-${config.runId}-U${String(index + 1).padStart(2, '0')}`
      const workspace = await Workspace.create({
        name: `${prefix} workspace`,
        description: 'Isolated Phase 10 load-test fixture.',
        ownerId: user._id,
        nextBoardPosition: 1,
      })
      const boardData = await createBoardData({
        workspaceId: workspace._id,
        ownerId: user._id,
        prefix,
      })
      accounts.push({
        email,
        userId: toId(user),
        workspaceId: toId(workspace),
        ...boardData,
      })
    }

    const actor = accounts[0]
    const recipient = accounts[1]
    const sharedPrefix = `PHASE10-${config.runId}-SHARED`
    const sharedWorkspace = await Workspace.create({
      name: `${sharedPrefix} workspace`,
      description: 'Isolated Phase 10 Socket.IO load-test fixture.',
      ownerId: actor.userId,
      nextBoardPosition: 1,
    })
    await WorkspaceMember.create(
      accounts.slice(1).map((account) => ({
        workspaceId: sharedWorkspace._id,
        userId: account.userId,
        email: account.email,
        role: 'Member',
        status: 'active',
        invitedBy: actor.userId,
      })),
    )
    const sharedBoardData = await createBoardData({
      workspaceId: sharedWorkspace._id,
      ownerId: actor.userId,
      prefix: sharedPrefix,
      assigneeId: recipient.userId,
    })
    const fixture = {
      runId: config.runId,
      accounts,
      shared: {
        workspaceId: toId(sharedWorkspace),
        ...sharedBoardData,
      },
    }

    await writeFile(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    })
    console.log(`Created ${accountCount} isolated test accounts and fixtures: ${fixturePath}`)
    console.log('No test data was deleted. Retain the fixture file for subsequent runs.')
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  const safeName = error instanceof Error ? error.name : 'UnknownError'
  console.error(`Load-test seeding stopped (${safeName}). No cleanup was attempted.`)
  process.exitCode = 1
})
