# Plinkmind AI Marketing

One workspace for Plinkmind's AI marketing team. The Marketing Commander takes an objective, plans the work, assigns specialist agents, passes their real outputs between them, reviews the results and returns one package. Marketing only: sales negotiation, deal closing and pipeline management are out of scope.

## Start in 5 steps

You need [Node.js 22](https://nodejs.org). Nothing else has to be installed.

```bash
npm install
npm run setup      # creates .env.local and prints your login password
npm run build
npm start          # open http://localhost:3000
```

For development with live reload, use `npm run dev` instead of the last two commands.

Then:

1. Log in with the password that `npm run setup` printed.
2. Open **Settings**, then **AI provider**. Choose a provider and paste its key.
3. Open **Integrations** and select **Test connection**.
4. Open **Marketing Commander** and describe what you need.

## Choosing an AI provider

| Provider | Cost | Note |
|---|---|---|
| Google Gemini | Free tier with rate limits | Google may use free-tier prompts to improve its products, so avoid confidential material |
| Groq | Free plan with rate limits | Good speed |
| OpenRouter | Some models are free | Pick a model marked free |
| Ollama | Free, runs on your computer | Private. Speed depends on your hardware |
| OpenAI, Anthropic | Paid per use | Optional |

Limits and model names change, so check the provider's page. On free plans, keep **Tasks running at once** at 1 in Settings. If a provider hits its per-minute limit, the app waits and tries again by itself.

## Environment variables

`npm run setup` creates these for you in `.env.local`. See `.env.example` for all of them.

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | Yes | Login password |
| `AUTH_SECRET` | Yes | Signs logins and encrypts saved keys. If it changes, saved keys must be entered again |
| `DATABASE_URL` | No | Empty uses the built-in database in `./data/pg`. Set `postgres://...` for Supabase or another server |
| `STORAGE_DIR`, `MAX_UPLOAD_MB` | No | Where files go, and the upload limit |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL` | No | Override the AI provider set on the Settings page |
| `IMAGE_PROVIDER`, `IMAGE_API_KEY`, `IMAGE_MODEL`, `IMAGE_BASE_URL` | No | AI images |
| `TAVILY_API_KEY` | No | Web search for the research agent |
| `PUBLISH_WEBHOOK_URL` | No | Sends approved items to n8n, Make or Zapier |
| `FFMPEG_PATH` | No | Uses your own ffmpeg instead of the bundled copy |

## Database

Migrations run automatically when the app starts. There is no separate step.

- **Local:** leave `DATABASE_URL` empty. Real Postgres (PGlite) runs inside the app and stores data in `./data/pg`.
- **Supabase:** create a project, copy its connection string into `DATABASE_URL`, and restart. Local data is not copied across automatically.
- **After changing `src/db/schema.ts`:** run `npm run db:generate`, then restart.

Back up the `data` folder, or your Postgres database, regularly.

## How to check that agents really collaborate

1. In **Marketing Commander**, send: `Create a 30-second Instagram Reel explaining how WebAR can help furniture retailers.`
2. Watch each agent's token change from waiting to running to completed.
3. Select **See how the agents worked**.
4. In **Agent Collaboration**, select a task to see its input, output and evidence. Under **Messages**, "Results handed over" entries show the actual handoffs.

To see the failure path, enter a wrong API key in Settings and send a task. The error is recorded and **Retry** continues after you fix the key.

## How to check content generation

- **Text:** Content Studio, Create with AI. Then edit, approve, schedule and download as DOCX, Markdown, HTML or TXT.
- **SEO:** SEO and Blog Studio.
- **Images:** Image and Creative Studio, Branded template. This creates a real PNG with no API.
- **Video:** Video and Reels Studio, Generate plan, adjust the scenes, then Render MP4.
- **Results:** Marketing Analytics, then import a CSV with `date`, optional `channel`, and number columns.

## Tests

```bash
npm test                 # unit and integration tests
npx playwright install chromium   # first time only
npm run build && npm run test:e2e # browser tests
```

Tests use `tests/helpers/stub-llm.mjs`, a local server that speaks the OpenAI format, so they need no key and cost nothing. It is never part of the running app. Set `TEST_DATABASE_URL` to run the tests against a real Postgres server.

## Running on Windows

Everything above works in PowerShell. Docker is optional and only needed for the Docker deployment below.

## Deploying

This app needs a **long-running Node server**, because workflows and video rendering run in the background. Vercel-style serverless hosting is not suitable as it stands.

1. Use a small VPS or a container host that supports persistent disks. A `Dockerfile` is included.
2. Set `ADMIN_PASSWORD`, a long random `AUTH_SECRET`, and preferably `DATABASE_URL`.
3. Mount a persistent volume at `/app/data`. Without one, uploaded files disappear on redeploy.
4. Serve it over HTTPS.

```bash
docker build -t plinkmind-marketing .
docker run -p 3000:3000 -v plinkmind-data:/app/data --env-file .env.local plinkmind-marketing
```

Run one instance only. Limits and running workflows are held in that server's memory.

## Project layout

```text
src/
  app/(app)/        The 15 workspace pages
  app/api/          API routes
  ai/               Provider adapter, agent definitions, tools, agent runner
  orchestrator/     Planning, templates, scheduler, handoffs, review, retry
  services/         Resources, content, analytics, exports, integrations
  media/            Template images, AI image adapters, video rendering
  db/               Schema, connection, starting data
  lib/              Login, encryption, settings, storage, file reading
  components/       Shared interface
drizzle/            Database migrations
tests/, e2e/        Automated tests
```

**Add an agent:** AI Agents page, Add an agent. Commander plans can use it immediately.
**Add a provider:** add a function in `src/ai/llm.ts` or `src/media/images.ts`.
**Add cloud storage:** implement `FileStorage` in `src/lib/storage.ts`.
**Add an analytics, publishing or email service:** implement an interface in `src/services/connectors.ts`, then list it in `src/services/integrations.ts`.

## Known limitations

- Direct posting to Instagram, LinkedIn and similar platforms is not built. Publish manually and record the link, or use the webhook.
- Google Analytics, Search Console and email platforms are not connected. Use CSV import and exports.
- Scheduling places items on the calendar. It does not post them, and the webhook is not sent automatically at the scheduled time.
- Video rendering creates slide-style videos from text, images and audio that you supply. AI footage and AI voice-over are not included.
- Library search uses Postgres full-text search for English text, not vector search. Scanned PDFs have no readable text, and agents cannot see inside images or videos.
- There is one login, for a single operator, with no separate user roles.
- Work in progress stops if the server restarts. It is marked as failed and can be retried.
