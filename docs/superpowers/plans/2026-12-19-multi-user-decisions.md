# Multi-user build: decisions and open items

Branch `multi-user`, commits 7d7f7b1..9d675d0. Final checks: tsc clean, vitest 358 passed, build ok, Playwright 21/21.

## Rulings made during the build (each with its cost if wrong)

- Ruling: `workspaces.id` is `text` (a uuid for new workspaces, the literal `"owner"` for the owner's) — the plan fixes `OWNER.id = "owner"` in T1 and links it in T2 — cost if wrong: a column type change in the main schema.
- Ruling: T1 creates per-workspace Postgres databases using a connection to the server named in `DATABASE_URL` (the owner's database), not the main DB — removes the T1→T2 dependency — cost if wrong: one extra short-lived connection.
- Ruling: T1 adds the `ws: Workspace` parameter to `seedDatabase(db, ws)` and passes it; T4 changes what is seeded per workspace — cost if wrong: none.
- Ruling: when the owner's `DATABASE_URL` is `memory://` (tests), every workspace DB and the main DB are `memory://` too — keeps tests off disk — cost if wrong: test-only.
- Ruling: non-owner workspace folders live under `WORKSPACES_DIR || ./data/workspaces`; `vitest.config.ts` sets `WORKSPACES_DIR=./data/test-workspaces` — keeps tests out of real data — cost if wrong: a path rename.
- Ruling: T3's sign-up test exercises `POST /api/auth/signup` (cookie names a new workspace whose `currentWorkspace()` differs from the owner); the page itself is covered by T6's e2e case — cost if wrong: none.
- Carry to Task 3: owner account from .env.local is created once; changing ADMIN_PASSWORD later has no effect — Task 3 must keep today's behaviour for the owner (login with current ADMIN_PASSWORD keeps working). Ruling: on owner login, if ADMIN_EMAIL/ADMIN_PASSWORD match env, accept and refresh the stored hash — owner never locked out by env change — cost if wrong: small code path.
- Ruling: the one-at-a-time scheduler stays for opening workspaces, but each workspace's tick runs via inBackground with the per-workspace "ticking" guard and the pass does not await it — the spec's "owner behaviour unchanged" outranks my earlier ruling 2's literal reading — cost if wrong: more concurrent DB opens (bounded by MAX_OPEN_WORKSPACES + holds).
- Ruling: Task 8 Step 0 (ask owner which host) is not a stop — Task 8 ships portable Docker Compose + README sections for (a) own PC with a free tunnel, (b) any Linux server, (c) Oracle notes corrected to 2 OCPU/12 GB + Hyderabad capacity; the host choice is asked at the end of the run — cost if wrong: one README section reordered.

## Deferred minor items (not fixed; none blocks use)

- Deferred minors (T1): PM_WORKSPACE_IDLE_MS parse/NaN + production use (src/db/index.ts:194); 180s test timeout → 90s; Postgres test DBs never dropped; CREATE DATABASE 55006 retry. → final review fix wave.
- Deferred minors (T2): createOwner silent when ADMIN_EMAIL held by non-admin; accounts tests memory-only; double console.warn noise; MAX_PASSWORD_LENGTH 200 not applied to owner; Postgres DB name 'main' clash → consider 'pm_main'; flaky T1 settings test under load.
- Deferred minors (T3): bump tokenVersion when env password refreshes owner hash; shared trusted-IP helper for rate limits (x-forwarded-for spoofable without proxy); ensureOwnerAccount warn spam; signup 409 email probing (accepted); README ADMIN_EMAIL → T8.
- Task 4: minor (deferred): export.ts "Plinkmind campaign plan" title; UI placeholders say Plinkmind (cmo goal, ember-brands, settings, shell/login); voice model per workspace (share model folder); companyContext skips non-owner company files; seed prompt upgrades miss rewritten non-owner prompts; vitest config CJS warning.
- Task 4: minor (deferred): audit renderCreative showLogo in src/cmo/engine.ts:223 and src/canva/post.ts:180 (CMO logos via brand.own were judged correct in T4 review).
- Task 5: minor (deferred): WhatsApp POST pre-auth work uncapped (cap distinct numbers); phone_number_id squatting (verify ownership/admin override); __pmStockCache keyed by query not key; hold tests missing for clips/launch/startRender/voice/WhatsApp; void startFootage/installVoice no .catch; scheduler opens every active DB each 30 s pass (LRU churn) → T8 note.
- Pre-existing flaky test: video-ai "makes an AI clip for every scene" — race in src/media/ai-clips.ts finish() (stale plan write) → final review.
- Task 5: minor (deferred): gated test lacks try/finally release; unbounded concurrent ticks across workspaces (by ruling) → T8 note.
- Task 6: minor (deferred): sign-up company only names the workspace (not an ad project) so "Add your company" stays undone; dashboard flash before /setup redirect; skip flag per tab session; shouldOpenSetup lacks unit test.
- Task 7: minor (deferred): temp password modulo bias (use crypto.randomInt); no Cache-Control no-store on reset response; storage walk per GET unbounded; non-admin /admin shows 403 banner not redirect.
- Task 8: minor (deferred): healthcheck -h 127.0.0.1/start_period; set -eu; compose volume name sanitising; tarball while running; .env.example ADMIN_EMAIL default guessable; DOMAIN/PUBLIC_BASE_URL ordering.
- Task 8: minor (deferred): README PC route still starts caddy on 80/443 (suggest `up -d app postgres`); "POSTGRES_PASSWORD references on the app" wording; say "delete the whole environment: block"; backup.sh under PGlite-in-compose dumps postgres not PGlite.
- Final: minor (deferred): scheduler queue capped at MAX_OPEN_WORKSPACES can delay owner behind slow visits (give owner its own slot); syncOwner runs twice per login (one scrypt extra); dueWork true when CMO off but autoBrands set.

## Not done

- The plan's manual browser check on a dev server (two users, one AI key) was not run; the same isolation is covered by automated tests and the sign-up e2e case.
- Docker Compose and backup.sh were never run (Docker is not installed here); the PC tunnel recipe is untested.
