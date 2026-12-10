# SyncBoard

SyncBoard is a collaborative task management platform. The current foundation
includes cookie-based authentication and workspace management with role-based
access control. Boards and task planning are planned for a later phase.

## Requirements

- Node.js 22.13 or newer
- npm 10 or newer
- MongoDB 7.0 or newer, or a MongoDB Atlas cluster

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

The API connects to MongoDB before it starts listening. Set `MONGODB_URI` in
`server/.env` to a local MongoDB URI or an Atlas connection string. Environment
files are ignored by Git; never commit database credentials.

Generate a unique JWT signing secret before starting the API:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set the generated value as `JWT_SECRET` in `server/.env`. The example value is
deliberately rejected until replaced.

## Workspace layout

```text
client/   React, TypeScript, Vite, and Tailwind CSS frontend
server/   Express API, TypeScript, Mongoose models, and database connection
shared/   Cross-workspace TypeScript contracts
```

## MongoDB and data model

The server defines Mongoose schemas for users, workspaces, boards, lists, and
cards. Relationships use MongoDB ObjectId references; email and common
parent/position lookups have indexes. User records contain only `passwordHash`
(excluded from normal queries).

`withMongoTransaction` provides a reusable transaction boundary for future
multi-document operations. MongoDB transactions require a replica set; Atlas
clusters provide one, while a local standalone server must be configured as a
single-node replica set before using transactions.

## Authentication

| Method | Endpoint             | Purpose                                                                          |
| ------ | -------------------- | -------------------------------------------------------------------------------- |
| `POST` | `/api/auth/register` | Validate input, hash the password, create an account, and issue a session cookie |
| `POST` | `/api/auth/login`    | Verify credentials and issue a session cookie                                    |
| `POST` | `/api/auth/logout`   | Clear the session cookie                                                         |
| `GET`  | `/api/auth/me`       | Return the current authenticated user                                            |

JWTs are kept only in HTTP-only cookies; the frontend never stores tokens in
browser storage. Cookies use `SameSite=Lax` by default and `Secure` in
production. For a cross-site frontend/API deployment, configure
`COOKIE_SAME_SITE=none`, HTTPS, and the exact trusted `CORS_ORIGIN`. Authentication
mutations also validate the request origin and are rate limited.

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

The Owner is stored on the workspace document and cannot be demoted or removed.
Memberships and invitations use indexed ObjectId references in a separate
collection rather than an unbounded array on the workspace document. Owner-only
workspace deletion uses a MongoDB transaction to remove the workspace and its
membership records atomically.

### Invitation email configuration

Set `CLIENT_URL` to the frontend's public base URL and configure `SMTP_HOST`,
`SMTP_PORT`, and `SMTP_FROM` in `server/.env`. If the SMTP server requires
authentication, set both `SMTP_USER` and `SMTP_PASSWORD`; credentials must not
be committed. Without an SMTP host, invitation requests fail with `503` and do
not leave a pending invitation behind. Delivery failures also remove the
pending invitation so the sender can retry.

## Tests

Workspace API integration tests require a MongoDB replica set because workspace
deletion uses transactions. Point `MONGODB_URI` at an isolated test database on
a replica set, then run:

```powershell
npm run test --workspace @syncboard/server
```

The API tests cover workspace scoping, CRUD validation, invitation expiry and
email matching, role changes, Owner protections, and member permissions. The
role matrix also has isolated unit tests.

### MongoDB Atlas

1. Create a cluster in MongoDB Atlas and create a database user.
2. Add your development IP address to the Atlas IP access list.
3. Use **Connect → Drivers** to copy the Node.js connection string.
4. Put the string in `server/.env` as `MONGODB_URI`, replacing the database
   name with `syncboard`. URL-encode special characters in the password.
5. Keep the URI private and out of source control.

## Useful commands

| Command                | Description                            |
| ---------------------- | -------------------------------------- |
| `npm run dev`          | Start the client and API in watch mode |
| `npm run dev:client`   | Start only the frontend                |
| `npm run dev:server`   | Start only the API                     |
| `npm run build`        | Build all workspaces                   |
| `npm run lint`         | Run ESLint                             |
| `npm run format:check` | Check formatting with Prettier         |

## Environment

Copy the example files to `.env` in their respective workspaces and adjust
values for your local setup. Environment files are ignored by Git; do not commit
the MongoDB URI or JWT secret.
