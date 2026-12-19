# Multi-user Sign-up and Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone can sign up on the hosted site, gets a private workspace with its own database, keys, files and jobs, and sets it up from a checklist; the owner's workspace keeps today's data and Plinkmind look; the owner administers sign-up.

**Architecture:** A small main database (users, workspaces, WhatsApp numbers, admin settings) plus one database per workspace holding today's tables unchanged. Every request and every background job runs inside an `AsyncLocalStorage` workspace context; `getDb()`, settings, secrets, files and env fallbacks read the workspace from it. The `route()` wrapper in `src/lib/api.ts` is the single place requests enter a workspace.

**Tech Stack:** Next.js 16, Drizzle, PGlite (local) / Postgres (hosted, one database per workspace), zod 4, vitest, Playwright, Docker Compose (app + Postgres) on any Linux server or PC; the host is chosen with the owner in Task 8.

**Spec:** `docs/superpowers/specs/2026-12-19-multi-user-design.md`

## Global Constraints

- A non-owner workspace never reads a user-facing key from `process.env` (AI, image, video, Meta, WhatsApp, LinkedIn, dev.to, blog, Pexels, Pixabay, Tavily, publish webhook, `CMO_WEBSITE`).
- Plinkmind's name, logo, XR playbook and plinkmind.tech appear only in the owner's workspace.
- The owner's existing `data/pg`, `data/files` and `data/voice` are used in place; nothing is copied or migrated away.
- Code that needs a workspace and runs without one throws `NoWorkspaceError`. The only fallback is `PM_DEFAULT_WORKSPACE=owner`, set in `vitest.config.ts` and never in production.
- Server-wide settings stay in `.env.local`: `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `DATABASE_URL`, `FFMPEG_PATH`, `PUBLIC_BASE_URL`, `STORAGE_DIR`, `MAX_OPEN_WORKSPACES` (default 8).
- Passwords: scrypt (`node:crypto`), 16-byte salt, at least 10 characters. Login stays rate-limited (8 wrong tries per 5 minutes per IP).
- User-facing text in the app stays plain English, as today.
- Databases by job: Postgres only (JSONB for flexible data, full-text for search). No MongoDB, Cassandra, Elasticsearch or Neo4j; Redis only when there is more than one app instance.

## Review Focus

- A user's own background job (a mission, a video clip poll, the Buffer queue) finishing after they log out must still write to that user's workspace, never the owner's → test in Task 5.
- Two workspaces with the same company name ("Plinkmind Labs") or no company chosen: only the owner workspace gets the XR look → test in Task 4.
- A forged or old session cookie (deleted workspace, disabled workspace, password reset since) is refused → test in Task 3.
- A WhatsApp message for a phone number no workspace has saved is ignored and does not reach the owner → test in Task 5.
- More workspaces active than `MAX_OPEN_WORKSPACES`: the least recently used database closes and reopens cleanly, and a database in use is never closed → test in Task 1.

---

### Task 1: Workspace context and one database per workspace

**Files:**
- Create: `src/workspace/context.ts`
- Modify: `src/db/index.ts`, `vitest.config.ts`
- Test: `tests/workspace-db.test.ts`

**Interfaces:**
- Produces: `type Workspace = { id: string; owner: boolean }`; `runInWorkspace<T>(ws: Workspace, fn: () => Promise<T>): Promise<T>`; `currentWorkspace(): Workspace` (throws `NoWorkspaceError`); `tryCurrentWorkspace(): Workspace | null`; `OWNER: Workspace = { id: "owner", owner: true }`; `workspaceDir(ws): string` (owner → `data`, others → `data/workspaces/<id>`); `getDb(): Promise<Db>` (unchanged signature, now per workspace); `closeWorkspaceDb(id: string): Promise<void>`; `closeDb()` closes all.

- [ ] **Step 1: Write the failing tests**: `keeps two workspaces' settings apart` (set `x=1` in A, read in B → fallback); `throws without a workspace` (unset `PM_DEFAULT_WORKSPACE` inside the test, `getDb()` rejects with `NoWorkspaceError`); `closes the least recently used database beyond the limit and reopens it` (`MAX_OPEN_WORKSPACES=2`, touch A, B, C, then read A's setting back = 1); `never closes a database while a query runs on it`.
- [ ] **Step 2: Run** `npx vitest run tests/workspace-db.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement.** `AsyncLocalStorage<Workspace>`. In `src/db/index.ts` replace the single `__pmDb` with `Map<string, { db: Promise<Db>; close; lastUsed; busy: number }>`. PGlite folder: owner → `PGLITE_DIR || data/pg`; others → `data/workspaces/<id>/pg`, each with its own `lockDatabase`. With `DATABASE_URL`: owner uses `DATABASE_URL`; others use the same server with database `ws_<id without dashes>`, created with `CREATE DATABASE` through the main connection if missing, pool `max: 2`. Migrate and seed on first open (seed receives the workspace, see Task 4). Close only entries idle for 60 s whose `busy` count is 0; `runInWorkspace` raises `busy` while its function runs. Add `PM_DEFAULT_WORKSPACE: "owner"` to `vitest.config.ts` env.
- [ ] **Step 4: Run** the new test and `npx vitest run` → all pass.
- [ ] **Step 5: Commit** `git commit -m "One database per workspace behind a workspace context"`.

### Task 2: Main database with users and workspaces

**Files:**
- Create: `src/db/main-schema.ts`, `src/db/main.ts`, `src/accounts/passwords.ts`, `src/accounts/accounts.ts`, `drizzle.main.config.ts`, `drizzle-main/` (generated)
- Test: `tests/accounts.test.ts`

**Interfaces:**
- Produces: tables `users(id uuid, email text unique lower-cased, name, passwordHash, isAdmin bool, tokenVersion int default 0, createdAt)`, `workspaces(id uuid, name, ownerUserId, isOwner bool, status 'active'|'disabled', createdAt, lastActiveAt)`, `whatsappNumbers(phoneNumberId text pk, workspaceId)`, `adminSettings(key pk, value jsonb)`; `getMainDb()`; `hashPassword(p): Promise<string>`, `checkPassword(p, hash): Promise<boolean>`; `signUp({name,email,password,company}): Promise<{user, workspace}>` (throws `ApiError 403 SIGNUP_CLOSED` when closed, `409 EMAIL_TAKEN`, `400` short password); `logIn(email, password): Promise<{user, workspace}>` (throws `401 BAD_LOGIN`, `403 WORKSPACE_DISABLED`); `ensureOwnerAccount(): Promise<void>` (creates the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` with `isOwner` workspace id `"owner"` if no admin exists); `workspaceForSession(userId, workspaceId, tokenVersion): Promise<Workspace | null>`; `getSignupOpen()/setSignupOpen(b)` (default closed).
- [ ] **Step 1: Failing tests**: `hashes and checks passwords`; `signs up only while sign-up is open`; `refuses a taken email in any letter case`; `logs in with the right password only`; `creates the owner once from ADMIN_EMAIL and links the existing database`; `refuses a disabled workspace`.
- [ ] **Step 2: Run** `npx vitest run tests/accounts.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Main DB: PGlite at `data/main/pg` or database `main` on `DATABASE_URL`'s server; its own migrations from `drizzle-main` (`npx drizzle-kit generate --config drizzle.main.config.ts`). In tests the main database lives in memory (`memory://`).
- [ ] **Step 4: Run** tests → PASS. **Step 5: Commit** "Accounts and workspaces in a main database".

### Task 3: Sessions, sign-up, login and the request context

**Files:**
- Modify: `src/lib/crypto.ts`, `src/proxy.ts`, `src/lib/api.ts`, `src/app/api/auth/login/route.ts`, `src/app/login/page.tsx`, `src/components/shell.tsx`, `src/instrumentation.ts`, `.env.example`, `scripts/setup-env.mjs`, `e2e/app.spec.ts`
- Create: `src/app/api/auth/signup/route.ts`, `src/app/api/auth/logout/route.ts`, `src/app/api/auth/me/route.ts`, `src/app/signup/page.tsx`
- Test: `tests/sessions.test.ts`

**Interfaces:**
- Consumes: Task 1 `runInWorkspace`, Task 2 `logIn`, `signUp`, `workspaceForSession`.
- Produces: `createSessionToken({userId, workspaceId, tokenVersion}, now?)`, `readSessionToken(token, now?): {userId, workspaceId, tokenVersion} | null` (HMAC-signed, 14 days); `route()` now resolves the session and runs the handler in `runInWorkspace`, and gains `publicRoute()` for login/signup/webhooks; `requireAdmin()` for Task 7; `GET /api/auth/me` → `{ name, email, isAdmin, workspace: { name, owner } }`.
- [ ] **Step 1: Failing tests**: `a request runs in the signed-in user's workspace` (call a `route()` handler with user B's cookie, `currentWorkspace().id` is B's); `refuses a forged token`; `refuses a token after a password reset` (tokenVersion bumped); `refuses a disabled workspace's session`; `sign-up page posts and lands in the new workspace`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** `proxy.ts` checks only the signature and expiry (no database there); `route()` does the database check. Login page: email + password, link "Create an account" shown only when sign-up is open (`GET /api/auth/signup` → `{ open }`). Shell menu: user name, workspace name, "Log out". `instrumentation.ts` calls `ensureOwnerAccount()`. `npm run setup` asks for `ADMIN_EMAIL`. Update the e2e login helper to email + password.
- [ ] **Step 4: Run** `npx vitest run` and the e2e suite (build into `.next-check`, never `.next`: `NEXT_DIST_DIR=.next-check npx next build`, then `NEXT_DIST_DIR=.next-check npx playwright test`) → PASS. **Step 5: Commit** "Sign up, log in and run every request in the user's workspace".

### Task 4: Keys, files and brand belong to the workspace

**Files:**
- Modify: `src/lib/settings.ts`, `src/lib/storage.ts`, `src/media/voice.ts`, `src/cmo/weekly/files.ts`, `src/ads/brand.ts`, `src/db/seed.ts`, `src/ai/runner.ts` (XR playbook only for the owner), `src/media/visual-prompts.ts` callers
- Test: `tests/workspace-isolation.test.ts`

**Interfaces:**
- Produces: `ownerEnv(name: string): string | undefined` (returns `process.env[name]` only when `currentWorkspace().owner`); every `get…Config()`/`get…Key()` in `settings.ts` reads env through it; `getStorage()` root: owner → `STORAGE_DIR || data/files`, others → `data/workspaces/<id>/files`; `voiceDir()`, weekly output folder likewise; `isOwnBrand(p)` = `currentWorkspace().owner && (!p || /plinkmind/i …)`; `brandLook(null)` for a non-owner = the workspace's name with no site; `seedDatabase(db, ws)` seeds agents and templates everywhere, Plinkmind company facts only for the owner.
- [ ] **Step 1: Failing tests**: `a new workspace sees no AI key even when .env has one` (`GEMINI`-style env set, `getLlmConfig()` in workspace B → problem "not set up"); `the owner still uses .env keys`; `a file saved in one workspace cannot be read from another`; `only the owner gets the XR look, even for "Plinkmind Labs" or no company`; `a new workspace starts with agents but no Plinkmind company files`.
- [ ] **Step 2–5:** run → FAIL, implement, run all → PASS, commit "Keys, files and brand belong to the workspace".

### Task 5: Background work, public links and webhooks per workspace

**Files:**
- Modify: `src/cmo/scheduler.ts`, `src/cmo/engine.ts` (`recoverCmo`), `src/db/seed.ts` (`recoverInterruptedWork` per workspace), `src/cmo/media-link.ts`, `src/app/api/public/media/[token]/route.ts`, `src/app/api/public/media/[token]/[name]/route.ts`, `src/app/api/whatsapp/webhook/route.ts`, `src/app/api/settings/route.ts` (save WhatsApp number mapping), `src/canva/client.ts` (login state per workspace), `src/app/api/canva/callback/route.ts`, `src/ai/llm.ts` (provider-down memory per workspace)
- Test: `tests/workspace-background.test.ts`

**Interfaces:**
- Consumes: Task 2 `whatsappNumbers`, `workspaces.lastActiveAt`.
- Produces: `activeWorkspaces(): Promise<Workspace[]>` (status active, used in the last 30 days, plus the owner); scheduler tick = for each, `runInWorkspace(ws, () => startDueWeeks().then(tick))`, one at a time; `mediaToken(resourceId, format, ttl)` payload gains `w` (workspace id) and `readMediaToken` returns it; `workspaceForWhatsApp(phoneNumberId): Promise<Workspace | null>`.
- [ ] **Step 1: Failing tests**: `a job started in a workspace finishes in that workspace after the request ends`; `the scheduler ticks each active workspace in its own database`; `a public media link opens the file of its own workspace only`; `a WhatsApp message for an unknown number is ignored`; `a Canva sign-in returns to the workspace that started it`.
- [ ] **Step 2–5:** run → FAIL, implement, run all → PASS, commit "Background work, links and webhooks per workspace".

### Task 6: Setup checklist for a new workspace

**Files:**
- Create: `src/app/api/setup/route.ts`, `src/app/(app)/setup/page.tsx`
- Modify: `src/app/(app)/page.tsx` (send a workspace with no AI key to `/setup`), `src/components/shell.tsx` (a "Setup" link with done count)
- Test: `tests/setup.test.ts`, one e2e case in `e2e/app.spec.ts`

**Interfaces:**
- Produces: `GET /api/setup` → `{ items: { id: "company"|"ai"|"images"|"video"|"stock"|"voice"|"publishing"|"whatsapp"; label; done: boolean; required: boolean; href: string }[] }`; `company` and `ai` are required. `href` points to the existing Settings panel or Ember's brand scan.
- [ ] **Step 1: Failing tests**: `a new workspace shows company and AI as not done`; `saving an AI key marks it done`; e2e `a new user signs up and sees the setup checklist`.
- [ ] **Step 2–5:** run → FAIL, implement, run → PASS, commit "Setup checklist for new workspaces".

### Task 7: Admin page

**Files:**
- Create: `src/app/api/admin/route.ts`, `src/app/api/admin/[userId]/[action]/route.ts`, `src/app/(app)/admin/page.tsx`
- Test: `tests/admin.test.ts`

**Interfaces:**
- Consumes: Task 3 `requireAdmin()`.
- Produces: `GET /api/admin` → `{ signupOpen, workspaces: { id, name, ownerEmail, createdAt, lastActiveAt, status, storageBytes }[] }`; `PATCH /api/admin` `{ signupOpen }`; `POST /api/admin/:userId/reset-password` → `{ temporaryPassword }` (bumps tokenVersion); `POST …/disable` and `…/enable` (not allowed on the owner).
- [ ] **Step 1: Failing tests**: `only the admin can open the admin API` (403 for others); `opening sign-up lets new users in`; `a reset password logs the user out everywhere`; `the owner's workspace cannot be disabled`.
- [ ] **Step 2–5:** run → FAIL, implement, run → PASS, commit "Admin page for sign-up and workspaces".

### Task 8: Docker Compose with Postgres, host chosen with the owner

**Files:**
- Modify: `docker-compose.yml` (add `postgres:17-alpine` service with a named volume, healthcheck, app `depends_on`), `.env.example` (`DATABASE_URL=postgres://plinkmind:…@postgres:5432/plinkmind`, `ADMIN_EMAIL`, `MAX_OPEN_WORKSPACES`), `README.md` (Deploying: any Linux server or PC with Docker; Oracle notes corrected to 2 OCPU / 12 GB and the Hyderabad capacity problem; sign-up and admin; backups of the Postgres volume and `data/`), `scripts/backup.sh` (dump `main` and every `ws_*` database)
- Test: `tests/workspace-db.test.ts` gains `names a workspace database safely` (`ws_` + 32 hex characters, rejects anything else)

- [ ] **Step 0:** ask the owner which host to use (own PC with a free tunnel, Oracle if capacity appears, or a small paid server) and add that host's steps to the README.
- [ ] **Step 1–4:** failing test, implement, run all tests plus `docker compose config` (valid), commit "Docker Compose with Postgres per workspace".

### Task 9: Whole-branch check

- [ ] Run `npx tsc --noEmit`, `npx vitest run`, and the e2e suite in `.next-check`; then clean up `.next-check test-results data/e2e data/test-output data/test-files`.
- [ ] Manual check in the browser on a dev server: sign up two users, give one an AI key, confirm the other still has none, and confirm the owner still sees Plinkmind's posts.
- [ ] Commit any fixes; push only when the owner asks.
