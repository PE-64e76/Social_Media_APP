# Social Media API

[![Tests](https://github.com/PE-64e76/Social_Media_APP/actions/workflows/tests.yml/badge.svg)](https://github.com/PE-64e76/Social_Media_APP/actions/workflows/tests.yml)

Backend for a social network: posts, comments, stories, friends, notifications and real-time chat, through REST, GraphQL and Socket.IO.

**Stack:** Node.js, TypeScript, Express 5, MongoDB (Mongoose), Redis, GraphQL, Socket.IO, AWS S3 and Lambda, Firebase Cloud Messaging, Zod, JWT.

## Features

- **Accounts:** signup by email with a confirmation code, or with Google. Phone numbers are stored encrypted (AES-256) and only their owner sees them.
- **Sessions:** access and refresh JWTs. Logout ends one session or all of them, a refresh token works once, and changing the password ends every older session and its open sockets.
- **Friends:** send, accept, refuse and remove.
- **Posts and comments:** images, tags, six reactions, replies, search and pages. A post is for everyone, for friends, or for its owner only, and the same rule covers its comments and reactions.
- **Stories:** seen by friends and gone after 24 hours.
- **Chat:** private and group messages in real time, with files, tags and likes. Only members can read or join a group.
- **Notifications:** sent by admins to chosen users or to everyone, pushed to devices by Firebase.
- **Soft delete:** deleted accounts, posts, comments and notifications can be restored. Restoring an account brings back only what was deleted with it.
- **Files:** kept in a private S3 bucket. Profile pictures go straight from the client to S3 by a signed link, then a Lambda saves them on the user.
- **Protection from guessing:** a code stops working after 5 tries, and auth routes are rate limited per IP.

## Project structure

Each request goes through a controller or a GraphQL resolver (validation, permissions), then a service (business rules), then a repository (database). REST and GraphQL share the same services.

```
src/
  modules/      auth, user, post, comment, story, chat, notification, admin, graphql, realtime
  middleware/   authentication, authorization, validation, rate limit, errors
  common/       tokens, Redis, S3, Firebase, email, encryption, shared types
  DB/           connection, models, repositories
  config/       environment variables
LamdaApp/       AWS Lambda that runs after a profile picture upload
test/           integration tests against a real MongoDB
```

## Run it

You need Node.js 22+, MongoDB, Redis and an S3 bucket.

```bash
git clone https://github.com/PE-64e76/Social_Media_APP.git
cd Social_Media_APP
npm install
cp .env.example .env.development   # then fill it in
npm run start:dev                  # http://localhost:3000
```

For production, put the settings in `.env.production` (or in the host's environment variables) and run `npm run build` then `npm start`. The API stops at startup with a clear message when a setting is missing, or when MongoDB or Redis cannot be reached. Firebase is optional.

Good to know before deploying:

- There is no route that creates an admin. Set `role: 1` on a user in the database.
- Rate limits and socket rooms live in memory, so they expect one running instance, behind one reverse proxy.
- `/uploads` links are public to whoever has them. Their names are random.
- MongoDB removes expired stories, but not their images. Add an S3 lifecycle rule on the `<APPLICATION_NAME>/Story/` prefix.
- Trigger the Lambda on object creation under `<APPLICATION_NAME>/Users/`, with `DB_URI` and `DB_NAME` as its environment variables.

## Tests

```bash
npm test
```

The tests run the API against a real MongoDB. They cover permissions, sessions, code guessing, parallel requests, chat over real sockets, and GraphQL. Email, S3, Firebase and Google are replaced, so nothing leaves your machine. They use the `social_media_test` database and **drop it**. Set `TEST_DB_URI` to use another server (the database name must end in `_test`), and `TEST_REDIS_URI` to use a real Redis instead of the in-memory copy.

## API

All routes except `/auth` and `/uploads` need an `Authorization: Bearer <access token>` header.

| Method | Route | Notes |
|---|---|---|
| POST | `/auth/signup`, `/auth/login`, `/auth/signup/gmail` | the Google route also logs in |
| PATCH | `/auth/confirm-email`, `/auth/resend-confirm-email` | |
| POST | `/auth/request-forget-password-code` | |
| PATCH | `/auth/verify-forget-password-code`, `/auth/reset-forget-password-code` | |
| GET | `/user`, `/user/dashboard` | own profile, friends and groups |
| PATCH | `/user/profile`, `/user/password`, `/user/profile-image`, `/user/profile-cover-images` | |
| POST | `/user/logout` | `flag: 0` ends all sessions |
| POST | `/user/rotate-token` | with the refresh token |
| POST, DELETE | `/user/:userId/friend` | request or accept, refuse or remove |
| DELETE | `/user?force=true` | without `force`, an admin can restore it |
| PATCH | `/user/:userId/restore` | admin |
| GET, POST | `/post`, `/post/feed`, `/post/profile/:userId` | `page`, `size`, `search` |
| PATCH, DELETE | `/post/:postId`, `/post/:postId/react`, `/post/:postId/restore` | |
| GET, POST, PATCH, DELETE | `/post/:postId/comment`, `.../:commentId`, `.../:commentId/replay`, `.../react`, `.../restore` | |
| GET, POST, PATCH, DELETE | `/story`, `/story/feed`, `/story/user/:userId`, `/story/:storyId`, `/story/:storyId/view` | |
| GET | `/user/:userId/chat`, `/chat/group/:groupId` | `page`, `size` |
| POST | `/chat/group`, `/chat/attachments`, `/chat/group/:groupId/attachments` | |
| GET, POST, PATCH, DELETE | `/notification`, `/notification/:notificationId`, `.../read`, `.../restore` | admins write |
| GET | `/admin/dashboard` | admin |
| GET | `/uploads/*`, `/pre-signed/*` | files |
| POST | `/graphql` | profile, posts, comments, stories, notifications, dashboards |

**Socket.IO:** connect with `auth: { authorization: <access token> }`.

| Send | Receive |
|---|---|
| `sendMessage`, `sendGroupMessage`, `join_room` | `newMessage`, `successMessage` |
| `tagMessage`, `tagGroupMessage` | `newTag`, `messageTagged`, `successTag` |
| `reactMessage`, `reactGroupMessage` | `newReaction`, `successReact` |
| | `likePost`, `offline_user`, `custom_error` |
