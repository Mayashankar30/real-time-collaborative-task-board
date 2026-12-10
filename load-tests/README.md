# SyncBoard load tests

This directory contains an opt-in REST and Socket.IO load test for a local,
isolated SyncBoard environment. The REST test uses k6; the Socket.IO test uses
the existing `socket.io-client` development dependency. No load-testing
packages are added to the application's runtime dependencies.

## Safety requirements

- Never point these scripts at production, a shared development database, or
  real user accounts.
- Use a local MongoDB **replica set** with a database name beginning
  `syncboard_loadtest_`. The application requires transactions for some
  board/card operations. These scripts do not configure MongoDB or change its
  topology.
- The scripts reject non-local MongoDB hosts, non-test database names,
  production `NODE_ENV`, and missing explicit isolation confirmation.
- No cleanup/reset operation is provided. Seeded users, workspaces, boards,
  lists, and cards remain in the isolated test database.
- If seeding fails after inserting some records, they are intentionally not
  rolled back or deleted. The script refuses to reuse a run ID with an existing
  fixture account; inspect the isolated database and choose a new run ID.
- Do not commit `load-tests/.env` or generated files under `load-tests/data/`.
- Set a unique `LOAD_TEST_RUN_ID` for each seed operation. A run ID with an
  existing fixture file or test accounts is refused rather than overwritten.
- The REST runner performs a read-only database and authenticated API preflight
  before starting k6. The Socket.IO runner does the same.

The current workspace's `server/.env` points to the database named `syncboard`,
not an isolated load-test database. Do **not** use it to seed or run these
scenarios.

## Prerequisites and configuration

1. Use Node.js `>=22.13`, install workspace dependencies, and build the server:

   ```powershell
   npm install
   npm run build --workspace @syncboard/server
   ```

2. Install k6 separately for the REST scenarios. It is not an npm dependency.
   The Socket.IO scenario only needs the existing server workspace
   `socket.io-client` dependency.

3. Copy and edit the sample configuration:

   ```powershell
   Copy-Item load-tests\.env.example load-tests\.env
   ```

   Configure a dedicated local replica-set URI and matching database name,
   replace the test-only JWT signing secret, choose a unique run ID, and set a
   test-only password of at least 16 characters. Keep
   `LOAD_TEST_CONFIRM_ISOLATED=NO` until you have independently verified the
   local database. Then set it to `YES`.

   The server environment names (`MONGODB_URI`, `JWT_SECRET`, `NODE_ENV`,
   `PORT`, `CORS_ORIGIN`, and `CLIENT_URL`) follow the application
   configuration. `LOAD_TEST_*` variables are specific to these scripts.

4. Verify the database before seeding:

   ```powershell
   node --env-file=load-tests/.env load-tests/preflight.mjs --database-only
   ```

   This checks the local database name and replica-set topology without writing
   data. It refuses to continue when the configured target is not a local
   `syncboard_loadtest_*` database.

5. Seed the 50 dedicated accounts and isolated fixtures:

   ```powershell
   node --env-file=load-tests/.env load-tests/seed.mjs
   ```

   This creates one private workspace, board, two lists, and seed card per
   account, plus a shared workspace/board/card for Socket.IO authorization,
   activity, card-update, and private-notification checks. Password hashes are
   stored by the application’s existing bcrypt dependency. The password and
   MongoDB URI are never printed. Fixture files contain test account emails and
   IDs only; they are git-ignored.

6. In a separate PowerShell terminal, start the API with the test-only
   environment. The helper loads values without displaying them:

   ```powershell
   . .\load-tests\load-test-env.ps1
   npm run dev:server
   ```

   Keep this API process pointed at the same isolated database and test-only
   JWT secret. Do not start the regular app against `server/.env` for this
   test.

7. Verify that the running API authenticates a seeded fixture from the same
   database:

   ```powershell
   node --env-file=load-tests/.env load-tests/preflight.mjs
   ```

   This performs one local login and `/api/auth/me` session check, then confirms
   the authenticated user ID matches the fixture. The password and cookie are
   not printed.

The application limits login to 10 requests per IP per 15 minutes. To preserve
that existing protection, this setup performs an actual login during preflight,
then creates in-memory test session cookies using the server's existing JWT
signing helper for the remaining VUs. Those cookies are accepted
by the normal authentication middleware and are never written to fixtures or
logs. The REST test measures authenticated session validation, not login
throughput.

## Profiles

The REST profile ramps through the configured concurrent-user levels:

| Profile  | Peak virtual users | Shape                                   |
| -------- | -----------------: | --------------------------------------- |
| `smoke`  |                  5 | Brief ramp to 1, then 5 users           |
| `normal` |                 25 | Ramp through 10 to 25, then hold        |
| `target` |                 50 | Ramp through 10 and 25 to 50, then hold |

No stress profile is included or started automatically. Each VU uses its own
test account and workspace/card. Card creates use unique per-execution
idempotency IDs and replay each create once to check duplicate prevention; card
updates and moves send the latest expected version. Each REST execution can
add up to 50 identifiable cards to the isolated database. No cleanup is
performed.

Run REST (the runner filters the environment passed to k6 so MongoDB and JWT
secrets are not forwarded):

```powershell
$env:LOAD_TEST_PROFILE = 'smoke'
node --env-file=load-tests/.env load-tests/run-rest.mjs
```

Set `LOAD_TEST_PROFILE` to `normal` or `target` for the other profiles. The k6
summary reports request count, success/failure rate, average, median, p90, p95,
maximum response time, and request rate. The script enforces the read p95 under
500 ms and overall HTTP error rate below 1% targets; failures remain visible in
the result.

Run authenticated Socket.IO scenarios with the same profile setting:

```powershell
$env:LOAD_TEST_PROFILE = 'smoke'
node --env-file=load-tests/.env load-tests/socket-load.mjs
```

The Socket.IO test uses the same server-signed test sessions, presents each
HTTP-only session cookie to the socket handshake, and joins only the authorized
shared workspace and board rooms. It reports authenticated connection success,
authorized room joins, card/activity event delivery and trigger-to-event
latency, private notification delivery/leaks, and reconnect success. It returns
a failing exit code if expected connections, events, or authorization checks
do not succeed.

## Tested endpoints and mutations

REST uses the existing routes:

- `POST /api/auth/login`
- `GET /api/auth/me`
- `GET /api/workspaces`
- `GET /api/workspaces/:workspaceId/boards`
- `GET /api/workspaces/:workspaceId/boards/:boardId`
- `POST /api/workspaces/:workspaceId/boards/:boardId/lists/:listId/cards`
- `PATCH /api/workspaces/:workspaceId/boards/:boardId/cards/:cardId`
- `PATCH /api/workspaces/:workspaceId/boards/:boardId/cards/:cardId/move`

Socket.IO authenticates using the HTTP-only session cookie and uses
`workspace:join`, `board:join`, `card:updated`, `activity:created`, and
`notification:created`. A card update is initiated by the shared-workspace
owner; the private notification is expected only by the assigned test account.

## Reporting and limitations

Save the complete console output from each profile with its unique run ID and
environment details. Do not include passwords, MongoDB URIs, cookies, or JWT
secrets in a report. `REPORT.md` records the current setup status; update a
separate copy with actual measurements after running against the isolated
environment.

These scripts do not simulate browser rendering, IndexedDB/offline behavior, or
external email delivery. Socket event latency is measured end-to-end from the
API mutation start to client event receipt, not as a server-internal timestamp.
Performance depends on the local machine and MongoDB replica-set resources;
results from a local machine are not a production-capacity guarantee.
