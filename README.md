# SyncBoard

SyncBoard is a real-time collaborative task management platform. This phase
provides the application foundation and cookie-based authentication; task
collaboration features will be added in later phases.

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
