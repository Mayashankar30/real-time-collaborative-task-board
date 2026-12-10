import assert from 'node:assert/strict'
import test from 'node:test'
import { getLoadTestConfig } from './safety.mjs'

const validEnvironment = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/syncboard_loadtest_unit',
  LOAD_TEST_DB_NAME: 'syncboard_loadtest_unit',
  LOAD_TEST_RUN_ID: 'phase10-unit',
  LOAD_TEST_CONFIRM_ISOLATED: 'YES',
  LOAD_TEST_API_URL: 'http://127.0.0.1:3010',
  LOAD_TEST_ORIGIN: 'http://localhost:5173',
  NODE_ENV: 'development',
}

test('accepts a confirmed local load-test replica-set database configuration', () => {
  assert.equal(getLoadTestConfig(validEnvironment).databaseName, 'syncboard_loadtest_unit')
})

test('rejects the regular application database', () => {
  assert.throws(
    () =>
      getLoadTestConfig({
        ...validEnvironment,
        MONGODB_URI: 'mongodb://127.0.0.1:27017/syncboard',
        LOAD_TEST_DB_NAME: 'syncboard',
      }),
    /local MongoDB database named syncboard_loadtest/,
  )
})

test('rejects remote databases and production mode', () => {
  assert.throws(
    () =>
      getLoadTestConfig({
        ...validEnvironment,
        MONGODB_URI: 'mongodb://database.example:27017/syncboard_loadtest_unit',
      }),
    /local MongoDB database named syncboard_loadtest/,
  )
  assert.throws(
    () => getLoadTestConfig({ ...validEnvironment, NODE_ENV: 'production' }),
    /blocked when NODE_ENV is production/,
  )
})

test('requires explicit isolation confirmation', () => {
  assert.throws(
    () =>
      getLoadTestConfig({
        ...validEnvironment,
        LOAD_TEST_CONFIRM_ISOLATED: 'NO',
      }),
    /LOAD_TEST_CONFIRM_ISOLATED=YES/,
  )
})
