import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { io } from 'socket.io-client'
import { createAuthToken } from '../server/dist/auth/auth.token.js'
import { AUTH_COOKIE_NAME } from '../server/dist/auth/auth.constants.js'
import { getLoadTestConfig, getProfile, requireTestPassword } from './safety.mjs'
import { verifyLoadTestEnvironment } from './preflight.mjs'

const directory = dirname(fileURLToPath(import.meta.url))
const profileUsers = { smoke: 5, normal: 25, target: 50 }

function percentile(samples, percentage) {
  if (!samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  return Number(sorted[Math.ceil((percentage / 100) * sorted.length) - 1].toFixed(2))
}

function summarize(samples) {
  if (!samples.length) return { count: 0, averageMs: null, p95Ms: null, maxMs: null }
  return {
    count: samples.length,
    averageMs: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(2)),
    p95Ms: percentile(samples, 95),
    maxMs: Number(Math.max(...samples).toFixed(2)),
  }
}

function waitForConnection(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timed out.')), 10000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve()
    })
    socket.once('connect_error', () => {
      clearTimeout(timer)
      reject(new Error('Socket connection failed.'))
    })
    socket.connect()
  })
}

function emitWithAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    socket.timeout(10000).emit(event, payload, (error, acknowledgement) => {
      if (error || acknowledgement?.ok !== true) {
        reject(new Error(`${event} was not authorized.`))
        return
      }
      resolve(acknowledgement)
    })
  })
}

async function createSessionCookie(account) {
  const token = await createAuthToken(account.userId)
  return `${AUTH_COOKIE_NAME}=${token}`
}

async function mapLimit(items, limit, operation) {
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      await operation(items[index], index)
    }
  })
  await Promise.all(workers)
}

function waitUntil(predicate, timeoutMs) {
  const started = Date.now()
  return new Promise((resolve) => {
    const interval = setInterval(() => {
      if (predicate() || Date.now() - started >= timeoutMs) {
        clearInterval(interval)
        resolve()
      }
    }, 20)
  })
}

async function main() {
  await verifyLoadTestEnvironment()
  const config = getLoadTestConfig()
  const profile = getProfile()
  const userCount = profileUsers[profile]
  requireTestPassword()
  const fixturePath = resolve(directory, 'data', `fixtures-${config.runId}.json`)
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'))
  const accounts = fixture.accounts.slice(0, userCount)
  const authenticatedAccounts = []
  let connectionsSucceeded = 0
  let workspaceJoins = 0
  let boardJoins = 0
  let reconnectAttempts = 0
  let reconnectSuccesses = 0
  let cardEventCount = 0
  let activityEventCount = 0
  let intendedNotificationCount = 0
  let notificationLeaks = 0
  const cardLatency = []
  const activityLatency = []
  const sockets = []
  let scenarioError = null

  await mapLimit(accounts, 5, async (account) => {
    const cookie = await createSessionCookie(account)
    authenticatedAccounts.push(cookie ? { account, cookie } : null)
  })
  const validAccounts = authenticatedAccounts.filter(Boolean)

  try {
    await Promise.all(
      validAccounts.map(async ({ account, cookie }) => {
        const socket = io(config.apiUrl, {
          autoConnect: false,
          reconnection: false,
          timeout: 10000,
          extraHeaders: { Cookie: cookie, Origin: config.origin },
        })
        try {
          await waitForConnection(socket)
          connectionsSucceeded += 1
          sockets.push({ account, socket })
        } catch {
          socket.disconnect()
        }
      }),
    )

    await Promise.all(
      sockets.map(async ({ socket }) => {
        try {
          await emitWithAck(socket, 'workspace:join', {
            workspaceId: fixture.shared.workspaceId,
          })
          workspaceJoins += 1
          await emitWithAck(socket, 'board:join', {
            workspaceId: fixture.shared.workspaceId,
            boardId: fixture.shared.boardId,
          })
          boardJoins += 1
        } catch {
          return
        }
      }),
    )

    const actor = fixture.accounts[0]
    const actorSession = await createSessionCookie(actor)
    if (!sockets.some(({ account }) => account.userId === actor.userId)) {
      throw new Error('The authenticated event actor is not connected.')
    }
    const boardResponse = await fetch(
      `${config.apiUrl}/api/workspaces/${fixture.shared.workspaceId}/boards/${fixture.shared.boardId}`,
      { headers: { cookie: actorSession, origin: config.origin } },
    )
    if (!boardResponse.ok) {
      throw new Error('The shared board could not be loaded by its authorized actor.')
    }
    const board = (await boardResponse.json()).board
    const card = board.lists
      .flatMap((list) => list.cards)
      .find((item) => item.id === fixture.shared.cardId)
    if (!card || !Number.isInteger(card.version)) {
      throw new Error('The shared seeded card is unavailable.')
    }

    const eventStartedAt = performance.now()
    for (const { account, socket } of sockets) {
      socket.on('card:updated', (event) => {
        if (event.entityId === fixture.shared.cardId) {
          cardEventCount += 1
          cardLatency.push(performance.now() - eventStartedAt)
        }
      })
      socket.on('activity:created', (event) => {
        if (event.targetId === fixture.shared.cardId) {
          activityEventCount += 1
          activityLatency.push(performance.now() - eventStartedAt)
        }
      })
      socket.on('notification:created', (event) => {
        if (event.notification?.relatedEntityId === fixture.shared.cardId) {
          if (account.userId === fixture.accounts[1].userId) {
            intendedNotificationCount += 1
          } else {
            notificationLeaks += 1
          }
        }
      })
    }

    const updateResponse = await fetch(
      `${config.apiUrl}/api/workspaces/${fixture.shared.workspaceId}/boards/${fixture.shared.boardId}/cards/${fixture.shared.cardId}`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: actorSession,
          origin: config.origin,
        },
        body: JSON.stringify({
          expectedVersion: card.version,
          title: `PHASE10-${config.runId}-socket-update-${Date.now()}`,
        }),
      },
    )
    if (!updateResponse.ok) {
      throw new Error('The authorized card update request failed.')
    }
    await waitUntil(
      () =>
        cardEventCount >= sockets.length &&
        activityEventCount >= sockets.length &&
        intendedNotificationCount >= 1,
      10000,
    )
    await new Promise((resolve) => setTimeout(resolve, 250))

    const reconnecting = sockets.filter((_, index) => index % 2 === 0)
    reconnectAttempts = reconnecting.length
    for (const { socket } of reconnecting) {
      socket.disconnect()
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    for (const { socket } of reconnecting) {
      try {
        await waitForConnection(socket)
        await emitWithAck(socket, 'workspace:join', {
          workspaceId: fixture.shared.workspaceId,
        })
        await emitWithAck(socket, 'board:join', {
          workspaceId: fixture.shared.workspaceId,
          boardId: fixture.shared.boardId,
        })
        reconnectSuccesses += 1
      } catch {
        continue
      }
    }
  } catch (error) {
    scenarioError = error instanceof Error ? error.name : 'UnknownError'
  } finally {
    for (const { socket } of sockets) socket.disconnect()
  }

  const result = {
    profile,
    requestedAuthenticatedUsers: userCount,
    authenticatedUsers: validAccounts.length,
    socketConnections: {
      attempted: validAccounts.length,
      succeeded: connectionsSucceeded,
      successRatePercent: Number(((connectionsSucceeded / userCount) * 100).toFixed(2)),
    },
    authorizedRoomJoins: { workspace: workspaceJoins, board: boardJoins },
    eventDelivery: {
      cardUpdated: {
        expected: sockets.length,
        received: cardEventCount,
        latency: summarize(cardLatency),
      },
      activityCreated: {
        expected: sockets.length,
        received: activityEventCount,
        latency: summarize(activityLatency),
      },
      privateNotification: {
        expected: 1,
        received: intendedNotificationCount,
        leaked: notificationLeaks,
      },
    },
    reconnections: {
      attempted: reconnectAttempts,
      succeeded: reconnectSuccesses,
      successRatePercent: reconnectAttempts
        ? Number(((reconnectSuccesses / reconnectAttempts) * 100).toFixed(2))
        : 0,
    },
    scenarioError,
  }
  console.log(JSON.stringify(result, null, 2))

  if (
    scenarioError ||
    validAccounts.length !== userCount ||
    connectionsSucceeded !== userCount ||
    workspaceJoins !== userCount ||
    boardJoins !== userCount ||
    cardEventCount < userCount ||
    activityEventCount < userCount ||
    intendedNotificationCount !== 1 ||
    notificationLeaks !== 0 ||
    reconnectSuccesses !== reconnectAttempts
  ) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  const safeName = error instanceof Error ? error.name : 'UnknownError'
  console.error(`Socket load test failed (${safeName}); sensitive values were not logged.`)
  process.exitCode = 1
})
