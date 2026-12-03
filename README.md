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

## Backup AI provider

Free AI providers are often busy. In Settings, AI provider, add a **backup** from a different company (for example Gemini as main, Groq or Mistral as backup). When the main one is busy, down or out of its free allowance, every agent switches to the backup by itself and goes back to the main one ten minutes later. A wrong API key is never hidden this way: it is shown so you can fix it. The backup can also be set with `LLM_BACKUP_PROVIDER`, `LLM_BACKUP_API_KEY`, `LLM_BACKUP_MODEL` and `LLM_BACKUP_BASE_URL`.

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
| `VIDEO_PROVIDER`, `VIDEO_API_KEY`, `VIDEO_MODEL`, `VIDEO_BASE_URL` | No | AI video clips (`agnes`, `zhipu`, `gemini`, `fal` or `replicate`) |
| `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID` | No | Ads Studio: launch ads on Meta and read results |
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
- **AI video clips:** add a provider in Settings, then open **Generate an AI clip for this scene** under any scene. The finished clip is saved to the library and placed in that scene. Any video in the library can also be a scene's clip, including footage made with a free web tool and uploaded.
- **Results:** Marketing Analytics, then import a CSV with `date`, optional `channel`, and number columns.

## AI CMO

The **AI CMO** page runs marketing for you from a single goal, such as "grow Plinkmind's reach this week". A team of agents does the work and talks in a shared team room you can watch:

| Agent | Job |
|---|---|
| CMO | Leads, decides, hands out work |
| Strategist | Turns the goal into a plan: objective, audience, pillars, KPIs and a posting schedule |
| Copywriter | Writes the Instagram caption, LinkedIn text, hashtags and on-picture text |
| Reviewer | Checks quality, brand fit and claims; sends drafts back (up to twice) |
| Designer | Makes the picture: your own photos first, then your image provider, then free AI Horde |
| Reel producer | Makes 3 to 5 scene reels with moving pictures and captions |
| Publisher | Posts on time to Instagram and LinkedIn, or sends the post to you on WhatsApp |
| Analyst | Reads Instagram results a day later, reports, and saves lessons for the next goal |
| WhatsApp concierge | Talks to you: goals, approvals, changes and files |

**How much it asks you** (Settings, AI CMO and WhatsApp): approve the plan once (default), approve every post, or never ask. **How posts go out**: sent to you on WhatsApp with the caption and hashtags to upload (default), or posted by itself. The CMO never spends money: it makes organic posts only.

The CMO keeps every step in the database, so a restart picks up where it left off. A scheduler inside the server wakes it every 30 seconds (set `CMO_TICK_MS` to change it, or `CMO_SCHEDULER=off` to stop it).

### WhatsApp bot

Uses Meta's official WhatsApp Cloud API, so your number is not at risk of a ban. Create a Business app at developers.facebook.com, add WhatsApp, and enter the token, phone number ID, app secret and a verify token in Settings. Set Meta's webhook to `https://<public address>/api/whatsapp/webhook`, subscribe to `messages`, and message the bot once. The bot only talks to the owner's number, and every webhook call must carry Meta's signature.

WhatsApp only lets a bot write freely within 24 hours of your last message. Messages after that wait until you write again; an approved template (Settings) can nudge you to reply.

Things you can send: a goal ("plinkmind ki reach badhani hai"), "status", "approve", changes to a plan, "pause", "resume", "stop", "post by yourself from now on", and photos or files, which are saved to the library and used in the next posts.

### Instagram and LinkedIn

**Instagram** uses the Meta token from Meta Ads, plus the Instagram account ID; the token needs `instagram_basic`, `instagram_content_publish` and `pages_read_engagement`. Instagram downloads each post from this app, so the app needs a **public address** (Settings): a domain or the Cloudflare tunnel link. Files are shared through signed links that expire after 6 hours. Instagram allows 100 API posts a day.

**LinkedIn** posting as yourself needs a token with `w_member_social` (the self-serve "Share on LinkedIn" product). Posting as the company page needs `w_organization_social`, which LinkedIn grants only after approving your app for its Community Management API. LinkedIn tokens last 60 days.

### Free pictures and video

* **AI Horde** is available as an image provider (Settings, Images): free and volunteer-run, no key needed, but a picture can take a few minutes. The CMO also falls back to it when no other provider works.
* **Puter** appears on each scene in Video and Reels Studio as **Make with Puter**. It runs video models such as Kling or Hailuo in your browser on your own Puter account, which pays for them under Puter's terms. It needs a signed-in browser, so the CMO cannot use it on its own.

### Formats and channels

Besides pictures and reels, the CMO makes **stories** (one vertical picture for Instagram stories), **carousels** (3 to 6 slides, posted as an Instagram carousel and a multi-picture LinkedIn post) and **SEO articles** with a cover picture. Articles are committed to a GitHub Pages (Jekyll) blog and then posted on dev.to with the blog as the original (canonical) link. Connect both under Settings, AI CMO and WhatsApp, then tick them under Channels. Articles go out by themselves whatever the publishing setting; Instagram and LinkedIn follow it.

## Leads and Outreach

The growth team runs the loop *find, record, act, verify, follow up*. Each routine runs on its own schedule once you switch the team on, or by hand with **Run now**, and every run is kept in the run log.

| Routine | What it does |
|---|---|
| Social posts | Web search (Tavily) for recent public posts on Threads, X, LinkedIn and Facebook from people asking for what you sell. The Lead scout keeps real buyers only, drafts a public reply in your voice, and sends hot ones to you on WhatsApp at once. You post the reply yourself: these sites do not allow automatic replies to strangers. |
| Founders | Finds startup founders through web search and reads each company's website for a contact email. |
| Local businesses | Lists businesses by place and category from OpenStreetMap (free), checks each website for real gaps (no https, not mobile-friendly, no WhatsApp button, slow, no search description) and drafts a message that names them. The first place in your list is covered fully before the next. Without an email you get a ready WhatsApp message to send from your phone. |
| Brands | Finds brands with creator or partner programs, or add brands by hand. |
| Sending | Sends approved emails from **your own mailbox** (SMTP), with your footer, the company profile attached if chosen, and a plain opt-out line, within the daily limit. |
| Follow-ups | Follows up in the same thread after a set number of days, up to the limit, then closes the lead as no reply. |
| Inbox | Reads new mail (IMAP, read-only). Replies get a drafted answer sent to you on WhatsApp to approve; anything on your "hand these to me" list always waits for you. Bounces and "unsubscribe" replies block the address for good. |
| Daily report | The day in one table at the time you choose (midnight by default), on WhatsApp and in the run log, with hot leads, waiting replies, and everything stuck or failed with what unblocks it. A failing routine also tells you at once, once per failure. |

**Voice and rules** (Setup tab): what you sell, the offer, your prices, samples of how you write, what never to say, and what to hand to you. Every agent, the CMO team included, reads these. On WhatsApp, tell the bot one thing to improve and the whole team keeps it.

**Safety rules built in:** each person and (by default) each company is contacted once; bounced and opted-out addresses are never used again; first emails wait for your approval unless you switch to automatic; the daily cap keeps your mailbox trusted (start around 20 to 30). For Gmail, use an app password; Gmail allows about 500 emails a day. Follow your country's rules on business email (India's IT rules, and the CAN-SPAM and GDPR rules for contacts abroad): write only to business addresses with a relevant offer, and honour opt-outs, which the team does automatically.

## Ads Studio

Ads Studio is an ads agent in five steps, on the Ads Studio page:

1. **Brand.** Enter a website. It reads the homepage, up to two product or about pages, and the site's stylesheets, then writes a brand profile (products, audience, voice, benefits, stated proof and offers) and picks the brand colors from the CSS.
2. **Research.** It finds competitors (or uses the ones you name), searches what people say about the category and competitors (Tavily), and, with a Meta token, reads competitors' running ads from Meta's Ad Library, longest-running first. The AI turns this into audiences, angles and gaps.
3. **Ads.** It writes ad concepts across formats: static images (bold, before and after, notes app, brand post), memes and video ads. Statics are drawn on the server for free; AI photos are optional. Video ads become video projects with AI clip prompts, so you can add clips and render them in Video and Reels Studio. You can also paste a competitor's ad and get original ads that use the same idea. You approve, edit or reject each ad.
4. **Launch.** Approved ads go to Meta in one campaign (website traffic, Meta's automatic audience). The campaign is created **paused**. Nothing spends until you select **Go live** and type the daily budget to confirm, and the budget can never exceed **Highest daily ad budget** in Settings.
5. **Learn.** **Refresh results** reads impressions, spend, CTR, cost per click and result, ROAS, thumbstop and hold rate. Ads with 1,000 or more impressions are compared by ROAS when sales are tracked, otherwise cost per result, otherwise CTR. Winners and losers become lessons that every later batch of ads is written with. Make variations of a winner (each changes one thing), and pause losers with one click.

**Ember, the ads agent.** Each brand page has an activity feed of every real step Ember takes (pages read, searches run, ads drawn, uploads), a stage tracker, and a command box. Type an instruction such as "Make 6 memes for busy parents" and Ember picks the step and starts it. It can scan, research, make ads, remix, design creators and read results. It cannot launch ads or spend money; that always happens on the Launch tab with your confirmation.

**AI creators.** On the AI creators tab, Ember designs fictional, photorealistic presenters for the brand's audiences, each with a detailed look that is repeated in every prompt so they stay recognisable. Use them for **AI creator videos** (UGC-style storyboards with spoken lines, rendered with any AI video provider) and **AI creator photos** (needs an image provider). Every such ad gets a visible "AI-generated" label burned into the image or every video frame, and a line in its caption, as India's ASCI and Meta expect. Creators present and demonstrate the product; they never claim personal results, because that would be a fake testimonial.

**Posting it yourself.** Every ad has Download, All sizes and Copy caption. **Export approved** downloads a zip with each ad in feed size (1080 × 1350, for Instagram and Facebook) and vertical size (1080 × 1920, for Reels, Stories, TikTok and YouTube Shorts), plus `captions.csv` and a caption file per ad. Post them on any platform by hand.

Rules built in: no invented reviews, testimonials, numbers or customers; AI characters are never presented as real customers; competitor wording is never copied; no fake or "warmed" social accounts.

### Connecting Meta

In Meta Business Settings, add a system user, give it your ad account and Page, connect a Business-type app from developers.facebook.com, and generate a token with `ads_management`, `ads_read`, `pages_read_engagement`, `pages_manage_ads` and `business_management`. Enter it with the ad account ID and Page ID in Settings, under Meta Ads, then select **Test connection** on the Integrations page. The test only reads.

Meta's Ad Library API lists ordinary (non-political) ads only when they ran in the EU, and it needs your Facebook identity to be confirmed. Without it, paste competitor ads from facebook.com/ads/library into Remix.

## AI video clips

| Provider | Model setting | Note |
|---|---|---|
| Agnes AI | `agnes-video-2.5-flash` by default | **Free for a limited time** (list price about $0.025 a second at 720p). Key from platform.agnes-ai.com. 4 to 12 second clips, 9:16 for reels. Agnes can end the offer, so keep a backup |
| Zhipu BigModel | `cogvideox-flash` by default | **Free.** Sign up at bigmodel.cn (may need a phone number). Lower quality than paid models |
| Google Gemini | `gemini-omni-1.2-flash` by default | Paid. Uses the Interactions API. Google shut down the Veo 3.1 preview models in the Gemini API on 22 October 2026 |
| fal.ai | The model's endpoint id | Paid. Many models; add extra inputs as JSON in Settings |
| Replicate | `owner/model-name`, or `owner/model-name:version` | Paid. `wan-video/wan-2.2-t2v-fast` (Wan 2.2) costs about $0.05 a clip and is the cheapest good backup |

**Open-source models** (Wan 2.2, LTX-Video, HunyuanVideo, CogVideoX through ComfyUI) need a graphics card with 12 to 80 GB of video memory; free servers such as Oracle's have none. Use them through Replicate or fal.ai, which run the same models per clip.

**Motion without any video service.** Rendering gives every still scene movement on this server: a slow zoom and pan that changes from scene to scene, with the text and logo rising in. Each scene has **Upload photo** (product shots, screenshots, team photos) and **AI image** (uses your image provider), and the render panel has **AI images for empty scenes**. This needs no video API, no key and has no limits, so it always works.

**Free stock video.** Add a free Pixabay key (or a Pexels key, if you have one) in Settings. Each scene then has **Use free stock video (Pexels)**, and the render panel has **Fill empty scenes with free stock video**, which finds a different clip for every scene from its description. Real footage, no queue; each clip credits its creator in the library. Search answers are kept for 24 hours, as Pixabay asks.

**Backup provider.** Google Gemini often blocks videos of realistic people, even fictional ones. Add a **Backup video provider** in Settings: when the main provider fails or blocks a clip, the same clip is tried once with the backup automatically. Every scene also has **Copy prompt**, links to free web tools (Hailuo, Kling, PixVerse, Meta AI) and **Upload clip**, which puts a downloaded video straight into that scene.

Clips are made only when you ask, and **AI video clips per 24 hours** in Settings caps them (10 by default, 0 turns them off). Free web tools such as Hailuo or PixVerse also work: download the clip, upload it to the library, and choose it as a scene's clip. To add a provider, write an object with `submit()` and `check()` in `src/media/ai-video.ts`, and add it to `VIDEO_PRESETS` in `src/lib/settings.ts`.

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

This app needs a **long-running Node server**, because workflows, rendering and ad jobs run in the background. Serverless hosting is not suitable as it stands. Run one instance only.

The simplest setup is a VPS with Docker. `docker-compose.yml` runs the app behind Caddy, which gets and renews the HTTPS certificate by itself.

1. Get a VPS with Ubuntu and at least 2 GB of memory. Point your domain's A record to its IP address.
2. Copy the project to the server, then in the project folder create `.env` with `DOMAIN`, `ADMIN_PASSWORD` and `AUTH_SECRET` (for example from `openssl rand -hex 32`), and run `chmod 600 .env`.
3. Run `docker compose up -d --build`, then open `https://` and your domain.

**Free server with a Wix domain.** An Oracle Cloud "Always Free" Ampere A1 server (2 cores, 12 GB since June 2026, ARM) runs this fine. To use a subdomain such as `agent.plinkmind.world` while the main site stays on Wix: in Wix, open Domains, then Domain Actions, then Manage DNS Records, and add an A record with host name `agent` and the server's public IP. Put `DOMAIN=agent.plinkmind.world` and `PUBLIC_BASE_URL=https://agent.plinkmind.world` in `.env`. Open ports 80 and 443 in the Oracle security list and in the server firewall.

The database and uploads live in the `app-data` volume. Run `scripts/backup.sh` to save a copy to `backups/`. To update, replace the project files (keep `.env`) and run `docker compose up -d --build` again. The app port is not published, so only Caddy can reach it; keep it that way, because the login limit trusts the visitor address Caddy passes on.

For a quick free test from your own computer, run the app and then `cloudflared tunnel --url http://localhost:3000`. The link changes every time and stops when your computer does.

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
**Add a provider:** add a function in `src/ai/llm.ts`, `src/media/images.ts` or `src/media/ai-video.ts`.
**Add cloud storage:** implement `FileStorage` in `src/lib/storage.ts`.
**Add an analytics, publishing or email service:** implement an interface in `src/services/connectors.ts`, then list it in `src/services/integrations.ts`.

## Known limitations

- Direct posting to Instagram, LinkedIn and similar platforms is not built. Publish manually and record the link, or use the webhook.
- Google Analytics, Search Console and email platforms are not connected. Use CSV import and exports.
- Scheduling places items on the calendar. It does not post them, and the webhook is not sent automatically at the scheduled time.
- AI voice-over is not included. AI clips are silent in the final video; the sound comes from the audio you choose.
- Ads Studio launches on Meta (Facebook and Instagram) only. TikTok and YouTube ads, and direct organic posting, are not built.
- Ads launch with a website-traffic objective. Sales campaigns with a pixel, and detailed targeting, are set up in Ads Manager.
- Results are read when you select Refresh results, not on a timer.
- Library search uses Postgres full-text search for English text, not vector search. Scanned PDFs have no readable text, and agents cannot see inside images or videos.
- There is one login, for a single operator, with no separate user roles.
- Work in progress stops if the server restarts. It is marked as failed and can be retried.
