# Production readiness

Last checked: 26 December 2026. "Fixed automatically" means the gap was found and closed in this check.

| # | Standard | Status | What is there |
|---|---|---|---|
| 1 | CDN and static files | **Fixed automatically**, CDN itself: **Awaiting user input** | Build files have a hash in their name and are cached for a year (`immutable`). Brand files are cached for a day. Answers with private data are `private, no-store`. Caddy compresses with zstd and gzip. A CDN needs your domain on Cloudflare, see [CDN](#cdn) |
| 2 | Database indexes | **Fixed automatically** | Every foreign key has an index, checked by a test that asks the database itself. Lists and the scheduler have combined indexes on what they filter and sort by. Migration `drizzle/0015_indexes_and_trash.sql` |
| 3 | Code splitting | **Fixed automatically** | Each tab of a brand, the larger settings tabs and the Markdown reader load only when opened |
| 4 | Connection pooling | **Implemented** | One pool per workspace (owner up to 5, others 2, accounts 3). Idle workspaces close, `MAX_OPEN_WORKSPACES` sets how many stay open |
| 5 | Dark and light look | **Fixed automatically** | Switch in the side menu, remembered by the browser and applied before the page is drawn. Colours come from named tokens in `src/app/globals.css`. The side menu stays dark in both |
| 6 | Toast messages | **Fixed automatically** | One place for the whole app, always present for screen readers (`aria-live`), never blocks the page |
| 7 | Clear form errors | **Partial** | Login, sign-up, setup, adding a brand, limits, Meta, WhatsApp and two-step login show the error under the field and mark it for screen readers. Other forms show one clear message above the button |
| 8 | Undo | **Partial** | Brands, ads and imported numbers: Undo in the toast, and 30 days in Settings, Recently deleted. AI creators ask before they are deleted, and they and Instagram reference screenshots cannot be brought back. Pausing or launching in Meta is not undone from here |
| 9 | Two-step login (2FA) | **Fixed automatically**, turning it on: **Awaiting user input** | Authenticator app codes (TOTP, `otplib`), 10 one-time recovery codes. The secret is encrypted, recovery codes are hashed, each code works once, guessing is limited, other devices are logged out. Optional for each person |
| 10 | Row-level security | **Implemented** in another way | Each workspace has its own database, so a query cannot reach another customer's rows. That separates more strictly than row policies inside one shared database. Row policies are not used: the app's role owns the tables and would skip them. Tests cover the separation |
| 11 | Webhook signatures | **Fixed automatically** | WhatsApp, the only incoming webhook: HMAC-SHA256 over the raw body, constant-time compare. New: calls older than 7 days or from the future are refused (Meta retries for up to 7 days), and a repeated message is handled once |
| 12 | Dependency updates | **Partial** | `npm run audit`: 0 known problems in what runs in production. 4 moderate ones remain in a development tool (`drizzle-kit`); the only fix offered breaks it. `.github/dependabot.yml` proposes updates weekly once it is on GitHub |
| 13 | Error tracking | **Fixed automatically**, Sentry: **Awaiting user input** | Server, background and browser errors go to `data/logs/errors.jsonl` and the Admin page, with environment and version. Keys, passwords, emails and phone numbers are removed first. Also sent to Sentry when `SENTRY_DSN` is set |
| 14 | Feature flags | **Fixed automatically** | Four typed switches on the Admin page: background work, posting, launching ads, AI video. They count within 5 seconds, without a new build. `FLAG_*` in the environment wins |
| 15 | Health checks | **Fixed automatically** | `/api/health` (is it running) and `/api/health/ready` (databases, files and login key). They say only yes or no. Docker uses the second one |
| 16 | Staging first | **Fixed automatically**, filling it in: **Awaiting user input** | `npm run staging` runs a separate copy on port 3001 with its own data and build. It never receives the keys in `.env.local`, refuses the real database, and does not post or advertise. Templates: `.env.example`, `.env.staging.example`, `.env.production.example` |

Also added: security headers on every page (no embedding in other sites, no type guessing, HTTPS only once seen).

## Not verified here

- Light look: checked on the dashboard, CMO, settings, admin and calendar pages, and by a contrast calculation of the colours. Other pages use the same colours but were not looked at.
- The Docker files were changed but not run on this computer.
- Sending to the real Sentry, a real Cloudflare CDN and a real phone's authenticator app. Tests use stand-ins that follow the same formats.
- The migrations were run on new and older test databases, not on your live data. Back up `data` first, see below.

## What only you can do

1. **Back up, rebuild and restart.** Stop the app, copy the `data` folder, then run `npm install`, `npm run build` and `npm start`. The database updates itself at the start.
2. **Turn on two-step login** for the owner account: the Profile page (your name at the bottom of the menu). Keep the 10 recovery codes on paper.
3. **`SENTRY_DSN`** (optional, there is a free plan): make a Next.js project in your own sentry.io account, copy its DSN into `.env.local`, and restart.
4. **Domain and CDN** (optional): add `plinkmind.tech` in your own Cloudflare account, then run `cloudflared tunnel login` and make a named tunnel to `http://localhost:3000`. Put the address in `PUBLIC_BASE_URL`. Moving the domain's name servers affects the main website, so copy its existing DNS records first.
5. **Staging**: copy `.env.staging.example` to `.env.staging`, fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `AUTH_SECRET`, then run `npm run staging:build` and `npm run staging`.

Never put passwords or keys in a chat or in Git. `.gitignore` keeps every `.env` file out except the empty templates.

## CDN

With a Cloudflare tunnel or proxied DNS record, Cloudflare caches the build and brand files by itself, because the app sends the right headers. Leave the caching level on Standard. Do not add a "Cache Everything" rule: pages and API answers are private to each person.

## Releasing a change

1. Try it on staging: `npm run staging:build`, `npm run staging`, http://localhost:3001.
2. Run `npm run typecheck`, `npm test`, `npm run audit`, and the browser tests.
3. Back up (`scripts/backup.sh`, or copy `data`).
4. Set `APP_RELEASE` to the commit, build and restart. Check `/api/health/ready`.
5. If something goes wrong, turn that part off on the Admin page first, then look at Latest errors there.
