import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import mongoose from 'mongoose'
import { getLoadTestConfig, requireTestPassword } from './safety.mjs'

const directory = dirname(fileURLToPath(import.meta.url))

async function verifyDatabase(config) {
  await mongoose.connect(config.mongoUri)
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 })
    if (typeof hello.setName !== 'string') {
      throw new Error('The target MongoDB server is not a replica-set member.')
    }
  } finally {
    await mongoose.disconnect()
  }
}

async function readFixtures(config) {
  const fixturePath = resolve(directory, 'data', `fixtures-${config.runId}.json`)
  const contents = await readFile(fixturePath, 'utf8')
  const fixture = JSON.parse(contents)
  if (
    fixture.runId !== config.runId ||
    !Array.isArray(fixture.accounts) ||
    fixture.accounts.length !== 50 ||
    !fixture.shared
  ) {
    throw new Error('Fixture data does not match the selected run ID.')
  }
  return fixture
}

async function verifyApplication(config, fixture) {
  const password = requireTestPassword()
  const account = fixture.accounts[0]
  const loginResponse = await fetch(`${config.apiUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: config.origin,
    },
    body: JSON.stringify({ email: account.email, password }),
  })
  if (!loginResponse.ok) {
    throw new Error('The local API did not authenticate the isolated test account.')
  }

  const setCookies = loginResponse.headers.getSetCookie()
  const cookie = setCookies.map((value) => value.split(';', 1)[0]).join('; ')
  if (!cookie) {
    throw new Error('The local API did not set its HTTP-only session cookie.')
  }
  const sessionResponse = await fetch(`${config.apiUrl}/api/auth/me`, {
    headers: { cookie, origin: config.origin },
  })
  if (!sessionResponse.ok) {
    throw new Error('The authenticated session check failed.')
  }
  const session = await sessionResponse.json()
  if (session.user?.id !== account.userId) {
    throw new Error('The local API is not using the database containing these test fixtures.')
  }
}

export async function verifyLoadTestEnvironment({ databaseOnly = false } = {}) {
  const config = getLoadTestConfig()
  if (databaseOnly) {
    await verifyDatabase(config)
    console.log(`Verified local replica-set database: ${config.databaseName}`)
    return
  }

  const fixture = await readFixtures(config)
  await verifyDatabase(config)
  await verifyApplication(config, fixture)
  console.log('Verified local replica-set database and authenticated API fixture.')
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const databaseOnly = process.argv.includes('--database-only')
  verifyLoadTestEnvironment({ databaseOnly }).catch((error) => {
    const safeName = error instanceof Error ? error.name : 'UnknownError'
    console.error(`Load-test preflight failed (${safeName}); no load traffic was sent.`)
    process.exitCode = 1
  })
}
