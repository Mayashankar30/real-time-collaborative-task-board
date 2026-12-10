import http from 'k6/http'
import { check, sleep } from 'k6'
import { Counter } from 'k6/metrics'

const profileStages = {
  smoke: [
    { duration: '10s', target: 1 },
    { duration: '15s', target: 5 },
    { duration: '5s', target: 0 },
  ],
  normal: [
    { duration: '20s', target: 10 },
    { duration: '30s', target: 25 },
    { duration: '60s', target: 25 },
    { duration: '10s', target: 0 },
  ],
  target: [
    { duration: '15s', target: 10 },
    { duration: '15s', target: 25 },
    { duration: '30s', target: 50 },
    { duration: '60s', target: 50 },
    { duration: '15s', target: 0 },
  ],
}

const profile = __ENV.LOAD_TEST_PROFILE || 'smoke'
if (!profileStages[profile]) {
  throw new Error('Unsupported load profile.')
}
if (__ENV.LOAD_TEST_CONFIRM_ISOLATED !== 'YES') {
  throw new Error('Run the isolated database and API preflight before k6.')
}

const runId = __ENV.LOAD_TEST_RUN_ID
const baseUrl = __ENV.LOAD_TEST_API_URL
const origin = __ENV.LOAD_TEST_ORIGIN
const sessionTokens = JSON.parse(__ENV.LOAD_TEST_SESSION_TOKENS || '[]')
const mutationIds = JSON.parse(__ENV.LOAD_TEST_MUTATION_IDS || '[]')
const sessionCookieName = __ENV.LOAD_TEST_SESSION_COOKIE_NAME
const executionId = __ENV.LOAD_TEST_EXECUTION_ID
if (
  !runId ||
  !baseUrl ||
  !origin ||
  !sessionCookieName ||
  !executionId ||
  sessionTokens.length !== 50 ||
  mutationIds.length !== 50
) {
  throw new Error('Required load-test settings are missing.')
}

const fixture = JSON.parse(open(`./data/fixtures-${runId}.json`))
if (fixture.runId !== runId || fixture.accounts.length !== 50) {
  throw new Error('Fixture data does not match the selected run.')
}

const successfulOperations = new Counter('load_test_successful_operations')
const failedOperations = new Counter('load_test_failed_operations')

export const options = {
  stages: profileStages[profile],
  thresholds: {
    'http_req_duration{kind:read}': ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
}

const headers = {
  'content-type': 'application/json',
  Origin: origin,
}
let sessionEstablished = false
let createdCardId = ''
let currentCardVersion = 0

function expectStatus(response, operation, status) {
  const passed = check(response, {
    [`${operation} returned ${status}`]: (result) => result.status === status,
  })
  if (passed) {
    successfulOperations.add(1, { operation })
  } else {
    failedOperations.add(1, { operation })
  }
  return passed
}

function responseJson(response) {
  return response.json()
}

export default function () {
  try {
    const account = fixture.accounts[__VU - 1]
    const token = sessionTokens[__VU - 1]
    if (!account || !token) {
      failedOperations.add(1, { operation: 'fixture' })
      return
    }

    if (!sessionEstablished) {
      http.cookieJar().set(baseUrl, sessionCookieName, token, { path: '/' })
      sessionEstablished = true
    }

    const session = http.get(`${baseUrl}/api/auth/me`, {
      headers,
      tags: { kind: 'read' },
    })
    if (!expectStatus(session, 'session', 200)) return
    const sessionUserMatches = responseJson(session).user?.id === account.userId
    check(session, { 'session belongs to the VU account': () => sessionUserMatches })
    if (!sessionUserMatches) {
      failedOperations.add(1, { operation: 'session-user' })
      return
    }

    const workspaces = http.get(`${baseUrl}/api/workspaces`, {
      headers,
      tags: { kind: 'read' },
    })
    if (!expectStatus(workspaces, 'workspace-list', 200)) return
    const workspacePresent = responseJson(workspaces).workspaces.some(
      (workspace) => workspace.id === account.workspaceId,
    )
    check(workspaces, { 'fixture workspace is listed': () => workspacePresent })
    if (!workspacePresent) {
      failedOperations.add(1, { operation: 'workspace-fixture' })
      return
    }

    const boardsUrl = `${baseUrl}/api/workspaces/${account.workspaceId}/boards`
    const boards = http.get(boardsUrl, { headers, tags: { kind: 'read' } })
    if (!expectStatus(boards, 'board-list', 200)) return
    const boardPresent = responseJson(boards).boards.some((board) => board.id === account.boardId)
    check(boards, { 'fixture board is listed': () => boardPresent })
    if (!boardPresent) {
      failedOperations.add(1, { operation: 'board-fixture' })
      return
    }

    const boardUrl = `${boardsUrl}/${account.boardId}`
    const board = http.get(boardUrl, { headers, tags: { kind: 'read' } })
    if (!expectStatus(board, 'board-detail', 200)) return
    const boardData = responseJson(board).board
    const listsPresent = boardData.lists.some(
      (list) => list.id === account.firstListId || list.id === account.secondListId,
    )
    if (!listsPresent) {
      check(board, { 'fixture lists are present': () => false })
      failedOperations.add(1, { operation: 'list-fixture' })
      return
    }
    const seededCardPresent = boardData.lists.some((list) =>
      list.cards.some((card) => card.id === account.cardId),
    )
    check(board, { 'seeded card is present': () => seededCardPresent })
    if (!seededCardPresent) {
      failedOperations.add(1, { operation: 'card-fixture' })
      return
    }

    if (!createdCardId) {
      const createPayload = JSON.stringify({
        title: `PHASE10-${runId}-${executionId}-VU${__VU} load card`,
        description: 'Created by the isolated REST load test.',
        priority: 'Medium',
        labels: [],
        clientMutationId: mutationIds[__VU - 1],
      })
      const createResponse = http.post(
        `${boardUrl}/lists/${account.firstListId}/cards`,
        createPayload,
        { headers, tags: { kind: 'write' } },
      )
      if (!expectStatus(createResponse, 'card-create', 201)) return
      const created = responseJson(createResponse).card
      if (!created?.id || !Number.isInteger(created.version)) {
        check(createResponse, { 'created card has an ID and version': () => false })
        failedOperations.add(1, { operation: 'card-create-shape' })
        return
      }
      check(createResponse, { 'created card has an ID and version': () => true })
      createdCardId = created.id
      currentCardVersion = created.version

      const replayResponse = http.post(
        `${boardUrl}/lists/${account.firstListId}/cards`,
        createPayload,
        { headers, tags: { kind: 'write' } },
      )
      if (!expectStatus(replayResponse, 'card-create-replay', 201)) return
      const replayed = responseJson(replayResponse).card
      const sameCard = replayed?.id === createdCardId
      check(replayResponse, { 'replayed create returns the same card': () => sameCard })
      if (!sameCard) {
        failedOperations.add(1, { operation: 'card-create-duplicate' })
        return
      }
    }

    const updateResponse = http.patch(
      `${boardsUrl}/${account.boardId}/cards/${createdCardId}`,
      JSON.stringify({
        expectedVersion: currentCardVersion,
        title: `PHASE10-${runId}-VU${__VU}-iteration-${__ITER}`,
        description: 'Updated by the isolated REST load test.',
        priority: __ITER % 2 === 0 ? 'Medium' : 'High',
      }),
      { headers, tags: { kind: 'write' } },
    )
    if (!expectStatus(updateResponse, 'card-update', 200)) return
    const updated = responseJson(updateResponse).card
    if (!Number.isInteger(updated?.version) || updated.version <= currentCardVersion) {
      check(updateResponse, { 'updated card version increased': () => false })
      failedOperations.add(1, { operation: 'card-update-version' })
      return
    }
    check(updateResponse, { 'updated card version increased': () => true })
    currentCardVersion = updated.version

    const destinationListId = __ITER % 2 === 0 ? account.secondListId : account.firstListId
    const moveResponse = http.patch(
      `${boardsUrl}/${account.boardId}/cards/${createdCardId}/move`,
      JSON.stringify({
        expectedVersion: currentCardVersion,
        listId: destinationListId,
        position: 0,
      }),
      { headers, tags: { kind: 'write' } },
    )
    if (!expectStatus(moveResponse, 'card-move', 200)) return
    const moved = responseJson(moveResponse).card
    if (!Number.isInteger(moved?.version) || moved.version <= currentCardVersion) {
      check(moveResponse, { 'moved card version increased': () => false })
      failedOperations.add(1, { operation: 'card-move-version' })
      return
    }
    check(moveResponse, { 'moved card version increased': () => true })
    currentCardVersion = moved.version
  } finally {
    sleep(1)
  }
}
