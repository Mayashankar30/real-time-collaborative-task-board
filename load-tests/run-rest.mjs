import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createAuthToken } from '../server/dist/auth/auth.token.js'
import { AUTH_COOKIE_NAME } from '../server/dist/auth/auth.constants.js'
import { getProfile } from './safety.mjs'
import { verifyLoadTestEnvironment } from './preflight.mjs'

const directory = dirname(fileURLToPath(import.meta.url))
const scriptPath = resolve(directory, 'rest.k6.js')
const profile = getProfile()

let preflightPassed = false
try {
  await verifyLoadTestEnvironment()
  preflightPassed = true
} catch (error) {
  const safeName = error instanceof Error ? error.name : 'UnknownError'
  console.error(`REST load test blocked by preflight (${safeName}).`)
  process.exitCode = 1
}

if (preflightPassed) {
  const fixturePath = resolve(directory, 'data', `fixtures-${process.env.LOAD_TEST_RUN_ID}.json`)
  const { readFile } = await import('node:fs/promises')
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'))
  const sessionTokens = await Promise.all(
    fixture.accounts.map((account) => createAuthToken(account.userId)),
  )
  const mutationIds = fixture.accounts.map(() => randomUUID())
  const allowedVariables = [
    'LOAD_TEST_CONFIRM_ISOLATED',
    'LOAD_TEST_RUN_ID',
    'LOAD_TEST_API_URL',
    'LOAD_TEST_ORIGIN',
  ]
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        allowedVariables.includes(name) ||
        ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP'].includes(name),
    ),
  )
  env.LOAD_TEST_PROFILE = profile
  env.LOAD_TEST_SESSION_TOKENS = JSON.stringify(sessionTokens)
  env.LOAD_TEST_SESSION_COOKIE_NAME = AUTH_COOKIE_NAME
  env.LOAD_TEST_MUTATION_IDS = JSON.stringify(mutationIds)
  env.LOAD_TEST_EXECUTION_ID = randomUUID()

  const result = spawnSync(
    'k6',
    ['run', '--include-system-env-vars', '-e', `LOAD_TEST_PROFILE=${profile}`, scriptPath],
    { cwd: directory, env, stdio: 'inherit' },
  )
  if (result.error) {
    console.error('k6 could not be started. Install k6 and ensure it is available on PATH.')
    process.exitCode = 1
  } else {
    process.exitCode = result.status ?? 1
  }
}
