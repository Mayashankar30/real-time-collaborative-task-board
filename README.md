# live link 
https://syncboard-client-ma0h.onrender.com/login
# SyncBoard

SyncBoard is a collaborative task management platform with cookie-based
authentication, workspace role-based access control, and collaborative boards
for planning work.

## Technology stack

- Frontend: React, TypeScript, Vite, and React Router
- Backend: Node.js, Express, TypeScript, and Socket.IO
- Database: MongoDB with Mongoose (MongoDB Atlas in production)
- Authentication: JWTs in HTTP-only cookies
- Offline support: IndexedDB, a service worker, and queued card operations
- Deployment: Vercel (frontend) and Render (backend)

## Requirements

- Node.js 22.13 or newer
- npm 10 or newer
- MongoDB 7.0 or newer, or a MongoDB Atlas cluster


##**Architecture**  

-                  ┌──────────────────────────┐
                 │         USERS            │
                 │                          │
                 │  Owner | Admin | Member   │
                 │          Viewer          │
                 └────────────┬─────────────┘
                              │
                              ▼
                 ┌──────────────────────────┐
                 │      REACT FRONTEND      │
                 │                          │
                 │ React + TypeScript       │
                 │ Vite + Tailwind CSS      │
                 │ Zustand + React Router   │
                 │                          │
                 │ Dashboard                │
                 │ Workspace Management    │
                 │ Boards, Lists & Cards    │
                 │ Authentication           │
                 └────────────┬─────────────┘
                              │
                  ┌───────────┴───────────┐
                  │                       │
                  ▼                       ▼
          ┌───────────────┐      ┌────────────────┐
          │ REST API      │      │ Socket.IO      │
          │ HTTP Requests │      │ Real-Time      │
          │               │      │ Communication  │
          └───────┬───────┘      └────────┬───────┘
                  │                       │
                  └───────────┬───────────┘
                              │
                              ▼
                 ┌──────────────────────────┐
                 │     NODE.JS BACKEND      │
                 │                          │
                 │       Express.js         │
                 │                          │
                 │ Authentication           │
                 │ Authorization / RBAC     │
                 │ Workspace Services      │
                 │ Board & Card Services   │
                 │ Activity & Notifications │
                 │ Conflict Resolution      │
                 │ Validation & Middleware │
                 └────────────┬─────────────┘
                              │
                              ▼
                 ┌──────────────────────────┐
                 │      MONGOOSE ORM        │
                 │                          │
                 │ Models & Schemas         │
                 │ Database Operations      │
                 │ Indexes & Transactions   │
                 └────────────┬─────────────┘
                              │
                              ▼
                 ┌──────────────────────────┐
                 │       MONGODB            │
                 │                          │
                 │ Users                    │
                 │ Workspaces               │
                 │ Workspace Members        │
                 │ Invitations              │
                 │ Boards                   │
                 │ Lists                    │
                 │ Cards                    │
                 │ Comments                 │
                 │ Activities               │
                 │ Notifications            │
                 │ Board Events             │
                 └──────────────────────────┘


          ┌─────────────────────────────────┐
          │        OFFLINE SYSTEM           │
          │                                 │
          │ IndexedDB                       │
          │ Pending Operation Queue         │
          │ Local Cache                     │
          │ Reconnection & Synchronization  │
          └─────────────────────────────────┘

## Getting started

```bash
npm install
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
npm run dev
```

The client runs at <http://localhost:5173> and the API at
<http://localhost:3001>. The API health check is available at
<http://localhost:3001/health>; MongoDB readiness is checked at
<http://localhost:3001/health/database>.

To open the development client from another device on the same trusted network,
use the development machine's LAN address (for example,
`http://192.168.1.10:5173`) instead of `localhost`. Set `CLIENT_URL` in
`server/.env` to that same origin, restart the API, and send a new invitation.
The Vite development server listens on network interfaces;
allow port 5173 through the host firewall only for a trusted network. Use a
deployed HTTPS frontend domain for `CLIENT_URL` when recipients are outside
the LAN or in production.

The API connects to MongoDB before it starts listening. Set `MONGODB_URI` in
`server/.env` to a local MongoDB URI or an Atlas connection string. Environment
files are ignored by Git; never commit database credentials.

Generate a unique JWT signing secret before starting the API:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set the generated value as `JWT_SECRET` in `server/.env`. The example value is
deliberately rejected until replaced.

## Production deployment

The application is a monorepo. Deploy the client and API as separate services;
the API serves both REST and Socket.IO from the same HTTPS origin. Vercel builds
the client from the repository root using [`vercel.json`](./vercel.json), and
rewrites browser routes to the Vite SPA entry point.

### MongoDB Atlas

1. Create a MongoDB Atlas cluster and a dedicated database user with access to
   the application database. Copy the Node.js driver connection string and
   replace its database name with `syncboard`; URL-encode special characters in
   the password.
2. Allow the Render service's outbound IP addresses in the Atlas network access
   list (or use an appropriately secured private connection). Do not expose the
   cluster to all IP addresses as a production shortcut.
3. Keep `MONGODB_URI` in Render's environment settings only. The server
   initializes Mongoose indexes at startup; allow the database user to create
   indexes.
4. Atlas clusters support replica-set transactions. SyncBoard uses transactions
   for workspace/member deletion and board/list/card ordering, so a standalone
   MongoDB deployment is not a supported production database.

### Render backend

Create a **Web Service** for this repository. Leave the service root directory
at the repository root so npm can install the shared workspace dependencies.
Configure:

| Setting           | Value                                                   |
| ----------------- | ------------------------------------------------------- |
| Build command     | `npm ci && npm run build --workspace @syncboard/server` |
| Start command     | `npm run start --workspace @syncboard/server`           |
| Health check path | `/health/database`                                      |

Add these environment variables in Render (do not commit them):

| Variable                              | Value                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| `NODE_ENV`                            | `production`                                                                               |
| `CLIENT_URL`                          | Exact public Vercel origin, e.g. `https://your-app.vercel.app` (no path or trailing slash) |
| `MONGODB_URI`                         | Atlas connection string for the production database                                        |
| `JWT_SECRET`                          | Unique random value with at least 32 characters                                            |
| `COOKIE_SAME_SITE`                    | `none` for the separate default Vercel and Render domains                                  |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | Optional; configure to enable invitation email                                             |
| `SMTP_USER`, `SMTP_PASSWORD`          | Optional; set both when SMTP authentication is required                                    |

Render supplies `PORT`; the server binds to `0.0.0.0` and connects to MongoDB
before accepting traffic. `COOKIE_SAME_SITE=none` is also the production
default. Cookies are HTTP-only and secure in production. Browsers that block
third-party cookies may not retain a session across the default Vercel and
Render domains; using custom frontend and API hostnames under the same site
(for example, `app.example.com` and `api.example.com`) is the most reliable
production setup.

### Vercel frontend

Import the same repository into Vercel and use the repository root as the
project root. The checked-in `vercel.json` runs the client workspace build,
publishes `client/dist`, and provides SPA fallback rewrites for React Router.
Add this project environment variable:

| Variable       | Value                                                                                  |
| -------------- | -------------------------------------------------------------------------------------- |
| `VITE_API_URL` | Public Render service origin, e.g. `https://your-api.onrender.com` (no trailing slash) |

Set `CLIENT_URL` in Render to the final Vercel production origin exactly. Set
`VITE_API_URL` for the Vercel **Production** environment and redeploy after
changing it; Vite embeds it at build time. The value configures both API
requests and Socket.IO. Credentialed HTTP and WebSocket requests are limited to
the exact `CLIENT_URL` origin. Serve the frontend over HTTPS for cookies and
service-worker/offline support.

### Verify the live deployment

After both services are deployed and configured:

1. Open `https://<your-api-host>/health` and
   `https://<your-api-host>/health/database`; both should report `ok`.
2. Open the Vercel URL, register and log in, then verify the HTTP-only session
   cookie is present in browser developer tools.
3. Open one board in two signed-in browser sessions and verify that card
   changes arrive without refreshing.
4. Load the app online once, then verify the application shell and cached board
   are available offline and queued card changes sync after reconnecting.

These are manual checks; successful builds alone do not confirm a live
deployment. The public URLs, Atlas cluster, and provider credentials must be
created/configured in your own accounts.

## Workspace layout

```text
client/   React, TypeScript, Vite, and Tailwind CSS frontend
server/   Express API, TypeScript, Mongoose models, and database connection
shared/   Cross-workspace TypeScript contracts
```

## MongoDB and data model

The server defines Mongoose schemas for users, workspaces, boards, lists, and
cards. Relationships use MongoDB ObjectId references; email and common
parent/position lookups have indexes. Workspace, board, and list position
counters support ordered creation. User records store a bcrypt `passwordHash`
and internal credential/lockout metadata; the hash and security metadata are
excluded from normal queries.

Multi-document operations use `withMongoTransaction`. MongoDB transactions
require a replica set; Atlas clusters provide one, while a local standalone
server must be configured as a single-node replica set before using
transactions.

## Authentication

| Method | Endpoint             | Purpose                                                                          |
| ------ | -------------------- | -------------------------------------------------------------------------------- |
| `POST` | `/api/auth/register` | Validate input, hash the password, create an account, and issue a session cookie |
| `POST` | `/api/auth/login`    | Verify credentials and issue a session cookie                                    |
| `POST` | `/api/auth/logout`   | Clear the session cookie                                                         |
| `GET`  | `/api/auth/me`       | Return the current authenticated user                                            |

New accounts use a six-digit numeric PIN, stored only as a bcrypt hash. Existing
accounts without the PIN credential marker can continue to use their existing
bcrypt password for compatibility. Login requests are rate limited by IP and
five consecutive failed attempts temporarily lock that account for 15 minutes;
a successful login clears the failure counter. A six-digit PIN has low entropy
and is less secure than a strong password.

JWTs are kept only in HTTP-only cookies; the frontend never stores tokens in
browser storage. Cookies use `SameSite=Lax` in development and are `Secure` in
production. For separate-site frontend/API deployment, configure
`COOKIE_SAME_SITE=none`, HTTPS, and the exact trusted `CLIENT_URL`.
Authentication mutations also validate the request origin.

For production, set `CLIENT_URL` to the exact public frontend origin. If the
frontend and API use separate origins, set
`VITE_API_URL` to the API origin when building the client; it configures both
HTTP API requests and Socket.IO. Leave it unset for a same-origin deployment
behind a reverse proxy. The API origin must allow credentialed CORS requests and
WebSocket connections from the frontend origin.

## Workspaces and access control

| Method   | Endpoint                                                 | Purpose                                               |
| -------- | -------------------------------------------------------- | ----------------------------------------------------- |
| `GET`    | `/api/workspaces`                                        | List workspaces the signed-in user owns or has joined |
| `POST`   | `/api/workspaces`                                        | Create a workspace                                    |
| `GET`    | `/api/workspaces/:workspaceId`                           | Read a workspace (member required)                    |
| `PATCH`  | `/api/workspaces/:workspaceId`                           | Update its name or description                        |
| `DELETE` | `/api/workspaces/:workspaceId`                           | Delete a workspace (Owner only; transaction required) |
| `GET`    | `/api/workspaces/:workspaceId/members`                   | List the Owner and active members                     |
| `POST`   | `/api/workspaces/:workspaceId/invitations`               | Invite a user by email                                |
| `GET`    | `/api/workspaces/:workspaceId/invitations`               | List pending invitations                              |
| `DELETE` | `/api/workspaces/:workspaceId/invitations/:invitationId` | Revoke a pending invitation                           |
| `PATCH`  | `/api/workspaces/:workspaceId/members/:memberId/role`    | Change a member's role                                |
| `DELETE` | `/api/workspaces/:workspaceId/members/:memberId`         | Remove a member                                       |
| `POST`   | `/api/invitations/preview`                               | Verify an invitation for the signed-in email          |
| `POST`   | `/api/invitations/accept`                                | Accept an invitation                                  |
| `POST`   | `/api/invitations/reject`                                | Decline an invitation                                 |

Every workspace-scoped route requires authentication and active membership.
Requests for a workspace the user cannot access return `404`. Invitation
acceptance requires both the unexpired, single-use token and a signed-in account
whose email matches the invitee. Tokens are random, stored only as SHA-256
hashes, and placed in the invitation URL fragment so they are not sent in HTTP
request paths or referrers.

| Action                            | Owner         | Admin              | Member | Viewer |
| --------------------------------- | ------------- | ------------------ | ------ | ------ |
| View workspace and members        | Yes           | Yes                | Yes    | Yes    |
| Update workspace name/description | Yes           | Yes                | No     | No     |
| Invite Member or Viewer           | Yes           | Yes                | No     | No     |
| Invite Admin                      | Yes           | No                 | No     | No     |
| Change roles / remove members     | Any non-Owner | Member/Viewer only | No     | No     |
| Delete workspace                  | Yes           | No                 | No     | No     |

Viewer member-list responses omit workspace role fields, and the interface does
not show role labels or member-management controls to Viewers.

The Owner is stored on the workspace document and cannot be demoted or removed.
Memberships and invitations use indexed ObjectId references in a separate
collection rather than an unbounded array on the workspace document. Owner-only
workspace deletion uses a MongoDB transaction to remove the workspace and its
membership records atomically. Removing a member also clears their card
assignments within the same transaction.

## Boards, lists, and cards

Boards are scoped to a workspace; lists and cards are scoped through their
parent board/list. Every board operation checks authentication and workspace
membership, and nested IDs are verified against the same board. Deleting a
board or list removes its child documents transactionally. List reordering,
card reordering, and card moves update positions atomically. These operations
require MongoDB transactions, so use Atlas or a local replica set.

| Method   | Endpoint                                                           | Purpose                           |
| -------- | ------------------------------------------------------------------ | --------------------------------- |
| `GET`    | `/api/workspaces/:workspaceId/boards`                              | List workspace boards             |
| `POST`   | `/api/workspaces/:workspaceId/boards`                              | Create a board                    |
| `GET`    | `/api/workspaces/:workspaceId/boards/:boardId`                     | Get a board with lists and cards  |
| `PATCH`  | `/api/workspaces/:workspaceId/boards/:boardId`                     | Update board title or description |
| `DELETE` | `/api/workspaces/:workspaceId/boards/:boardId`                     | Delete board and child data       |
| `POST`   | `/api/workspaces/:workspaceId/boards/:boardId/lists`               | Create a list                     |
| `PATCH`  | `/api/workspaces/:workspaceId/boards/:boardId/lists/reorder`       | Reorder lists                     |
| `PATCH`  | `/api/workspaces/:workspaceId/boards/:boardId/lists/:listId`       | Rename a list                     |
| `DELETE` | `/api/workspaces/:workspaceId/boards/:boardId/lists/:listId`       | Delete a list and its cards       |
| `POST`   | `/api/workspaces/:workspaceId/boards/:boardId/lists/:listId/cards` | Create a card                     |
| `PATCH`  | `/api/workspaces/:workspaceId/boards/:boardId/cards/:cardId`       | Update card details               |
| `PATCH`  | `/api/workspaces/:workspaceId/boards/:boardId/cards/:cardId/move`  | Move or reorder a card            |
| `DELETE` | `/api/workspaces/:workspaceId/boards/:boardId/cards/:cardId`       | Delete a card                     |

Every card response includes a monotonically increasing `version` (new cards
start at `1`; older documents without a stored version are treated as version
`1`). Card update, move/reorder, and delete requests must include the version
the client last read:

```json
{ "expectedVersion": 3, "title": "Updated title" }
```

Move requests include `expectedVersion` alongside `listId` and `position`;
delete requests send it in their JSON body. A stale version returns `409` with
the latest authorized `currentCard`; the attempted mutation is not saved or
broadcast. Successful moves and deletes also version any cards whose positions
changed, and return those updated cards to the initiating client.

| Board action                              | Owner | Admin | Member | Viewer |
| ----------------------------------------- | ----- | ----- | ------ | ------ |
| View boards, lists, and cards             | Yes   | Yes   | Yes    | Yes    |
| Create, update, and delete boards         | Yes   | Yes   | No     | No     |
| Create, rename, delete, and reorder lists | Yes   | Yes   | No     | No     |
| Create, update, move, and delete cards    | Yes   | Yes   | Yes    | No     |

Viewers can read board and list structure but receive only cards assigned to
their own account. The same scope applies to card search results; assignment
filters cannot expose another user's cards.

The board interface supports native drag-and-drop for list ordering and card
movement. Failed reorders restore the prior board state and show an error.
Card details include description, workspace-member assignee, due date, priority,
and labels. Socket.IO provides real-time board synchronization. Limited offline
board access and card synchronization are supported as described below.

## Global search

The authenticated search endpoint searches accessible workspace names and
descriptions, board names and descriptions, list names, and card titles,
descriptions, and labels:

| Method | Endpoint                                                                    | Purpose                             |
| ------ | --------------------------------------------------------------------------- | ----------------------------------- |
| `GET`  | `/api/search?q=&workspaceId=&boardId=&assigneeId=&priority=&limit=&cursor=` | Search authorized workspace content |

Search requires a 2–100 character query and returns at most 50 results per page.
Results are grouped in workspace, board, list, then card order, with stable
cursor pagination. Workspace and board filters constrain the accessible
hierarchy; assignee and priority filters return matching cards only. Assignee
filters must refer to an owner or active member in the selected workspace
scope. Cards do not have a status field, so status filtering is not supported.
Search uses MongoDB text indexes; it is token-based and does not provide fuzzy
matching or arbitrary partial-word prefix search. Search results are not cached
in the browser. Card results in Viewer workspaces are restricted to the
authenticated Viewer regardless of the requested assignee filter.

## Real-time collaboration

The Socket.IO server shares the Express HTTP server and authenticates each
connection from the existing HTTP-only `syncboard_session` cookie. It does not
accept JWTs in query strings or socket auth payloads. Connected users must join
a workspace room before joining one of its board rooms; both joins validate
current membership and board ownership. REST authorization remains
authoritative for mutations. Board and list metadata updates are shared with
workspace members; card events are sent to non-Viewers and only to a Viewer
assigned to the affected card.

Board changes continue to use the REST API. After a successful database write,
the API broadcasts the corresponding event to the workspace room (board changes)
or authorized board room (list and card changes). The requesting socket is
excluded when its ID is associated with the authenticated REST request. Card
events include their version, and clients ignore duplicate or stale card events.
Membership removal revokes the user's workspace, activity, and board room
access; role changes update activity-room access and are delivered to that user
so the client can refresh permissions.

| Entity           | Events                                                                         |
| ---------------- | ------------------------------------------------------------------------------ |
| Board            | `board:created`, `board:updated`, `board:deleted`                              |
| List             | `list:created`, `list:updated`, `list:deleted`, `list:reordered`               |
| Card             | `card:created`, `card:updated`, `card:deleted`, `card:moved`, `card:reordered` |
| Workspace access | `workspace:role-changed`, `workspace:access-revoked`                           |

## Activity history and notifications

Successful board, list, card, and workspace-member mutations create persistent
workspace activity records. Activity is shown on the board screen in reverse
chronological order with load-more pagination to Owners and Admins only. Members
and Viewers cannot view activity feeds, access the activity API, or receive
activity Socket.IO events. Activity logging remains enabled for all supported
mutations. The API supports an optional board filter:

| Method | Endpoint                                                          | Purpose                                     |
| ------ | ----------------------------------------------------------------- | ------------------------------------------- |
| `GET`  | `/api/workspaces/:workspaceId/activities?boardId=&limit=&cursor=` | Read authorized workspace or board activity |

Notifications are stored per recipient and are created for relevant
collaboration events such as card assignment/updates and workspace invitations
or role changes. The notification APIs only return or modify the authenticated
user's own records:

| Method  | Endpoint                                  | Purpose                        |
| ------- | ----------------------------------------- | ------------------------------ |
| `GET`   | `/api/notifications?limit=&cursor=`       | Read notification history      |
| `GET`   | `/api/notifications/unread-count`         | Get unread count               |
| `PATCH` | `/api/notifications/:notificationId/read` | Mark one notification as read  |
| `PATCH` | `/api/notifications/read-all`             | Mark all notifications as read |

Activities and notifications are persisted after the underlying mutation
succeeds; unconfirmed offline queue entries do not generate records. Activity
is broadcast only to the Owner/Admin activity room as `activity:created`.
Notifications and `notifications:unread-count` are delivered only to the
authenticated recipient's private Socket.IO room. The frontend refreshes these
feeds after reconnecting and shows loading, empty, and error states.

## Offline access and synchronization

SyncBoard caches previously loaded workspaces, board summaries, board details,
and workspace members in browser IndexedDB, scoped to the signed-in user. It
does not store passwords, JWTs, or session cookies. The production frontend
also caches its application shell and hashed assets in a service worker so a
previously loaded app can reopen while offline. The service worker is registered
for production builds and requires HTTPS or localhost; the Vite development
server does not register it.

Offline card operations for editable roles are queued in order and remain
visible as pending until the server confirms them. Viewers remain read-only,
and their cached board projection contains only their assigned cards.
Supported offline operations are creating cards,
editing title, description, priority, due date, labels, and assignment (only
when the assignee is in cached workspace-member data), moving cards between
cached lists, and deleting cards. Boards/lists must already be cached; board
and list management itself remains online-only. New cards use temporary IDs
until the server confirms creation. Create requests use an operation ID so
retries do not create duplicate cards.

When connectivity returns, SyncBoard verifies the authenticated session and
replays queued requests through the existing REST endpoints. The server remains
authoritative for membership, RBAC, validation, and card versions. Transient
network/server failures can be retried; validation and authorization failures
are surfaced and are not retried automatically. A stale card operation is
marked as a conflict with the latest authorized server card. The user can
choose the server version or explicitly reapply the local edit against the
latest version; SyncBoard never silently overwrites the conflict.

Do not clear browser site data while changes are pending: doing so removes the
local cache and queued operations. The cache is browser-local and is not shared
between devices.

### Offline browser check

1. Build and serve the production client:

   ```powershell
   npm run build --workspace @syncboard/client
   npm run preview --workspace @syncboard/client
   ```

   Keep the API and MongoDB running. For a same-origin Vite preview, build the
   client without `VITE_API_URL` so API and Socket.IO paths use the preview
   proxy (which targets `http://localhost:3001` by default). For a separate API
   origin, set `VITE_API_URL` to an address reachable by the browser before
   building. Production hosting must provide equivalent same-origin routing or
   configure the public API origin and allow WebSocket connections.

2. Sign in, open a workspace and board, and wait for the service worker to
   activate (Application → Service Workers in browser developer tools). Reload
   once after activation so the page is controlled by the worker.
3. Use developer tools' Network **Offline** mode and reload the board. Cached
   board contents should appear with a cached/offline indicator.
4. Create or edit a card, move it, and delete a card. Confirm the pending count
   changes and reload once more while still offline.
5. Restore network access. Confirm the pending count decreases after sync and
   the server-backed board shows the same changes. Use two browser sessions to
   create a card-version conflict and verify the conflict choices.

### Two-user browser check

1. Start the app and sign in as two different users in separate browser
   profiles (or one regular and one private window). Ensure both users are
   active members of the same workspace; configure invitation email delivery
   if you need to invite the second account.
2. Open the same board in both sessions and confirm each shows **Connected**.
3. In session A, create a card. Confirm it appears in session B without a
   refresh.
4. Move the card in session A and verify its new list and position in session B.
5. Edit the card in session B and confirm the change appears in session A.
6. Delete the card in session A and confirm it disappears from session B.

Use Owner/Admin for board and list changes; Members can create and edit cards.
Viewers can observe realtime updates but remain read-only.

### Invitation email configuration

Set `CLIENT_URL` to the deployed frontend's public HTTPS origin and configure
`SMTP_HOST`, `SMTP_PORT`, and `SMTP_FROM` in `server/.env`. If the SMTP server
requires authentication, set both `SMTP_USER` and `SMTP_PASSWORD`; credentials
must not be committed. Without an SMTP host, invitation requests fail with
`503` and do not leave a pending invitation behind. Delivery failures also
remove the pending invitation so the sender can retry.

## Tests

Workspace and board API integration tests require a MongoDB replica set because
deletion and ordering use transactions. Point `MONGODB_URI` at an isolated test
database on a replica set, then run:

```powershell
npm run test --workspace @syncboard/server
```

The API tests cover workspace and board scoping, list/card CRUD and ordering,
assignees, invitation expiry and email matching, role changes, Owner protections,
Viewer read-only access, activity and notification persistence, ownership,
pagination and read state, authenticated socket room access, private notification
delivery, board/list/card events, initiating-client suppression, membership
revocation, reconnects, and optimistic-concurrency conflicts including concurrent
edits and stale moves. The global search API tests cover text matches, filters,
pagination, invalid input, unauthenticated access, and cross-workspace isolation.
Integration test files run sequentially because they share a test database and
clean up their own fixtures.

### MongoDB Atlas

For local development, create a cluster or use a local replica set, add your
development IP address to the Atlas IP access list, and put the driver
connection string in `server/.env` as `MONGODB_URI`. Replace the database name
with `syncboard` and URL-encode special characters in the password. For
production, follow the Atlas and Render setup in
[Production deployment](#production-deployment).

## Useful commands

| Command                | Description                            |
| ---------------------- | -------------------------------------- |
| `npm run dev`          | Start the client and API in watch mode |
| `npm run dev:client`   | Start only the frontend                |
| `npm run dev:server`   | Start only the API                     |
| `npm run build`        | Build all workspaces                   |
| `npm run lint`         | Run ESLint                             |
| `npm run format:check` | Check formatting with Prettier         |

## Load testing

Phase 10 load-test scripts and isolated-database instructions are in
[load-tests/README.md](./load-tests/README.md). They use k6 for REST and the
existing `socket.io-client` dependency for authenticated Socket.IO tests. Do
not run them against production or the regular `syncboard` database.

## Environment

Copy the example files to `.env` in their respective workspaces and adjust
values for your local setup. Environment files are ignored by Git; do not commit
the MongoDB URI or JWT secret.
