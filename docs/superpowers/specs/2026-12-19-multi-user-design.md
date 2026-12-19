# Multi-user Plinkmind AI Marketing — design

Date: 2026-12-19. Status: approved by the owner on 2026-12-19.

## Intent and why

Today the app serves one company (Plinkmind) behind one shared password. The owner wants anyone to be able to
sign up on the owner's hosted site, get their own private workspace, add their own API keys and connections
(AI, image, video, Meta, WhatsApp, LinkedIn, Buffer, Canva, …), and use the whole product — the AI CMO, Ember
ads, video studio, library — for their own company. The reading we are working from: the owner wants to offer
the app as a product to other companies.

## Goals

- Sign up with name, email and password; log in; log out; each user lands in their own workspace.
- Full isolation: a user never sees, uses or pays for another workspace's data, files, keys or connections.
- A first-run setup checklist for a new workspace: company name and website (brand scan), AI provider key,
  then optional image/video/stock keys, publishing connections and WhatsApp.
- Every existing feature works per workspace, including the background scheduler (CMO missions, Buffer queue,
  video clip polling) and the WhatsApp/Canva callbacks.
- The owner's current data, keys and Plinkmind XR look stay exactly as they are, in the owner's workspace.
- The owner is the admin: can turn public sign-up on or off and see the list of workspaces.

## Non-goals (this round)

- Payments, plans and billing. (Existing per-workspace usage limits stay.)
- Teams: several people sharing one workspace. One user = one workspace for now; the data model leaves room.
- Email verification and email password reset (needs an email provider). The admin can reset a password instead.
- Google/Microsoft sign-in.

## Anti-goals (failure even if it "works")

- Any path where a new user's request falls back to the owner's keys from `.env.local` (spending the owner's
  money or posting from the owner's accounts).
- Any query, file link, webhook or background job that can read or write another workspace's data.
- Plinkmind's name, logo, XR playbook or plinkmind.tech appearing in another company's work.
- Breaking or migrating away the owner's existing database.

## Constraints found in the code

- Data access goes through one `getDb()` (`src/db/index.ts`); about 30 tables, none with an owner column.
- Settings and secrets go through `getSetting`/`getSecret` (`src/lib/settings.ts`); most `get…Config()` helpers
  fall back to `process.env` keys.
- Login is one `ADMIN_PASSWORD` with a signed cookie (`src/app/api/auth/login`, `src/lib/crypto.ts`, `src/proxy.ts`).
- Files live under `STORAGE_DIR`; signed public media links serve them to Instagram.
- In-memory stores on `globalThis` in about 13 modules (caches, timers, job lists).
- One scheduler loop for the whole process (`src/cmo/scheduler.ts`).
- The built-in database is PGlite (one process, one connection per data folder); Postgres via `DATABASE_URL` is also supported.

## Approaches considered

1. **A `workspace_id` column on every table**, filtered in every query. Standard SaaS shape and scales to many
   users on one Postgres, but it touches hundreds of queries; one missed filter leaks data between companies.
2. **A separate database per workspace (picked).** A small "main" database holds users, sessions and workspaces.
   Each workspace gets its own database (a PGlite folder `data/workspaces/<id>/pg`, or its own Postgres schema
   when `DATABASE_URL` is set) with all the existing tables. `getDb()` returns the current workspace's database,
   so existing queries stay unchanged and isolation is structural. Trade-off: each open PGlite database uses
   memory, so open databases are capped and closed when idle; it suits tens to a few hundred workspaces on one
   server, and the Postgres-schema mode is the path beyond that.
3. **Each company installs its own copy** with a setup wizard. Smallest change, but it is not a hosted sign-up
   product, which is what the owner asked for.

Picked: approach 2, the builder's call, because it gives the strongest isolation for the least risk to working code.

## Design

### Accounts and sessions
- Main database tables: `users` (email, name, password hash with scrypt, isAdmin, createdAt), `workspaces`
  (name, ownerUserId, createdAt, status), `sessions` (token hash, userId, workspaceId, expiresAt).
- Pages: `/signup`, `/login` (email + password), logout in the shell menu. Login is rate-limited as today.
- The session cookie carries a random token checked against `sessions`; `src/proxy.ts` keeps blocking every
  private path without one. Signup is allowed only when the admin setting "open sign-up" is on.
- First start after the upgrade: the owner's account is created from `ADMIN_PASSWORD` plus an email the owner
  sets in `.env.local` (`ADMIN_EMAIL`), marked admin, and linked to the existing database as workspace #1.

### Workspace context
- Each request resolves its workspace from the session and runs inside an `AsyncLocalStorage` context.
  `getDb()`, `getSetting`, `getSecret`, storage paths and voice/output folders read the workspace from it.
  Code that runs with no workspace context throws instead of guessing.
- Background work (scheduler ticks, webhook handlers, Canva callback, video polling, Buffer queue) wraps its
  work in `inWorkspace(id, fn)`.
- `globalThis` stores that hold workspace data are keyed by workspace id.

### Keys and connections
- Every key and connection is saved in the workspace's own `secrets` table (already encrypted).
- `process.env` fallbacks apply only to the owner's workspace. For every other workspace a missing key means
  "not set up", shown in Settings.
- Server-wide settings (ffmpeg path, storage root, the public base URL, the auth secret) stay in `.env.local`.

### Callbacks and public links
- Signed public media links include the workspace id inside the signed part.
- WhatsApp webhook: the main database maps a WhatsApp phone number id to a workspace; messages for an unknown
  number are ignored. Each workspace enters its own WhatsApp Business details in Settings.
- Canva sign-in: the state saved for the sign-in names the workspace.

### New workspace setup
- A new workspace is created with the starting data the app seeds today (agents, templates), but with no
  Plinkmind company files, voice or XR look.
- First login opens a setup checklist: 1) company name and website → Ember's brand scan, 2) AI provider key
  (with a "Test" button), 3) optional: image, video, stock photos, voice; 4) optional: Instagram/Meta, LinkedIn,
  dev.to, blog, Buffer, Canva, WhatsApp. Each item links to the existing Settings panel and shows done/not done.
- Plinkmind-specific behaviour (`isOwnBrand`, the XR playbook, the logo, `OWN_SITE`) is limited to the owner's
  workspace; other workspaces use their own brand profile and logo upload.

### Admin
- An Admin page for the admin user: open/close sign-up, list of workspaces (name, owner email, created, last
  active, storage used), reset a user's password, disable a workspace.

### Scheduler and resources
- The scheduler keeps a list of workspaces with due work and ticks only those (and the owner's). The list is kept in the server's memory (one server only): a workspace whose tick found no active mission and no weekly company is skipped until other work ends there; after a restart each active workspace is visited once.
- At most N workspace databases are open at once (setting, default 8); the least recently used is closed.

## Databases and hosting (owner: "use databases according to the job, host on a free option")

The owner shared a chart that matches each job to a database (transactions → Postgres, flexible data → MongoDB,
speed → Redis, heavy writes → Cassandra, search → Elasticsearch, relationships → Neo4j). The builder's call,
for this app's real jobs:

| Job in this app | Store | Why |
|---|---|---|
| Accounts, sessions, workspaces, every post/ad/mission (transactions, relationships) | **Postgres** | Already used everywhere; foreign keys cover the relationships |
| Flexible data (brand scans, research, plans, metrics) | **Postgres JSONB** | Already 40 JSON columns; no second database to keep in step |
| Library search | **Postgres full-text search** | Already built on a GIN index (`resources_fts_idx`) |
| Speed (sessions, rate limits, caches, job queue) | in-process now, **Redis later** | One app server today; add Redis (free, on the same server) when there is more than one app instance |
| Heavy writes, graph queries | not needed | Tens to hundreds of workspaces write little; nothing needs graph traversal |

MongoDB, Cassandra, Elasticsearch and Neo4j are left out on purpose: on a free server each one costs RAM, its own
backups and another way to fail, without doing a job Postgres does not already do here.

Storage layout:
- Local development: PGlite as today. The main database at `data/main/pg`; each workspace at `data/workspaces/<id>/pg`;
  workspace #1 points at the existing `data/pg`.
- Hosted: one Postgres server (in Docker on the same machine) with a `pm_main` database (the main database) and one database per workspace
  (`ws_<id>`), each with a small connection pool that is closed when idle. Files stay on the server disk under
  `data/workspaces/<id>/files`.

Hosting (checked 2026-12-19, corrected): Oracle's Always Free ARM allowance was halved on 2026-06-15 to **2 OCPUs
and 12 GB**, and free servers can only be created in the home region. The owner's home region is Hyderabad
(`ap-hyderabad-1`, one availability domain), where `scripts/oracle-retry.mjs` has hit "Out of host capacity" for weeks.
So the app must not depend on Oracle: it ships as Docker Compose (app + Postgres) that runs on any Linux server or PC.
Free platform hosts were ruled out (Render and Railway sleep and lose files; Render's free Postgres expires after
30 days; Koyeb and Northflank need a card and give too little memory for ffmpeg). The final host is chosen with the
owner in Task 8 of the plan, from: their own PC with a free tunnel, Oracle if capacity appears (retry at 1 OCPU / 6 GB,
then resize), or a small paid server.

## Left to the builder
- Exact table columns, the LRU size, and the order of the work, in the plan.
- How to move the owner's existing `data/pg` into workspace #1 without copying (pointing workspace #1 at the
  existing folder is acceptable).
- Tests: two workspaces side by side must never see each other's posts, files, settings or keys; a new
  workspace must never use `.env.local` keys.
