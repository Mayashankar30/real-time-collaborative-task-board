const localHosts = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function getLoadTestConfig(environment = process.env) {
  const required = [
    'MONGODB_URI',
    'LOAD_TEST_DB_NAME',
    'LOAD_TEST_RUN_ID',
    'LOAD_TEST_CONFIRM_ISOLATED',
    'LOAD_TEST_API_URL',
    'LOAD_TEST_ORIGIN',
  ]
  const missing = required.filter((name) => !environment[name])
  if (missing.length) {
    throw new Error(`Missing load-test configuration: ${missing.join(', ')}`)
  }
  if (environment.LOAD_TEST_CONFIRM_ISOLATED !== 'YES') {
    throw new Error('Set LOAD_TEST_CONFIRM_ISOLATED=YES only after verifying the test database.')
  }
  if (environment.NODE_ENV === 'production') {
    throw new Error('Load testing is blocked when NODE_ENV is production.')
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(environment.LOAD_TEST_RUN_ID)) {
    throw new Error('LOAD_TEST_RUN_ID must be 2-40 letters, numbers, underscores, or hyphens.')
  }

  let mongoUrl
  let apiUrl
  let originUrl
  try {
    mongoUrl = new URL(environment.MONGODB_URI)
    apiUrl = new URL(environment.LOAD_TEST_API_URL)
    originUrl = new URL(environment.LOAD_TEST_ORIGIN)
  } catch {
    throw new Error('A load-test URL is invalid.')
  }

  const databaseName = decodeURIComponent(mongoUrl.pathname.replace(/^\/+/, ''))
  if (
    mongoUrl.protocol !== 'mongodb:' ||
    !localHosts.has(mongoUrl.hostname) ||
    databaseName !== environment.LOAD_TEST_DB_NAME ||
    !databaseName.startsWith('syncboard_loadtest_')
  ) {
    throw new Error(
      'Only a local MongoDB database named syncboard_loadtest_* is allowed for load tests.',
    )
  }
  if (
    apiUrl.protocol !== 'http:' ||
    !localHosts.has(apiUrl.hostname) ||
    apiUrl.username ||
    apiUrl.password
  ) {
    throw new Error('LOAD_TEST_API_URL must target a local HTTP server without URL credentials.')
  }
  if (
    !['http:', 'https:'].includes(originUrl.protocol) ||
    !localHosts.has(originUrl.hostname) ||
    originUrl.username ||
    originUrl.password
  ) {
    throw new Error('LOAD_TEST_ORIGIN must be a local browser origin.')
  }

  return {
    mongoUri: environment.MONGODB_URI,
    databaseName,
    runId: environment.LOAD_TEST_RUN_ID,
    apiUrl: apiUrl.origin,
    origin: originUrl.origin,
  }
}

export function requireTestPassword(environment = process.env) {
  const password = environment.LOAD_TEST_PASSWORD
  if (typeof password !== 'string' || password.length < 16) {
    throw new Error('Set LOAD_TEST_PASSWORD to a test-only password of at least 16 characters.')
  }
  return password
}

export function getProfile(environment = process.env) {
  const profile = environment.LOAD_TEST_PROFILE || 'smoke'
  if (!['smoke', 'normal', 'target'].includes(profile)) {
    throw new Error('LOAD_TEST_PROFILE must be smoke, normal, or target.')
  }
  return profile
}
