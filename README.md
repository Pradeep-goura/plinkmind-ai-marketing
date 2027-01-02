# Plinkmind AI Marketing

One workspace for Plinkmind's AI marketing team. The Marketing Commander takes an objective, plans the work, assigns specialist agents, passes their real outputs between them, reviews the results and returns one package. Marketing only: sales negotiation, deal closing and pipeline management are out of scope.

## Start in 2 commands

You need [Node.js 22](https://nodejs.org). Nothing else has to be installed.

```bash
npm install
npm run first-run  # asks for your email, prints your login password, builds and starts
```

Open http://localhost:3000. The next time, `npm start` is enough.

For development with live reload, use `npm run dev` instead of `npm start`. Never run both at once: they share one database, so the second one refuses to open it.

Then:

1. Log in with the password that was printed.
2. Open **Setup**, paste a free AI key and select **Start**. The key is checked before it is saved.
3. Type your first goal. The team plans and makes the work by itself, and never spends money without your yes. To approve plans and posts first, change the AI CMO settings.

New users sign up with a name, email and password, then see the same page with one more question: their website. Everything else, such as image and video providers or publishing accounts, is optional and can be added later.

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
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Yes | The owner's first login. `npm run setup` adds both. Change the password later on the **Profile** page. If you forget it, put a new `ADMIN_PASSWORD` here and restart |
| `AUTH_SECRET` | Yes | Signs logins and encrypts saved keys. If it changes, saved keys must be entered again |
| `DATABASE_URL` | No | Empty uses the built-in database in `./data/pg`. Set `postgres://...` for a Postgres server whose role may create databases (each workspace gets its own `ws_<id>` database, and sign-up data goes in one called `pm_main`) |
| `MAX_OPEN_WORKSPACES` | No | How many workspace databases stay open at once (default 8). Idle ones close and reopen when needed |
| `STORAGE_DIR`, `MAX_UPLOAD_MB` | No | Where files go, and the upload limit |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL` | No | Override the AI provider set on the Settings page |
| `IMAGE_PROVIDER`, `IMAGE_API_KEY`, `IMAGE_MODEL`, `IMAGE_BASE_URL` | No | AI images |
| `VIDEO_PROVIDER`, `VIDEO_API_KEY`, `VIDEO_MODEL`, `VIDEO_BASE_URL` | No | AI video clips (`agnes`, `zhipu`, `gemini`, `fal`, `replicate` or `freefield`) |
| `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID` | No | Launch ads on Meta and read results |
| `TAVILY_API_KEY` | No | Web search for the research agent |
| `PUBLISH_WEBHOOK_URL` | No | Sends approved items to n8n, Make or Zapier |
| `APP_ENV`, `APP_RELEASE` | No | `production` or `staging`, and a version name. Shown with errors |
| `SMTP_USER`, `SMTP_PASSWORD` | No | Sends the code for **Forgot password**. With Gmail: your address and an [app password](https://myaccount.google.com/apppasswords), which needs 2-Step Verification on. For another service also set `SMTP_HOST`, `SMTP_PORT` and `MAIL_FROM` |
| `SENTRY_DSN`, `LOG_DIR` | No | Also sends errors to Sentry; where the error log is kept |
| `FLAG_AUTOPILOT`, `FLAG_PUBLISHING`, `FLAG_AD_LAUNCH`, `FLAG_AI_VIDEO` | No | Emergency switches, `on` or `off` (empty means on). Restart the app after a change |
| `ADMIN_RESET_2FA` | No | `yes` turns off the owner's two-step login at the next start, if the phone and the recovery codes are lost |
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
| Ember | Reads your website and studies competitors before the plan, then makes the ads, video ads included |
| Strategist | Writes the full strategy (diagnosis, positioning, big idea, audiences, funnel, experiments, next weeks), then the posts and ads that carry it |
| Copywriter | Writes the Instagram caption, LinkedIn text, hashtags and on-picture text |
| Reviewer | Checks quality, brand fit and claims; sends drafts back (up to twice) |
| Designer | Makes the picture: your own photos first, then your image provider, then free AI Horde |
| Reel producer | Makes 3 to 5 scene reels with moving pictures and captions |
| Publisher | Posts on time to Instagram and LinkedIn, or sends the post to you on WhatsApp |
| Analyst | Reads Instagram results a day later, reports, and saves lessons for the next goal |
| WhatsApp concierge | Talks to you: goals, approvals, changes and files |

**How much it asks you** (Settings, AI CMO and WhatsApp): never ask (default), approve the plan once, or approve every post. **How posts go out**: sent to you on WhatsApp with the caption and hashtags to upload (default), or posted by itself. The team never spends money: ads are made and rendered, but one only goes live on the Launch tab, when you confirm its budget.

**One command, finished work.** After you send a goal, the team works without a break: brand and research (first goal only, refreshed monthly), strategy, posts, ads, footage and rendered MP4 files. **Download everything** on the goal gives one zip with the strategy, every post with its text, and every ad. If the AI provider's free daily allowance runs out, the goal waits and carries on by itself after the reset. On the first goal the team reads the website named in the goal, or `CMO_WEBSITE` (default plinkmind.tech).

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

### Working for another company

**Your own marketing strategy (optional).** Under the goal box, open **Your own marketing strategy** and type it, or read it from a PDF, Word or text file. The Strategist, the Copywriter, the Reviewer, Ember and the specialist agents then follow it. Each company has its own. Without one, the team writes its own strategy.

Add any company's website under **Brands and ads**, or name the website in the goal. The CMO picks the company in this order: the one chosen next to the goal, a website named in the goal, a brand name in the goal, then the brand added last. Posts, reels and ads then carry that company's name, website and colours, not the Plinkmind logo, and Plinkmind's files, voice and lessons are left out. Finished posts for another company are only handed to you (WhatsApp or download): they never go out on your own Instagram, LinkedIn or blog.

### One campaign a week

**AI CMO and Ads**, then **This week**, plans one campaign per company per week:

1. It reads up to 8 pages of the website and makes a business profile: products, prices, customer types, where the website loses people, and the SEO basics. Prices that are not on the website are left out. SEO is measured by code from the pages; rankings, traffic and speed are not measured.
2. It scores 3 to 5 ideas by how soon they can earn: impact x confidence x ease / 10, times a factor for speed. The AI rates, the app calculates. An idea without evidence cannot have more than 4 of 10 for confidence. Live evidence needs a Tavily key.
3. It plans the week, Monday to Sunday, around the best idea and then **waits for you**, even when the CMO is set to fully automatic. Approve it, ask for changes, choose another idea, or reject it.
4. After approval the team makes the posts, and each one waits for your check before it goes out. The page shows the exact text, files, time and route for every channel. It stops posts that cannot go out (text over the limit, missing file) and points out prices it does not know and phrases on your "never say" list.

Every post has a tracked link per channel (`utm_source`, `utm_campaign` and so on). LinkedIn posts carry it by themselves; the Instagram link is for your bio or a story sticker. A campaign started on a weekend is for the next week. Tick **Plan every week by itself** to start it on Monday at 9:00 while the app runs.

`business_profile.json` and `weekly_campaign.json` are written to `output/campaigns/<week>/<website>/` (set `OUTPUT_DIR` to change the folder). The database is the original; the files are copies to read.

### Buffer

With [Buffer](https://buffer.com) connected, approved posts go out at their time **even when this computer is off**. The app uses Buffer's official API only.

1. Make a Buffer account and connect your Instagram and LinkedIn there. An Instagram professional account posts by itself; on a personal one Buffer only reminds you.
2. Create a key at `publish.buffer.com/settings/api`, and paste it in **Settings, AI CMO and WhatsApp, Buffer**. The app checks it and stores it encrypted.
3. Choose the channels for each company there. A channel belongs to one company.

Only posts you approved yourself go to Buffer. **Take it back** on the week page, or pausing or stopping the goal, removes them again. A post that failed or was deleted in Buffer is not posted another way; you get it to check. Articles and their announcements do not go through Buffer. Buffer's free plan holds 10 scheduled posts per channel; more wait until there is room.

### Canva

On a weekly campaign's page you can change the picture of any finished post that has not gone out. Pictures, stories, carousels and article covers work; reels are edited in Video Studio. A changed post always waits for your approval again.

**Without a connection:** choose **Download to edit**. You get a PowerPoint file with the photo, shade, text and logo as separate layers. Upload it to Canva, edit it, save it as PNG and choose **Upload edited**.

**With a connection:** **Edit in Canva** opens the design directly, and **Bring back from Canva** replaces the picture. The app uses Canva's official API only.

1. Create an app at `canva.com/developers` that anyone on Canva can use, and open Outside Canva, Start integrating.
2. Switch on the permissions and add the redirect address that **Settings, AI CMO and WhatsApp, Canva** shows. On your own computer it starts with `http://127.0.0.1`, because Canva's own guide uses that and not `localhost`.
3. Paste the client ID and secret in Settings, save, and choose **Connect Canva**.

Keep the size the same in Canva. Posts made before this feature have no separate layers, so they open as one flat picture.

### Voice-over and captions

Reels, video ads and Video Studio videos can speak, with captions that follow the voice. In **Settings**, then **Images, video, search and publishing**, download the voice files once (142 MB), choose a voice and listen to a sample. The default is Heart, in American English. New scripts then include a spoken line for each scene.

- The voice is the open Kokoro model (Apache 2.0). It runs on your computer, with no account and no limit. Three voices are English and four are Hindi. The model's makers rate the Hindi voices lower than the best English one.
- Hindi lines must be in Devanagari script. Hindi in Latin letters is read wrongly.
- A scene gets longer if its line needs more time. Your own audio plays quietly under the voice.
- Caption times are worked out from the script and the length of the speech, so they can be off by a fraction of a second.
- Pronunciation uses `espeak-ng`, which has the GPL-3.0 licence. Running the app yourself is fine. Get advice before you give or sell copies of the app to others.

### Voice and rules

Settings, AI CMO and WhatsApp, **Your voice and rules**: what you sell, the offer, your prices, samples of how you write, and what never to say. Every agent reads these, Ember included. On WhatsApp, tell the bot one thing to improve and the whole team keeps it.

## Ember, the ads agent

Ember is on the CMO's team and works on every goal by itself. To direct Ember by hand, open **AI CMO and Ads**, then **Brands and ads**, and pick a brand. The work has five steps:

1. **Brand.** Enter a website. It reads the homepage, up to two product or about pages, and the site's stylesheets, then writes a brand profile (products, audience, voice, benefits, stated proof and offers) and picks the brand colors from the CSS.
2. **Research.** It finds competitors (or uses the ones you name), searches what people say about the category and competitors (Tavily), and, with a Meta token, reads competitors' running ads from Meta's Ad Library, longest-running first. The AI turns this into audiences, angles and gaps.
3. **Ads.** It writes ad concepts across formats: static images (bold, before and after, notes app, brand post), memes and video ads. Statics are drawn on the server for free; AI photos are optional. Video ads get footage for every scene and are rendered to a finished MP4; you can still change clips in Video and Reels Studio. You can also paste a competitor's ad and get original ads that use the same idea. You approve, edit or reject each ad.
4. **Launch.** Approved ads go to Meta in one campaign (website traffic, Meta's automatic audience). The campaign is created **paused**. Nothing spends until you select **Go live** and type the daily budget to confirm, and the budget can never exceed **Highest daily ad budget** in Settings.
5. **Learn.** **Refresh results** reads impressions, spend, CTR, cost per click and result, ROAS, thumbstop and hold rate. Ads with 1,000 or more impressions are compared by ROAS when sales are tracked, otherwise cost per result, otherwise CTR. Winners and losers become lessons that every later batch of ads is written with. Make variations of a winner (each changes one thing), and pause losers with one click.

**Ember, the ads agent.** Each brand page has an activity feed of every real step Ember takes (pages read, searches run, ads drawn, uploads), a stage tracker, and a command box. Type an instruction such as "Make 6 memes for busy parents" and Ember picks the step and starts it. It can scan, research, make ads, remix, design creators and read results. It cannot launch ads or spend money; that always happens on the Launch tab with your confirmation.

**AI creators.** On the AI creators tab, Ember designs fictional, photorealistic presenters for the brand's audiences, each with a detailed look that is repeated in every prompt so they stay recognisable. Use them for **AI creator videos** (UGC-style videos with spoken lines as captions, filmed with any AI video provider) and **AI creator photos** (needs an image provider). Every such ad gets a visible "AI-generated" label burned into the image or every video frame, and a line in its caption, as India's ASCI and Meta expect. Creators present and demonstrate the product; they never claim personal results, because that would be a fake testimonial.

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
| Freefield | `video-t2v` by default (LTX-2.5) | Your own or a rented GPU, no charge per clip. See below |

**Freefield.** [Freefield](https://github.com/neuregex/freefield) is an open-source studio that runs open models on a graphics card you own or rent. It works here for both pictures and clips: choose it as the image provider, the video provider or a backup, then enter its address and passcode in Settings. The Integrations page has a **Test connection** that uses no GPU time. A `trycloudflare.com` address changes every time the studio restarts; until the new one is saved, clips move to the next backup. Each model has its own licence: `z-image` (Apache-2.0) is open, `create-image` (FLUX 3 Klein) allows commercial pictures under $5 million yearly revenue, `video-t2v` (LTX-2.5) under $10 million, and `h3-video` (MiniMax H3) does not allow its videos in the US, EU, UK or South Korea. Only apps that work from a written prompt can be used, so face swap and similar apps are left out.

**Open-source models** (Wan 2.2, LTX-Video, HunyuanVideo, CogVideoX through ComfyUI) need a graphics card with 12 to 80 GB of video memory; free servers such as Oracle's have none. Use them through Replicate or fal.ai, which run the same models per clip.

**Motion without any video service.** Rendering gives every still scene movement on this server: a slow zoom and pan that changes from scene to scene, with the text and logo rising in. Each scene has **Upload photo** (product shots, screenshots, team photos) and **AI image** (uses your image provider), and the render panel has **AI images for empty scenes**. This needs no video API, no key and has no limits, so it always works.

**Free stock video.** Add a free Pixabay key (or a Pexels key, if you have one) in Settings. Each scene then has **Use free stock video (Pexels)**, and the render panel has **Fill empty scenes with free stock video**, which finds a different clip for every scene from its description. Real footage, no queue; each clip credits its creator in the library. Search answers are kept for 24 hours, as Pixabay asks.

**Backup provider.** Google Gemini often blocks videos of realistic people, even fictional ones. Add up to four **Backup video providers** in Settings. When the main provider fails, blocks a clip or reaches its limit, the same clip moves to backup 1, then 2, 3 and 4, until one makes it. A backup can be another provider, or the same provider with a second account's key. On a server they can also be set with `VIDEO_BACKUP_PROVIDER` (backup 1) and `VIDEO_BACKUP2_PROVIDER` to `VIDEO_BACKUP4_PROVIDER`, each with its `_API_KEY`, `_MODEL` and `_BASE_URL`. Every scene also has **Copy prompt**, links to free web tools (Hailuo, Kling, PixVerse, Meta AI) and **Upload clip**, which puts a downloaded video straight into that scene.

Clips are made only when you ask, and **AI video clips per 24 hours** in Settings caps them (10 by default, 0 turns them off). Free web tools such as Hailuo or PixVerse also work: download the clip, upload it to the library, and choose it as a scene's clip. To add a provider, write an object with `submit()` and `check()` in `src/media/ai-video.ts`, and add it to `VIDEO_PRESETS` in `src/lib/settings.ts`.

## Tests

```bash
npm test                 # unit and integration tests
npx playwright install chromium   # first time only
npm run build && npm run test:e2e # browser tests
```

Tests use `tests/helpers/stub-llm.mjs`, a local server that speaks the OpenAI format, so they need no key and cost nothing. It is never part of the running app. Set `TEST_DATABASE_URL` to run the tests against a real Postgres server.

## Staging copy

A second copy of the app to try changes on, with its own data, build and login. It runs on http://localhost:3001 beside the real one, never gets the keys in `.env.local`, and does not post or launch ads.

```bash
cp .env.staging.example .env.staging   # then fill in the first three values
npm run staging:build
npm run staging
```

[PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) lists security, reliability and speed measures, what is still open, and how to release a change.

## Running on Windows

Everything above works in PowerShell. Docker is optional and only needed for the Docker deployment below.

## Deploying

This app needs a **long-running Node server**, because workflows, rendering and ad jobs run in the background. Serverless hosting is not suitable as it stands. Run one instance only.

`docker-compose.yml` runs three containers: the app, Postgres 17 and Caddy (which gets and renews the HTTPS certificate by itself). Postgres holds one database for the owner, one called `pm_main` (accounts, workspaces, sign-up settings) and one `ws_<id>` per workspace. Uploads live in the `app-data` volume and databases in `pg-data`.

**Set up (any host)**

1. Get a machine with Docker and at least 2 GB of memory (see Sizing). Point your domain's A record at its public address.
2. Copy the project there. In the project folder create `.env` from `.env.production.example` and fill in `DOMAIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `AUTH_SECRET` and `POSTGRES_PASSWORD` (make the secrets with `openssl rand -hex 32`; use only letters and digits in `POSTGRES_PASSWORD`). Set `PUBLIC_BASE_URL=https://` plus your domain. Run `chmod 600 .env`. Leave `DATABASE_URL` empty, because compose sets it.
3. Run `docker compose up -d --build`, then open `https://` and your domain. Log in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` to reach the owner workspace.

Anyone can then sign up and gets a private workspace with its own database, keys and files.

**Already have data from running without Docker?** Compose starts a new, empty database in the `pg-data` volume and empty `app-data` files, so your current `data/pg`, `data/files` and `data/voice` are not used. The easy, safe choices:

- Keep running as you do now (`npm start` with `DATABASE_URL` empty). Nothing changes and nothing moves.
- Or use Docker but keep the built-in database: delete the `DATABASE_URL:` line (and the `POSTGRES_PASSWORD` references on the app) from the `app` service's `environment` in `docker-compose.yml`. The app then keeps its database in `/app/data/pg` inside the `app-data` volume. Copy your `data/pg`, `data/files` and `data/voice` folders into that volume before the first start (for example with `docker cp` into a stopped container).
- Moving to the bundled Postgres is manual: dump your current database and restore it into the `plinkmind` database, and copy `data/files` and `data/voice` into the volume. Back up first with `scripts/backup.sh`.

**Sizing.** Every 30 seconds the scheduler visits the owner's workspace, and each other active workspace that may have due work: one with an active mission or a company on weekly campaigns, or one where something happened (a login, a request, a webhook) since its last visit found nothing due. A quiet workspace's database stays closed. At most `MAX_OPEN_WORKSPACES` (default 8) visits run at once, a visit does not count as use, and after each visit the idle databases beyond `MAX_OPEN_WORKSPACES` close (the least recently used first; never the owner's, one still working, or one a person used in the last minute, so people working at once can briefly keep more open). Each open workspace holds up to 2 Postgres connections, the owner's up to 5 and `pm_main` up to 3. For more than a handful of busy workspaces, raise `MAX_OPEN_WORKSPACES` and give Postgres more memory, with `max_connections` above 2 x that number plus 10 and a margin.

**Where to run it.** None of these is guaranteed free or available; check each provider's current terms yourself.

- **Your own Windows PC.** The PC must stay on, awake and online, or the site and all background jobs stop. Install Docker Desktop and run the set-up steps with `DOMAIN=localhost` in `.env`, but start it with the PC override, which opens the app on `127.0.0.1:3000` of this PC only: `docker compose -f docker-compose.yml -f docker-compose.pc.yml up -d --build`. Then install `cloudflared` and run `cloudflared tunnel --url http://localhost:3000`. It prints a temporary `https://....trycloudflare.com` address (it changes every time); put it in `PUBLIC_BASE_URL` in `.env` and run the same compose command again. Caddy is not used on this route: the tunnel talks to the app directly and Cloudflare provides the HTTPS. A named tunnel on your own domain keeps the address fixed. Not tested here.
- **Any Linux server (VPS) with Docker.** Follow the steps above as they are. Open ports 80 and 443 in the provider's firewall and on the server.
- **Oracle Cloud Always Free.** As checked on 2026-12-19: since 2026-06-15 the free Ampere A1 (ARM) allowance is 2 OCPUs and 12 GB of memory in total, and free instances can only be created in your home region. "Out of host capacity" errors are common, and Hyderabad has a single availability domain, so there is nowhere else to try in that region. Ask for 1 OCPU / 6 GB first, then resize up to 2 OCPUs / 12 GB once it exists. `node scripts/oracle-retry.mjs` keeps retrying your Resource Manager stack until Oracle has room; make sure the stack's shape asks for no more than 2 OCPUs and 12 GB. Terms can change, so confirm them in Oracle's console. To use a subdomain such as `agent.plinkmind.tech` while the main site stays on Wix, add an A record with host name `agent` and the server's public IP in Wix (Domains, Manage DNS Records), and open ports 80 and 443 in the Oracle security list and the server firewall.

The app port and Postgres are not published, so only Caddy can reach the app; keep it that way, because the login limit trusts the visitor address Caddy passes on.

**Backups.** Run `scripts/backup.sh` from the project folder. It writes `backups/<date>/` with a dump of the owner database, `pm_main` and every `ws_*` database, plus `files.tar.gz` of uploads (the `app-data` volume, or `data/` without Docker). It prints no passwords. Copy the folder off the machine. Restore one database with `pg_restore -d <name> --clean <file>.dump`. Without Docker and without `DATABASE_URL`, everything is under `data/` (`data/pg`, `data/main`, `data/workspaces`, `data/files`): stop the app and copy the folder.

**Updating.** Replace the project files (keep `.env`) and run `docker compose up -d --build`.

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
- Ads launch on Meta (Facebook and Instagram) only. TikTok and YouTube ads, and direct organic posting, are not built.
- Ads launch with a website-traffic objective. Sales campaigns with a pixel, and detailed targeting, are set up in Ads Manager.
- Results are read when you select Refresh results, not on a timer.
- Library search uses Postgres full-text search for English text, not vector search. Scanned PDFs have no readable text, and agents cannot see inside images or videos.
- There is one login, for a single operator, with no separate user roles.
- Work in progress stops if the server restarts. It is marked as failed and can be retried.
