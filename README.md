# SyncBoard

SyncBoard is a real-time collaborative task management platform. This repository
contains the initial application architecture; product features will be added in
later phases.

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
(excluded from normal queries); authentication and password hashing are not
implemented in this phase.

`withMongoTransaction` provides a reusable transaction boundary for future
multi-document operations. MongoDB transactions require a replica set; Atlas
clusters provide one, while a local standalone server must be configured as a
single-node replica set before using transactions.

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
secrets.
