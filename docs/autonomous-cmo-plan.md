# Autonomous CMO: implementation plan

Status: **approved on 16 December 2026**. Phases 1 to 4 are built; phases 5 to 7 are not. Phase 4 was tested against an imitation of Buffer, not with a real account yet. Free-tier facts were checked on 16 December 2026.

## 1. Recommendation

Build this **inside the existing Plinkmind app**, not as a new Python project. The app already does roughly half of the spec: it reads a website, researches competitors, writes a strategy, makes posts, carousels, reels and ads, learns from results and has approval steps. A Python rewrite with LangGraph would rebuild all of that before adding anything new.

The spec allows "a clean typed orchestrator", and the app has one in `src/cmo/engine.ts`. It resumes after a restart and is covered by tests.

| Spec asks for | In the app today | Work needed |
|---|---|---|
| Website deep dive | Brand, products, audience, tone, colours | Pricing, objections, typography, SEO baseline, funnel gaps, JavaScript-only pages |
| Market research | Competitors, customer complaints, personas, angles | Trends, competitor offers, saved evidence per claim |
| Quick-cash opportunities | None | New scoring engine |
| One strategy per week | Goals can run at any time, several at once | One locked campaign per company per week, 7-day plan, UTM links |
| Gate 1, strategy approval | Exists as an optional setting | Make it the default for weekly campaigns |
| Branded graphics | Own templates, made locally | Canva connection on top |
| Video | Storyboard, AI clips, stock footage, FFmpeg render | Voice-over and timed captions |
| Buffer scheduling | None. Posts go to Instagram and LinkedIn directly | New connection |
| Gate 2, queue review | One post at a time | One screen for the whole week |
| Analytics | CSV import, Instagram and Meta Ads numbers | GA4, Search Console, Buffer metrics, attribution |
| Learning memory | A list of text lessons | Scored memory that affects the next strategy |

## 2. Where the plan differs from the spec

| Spec | Plan | Reason |
|---|---|---|
| Python, SQLite or DuckDB | TypeScript, PGlite | PGlite is also a free local database stored in a folder. It already holds your data. |
| Playwright fallback that operates the Buffer website | Official Buffer API only | The API is included in Buffer's Free plan. Buffer's terms restrict robots and crawlers, and a bot would need your saved login. |
| Playwright fallback that operates the Canva website | Official Canva API, with the app's own templates as fallback | Canva prohibits automated extraction in its MCP rules. A blocked account would cost you your designs. |
| Edge-TTS voice | Kokoro, running locally | Edge-TTS is an unofficial client, and Microsoft's public answers do not clearly allow commercial use. Kokoro is an open model that lists Hindi. |
| Whisper captions for every video | Captions timed from our own script | We write the voice-over, so the words are already known. Whisper is only useful for audio you upload. |
| Google Veo free endpoint | Agnes AI and BigModel, which you already use | Veo has no free tier in the Gemini API. |
| Remotion or MoviePy | The existing FFmpeg renderer | It already works. Remotion is only free for up to 3 people. |
| DuckDuckGo search and Reddit scraping | Tavily plus public RSS feeds | DuckDuckGo has no official web search API. Reddit requires approval, and a contract for commercial use. |

## 3. Architecture

```mermaid
flowchart TD
  URL[Company website] --> A1[1. Business analyst<br/>business_profile.json]
  A1 --> A2[2. Market research<br/>and quick-cash scoring]
  MEM[(strategy_memory)] --> A3
  A2 --> A3[3. Weekly strategist<br/>exactly one campaign]
  A3 --> G1{{Gate 1: approve the strategy}}
  G1 -- change it --> A3
  G1 -- approved --> A4[4. Production]
  A4 --> C1[App templates or Canva<br/>graphics and carousels]
  A4 --> C2[AI clips, stock, voice-over,<br/>FFmpeg video]
  C1 --> G2{{Gate 2: review the week's queue}}
  C2 --> G2
  G2 -- remake one asset --> A4
  G2 -- approved --> A5[5. Buffer<br/>scheduled posts]
  A5 --> A6[6. Analytics<br/>GA4, Search Console, Buffer]
  A6 --> CC[CMO Command Center]
  CC -- decisions and feedback --> MEM
  A6 -- wins and losses --> MEM
  CC -- mid-week pivot --> A3
```

Rules that always hold:

- One active campaign per company per week, enforced by the database.
- Nothing reaches Buffer before Gate 2.
- No step spends money. Ad budgets still need you to type the amount.
- Another company's posts never go to Plinkmind's channels. Each company chooses its own Buffer channels.
- Missing key: the step uses its fallback and says so. Sample numbers are always labelled, never mixed with real ones.

## 4. Scoring quick-cash opportunities

Each opportunity gets Impact, Confidence and Ease from 1 to 10, plus the expected days until revenue.

`score = (Impact × Confidence × Ease) ÷ 10 × speed`

| Days to revenue | Speed |
|---|---|
| 7 or fewer | 1.5 |
| 8 to 14 | 1.25 |
| 15 to 30 | 1.0 |
| More than 30 | 0.6 |

The app calculates the score, not the AI. Every opportunity must link to its evidence, and Confidence is capped at 4 without any. The engine returns 3 to 5 quick-cash levers. Past results in `strategy_memory` can move a score by at most 25% in either direction, so one lucky week does not take over.

## 5. Folder structure

```text
src/
  cmo/
    engine.ts              existing, gains the weekly states
    weekly/
      profile.ts           business_profile.json
      opportunities.ts     research evidence and scoring
      strategist.ts        weekly_campaign.json and the 7-day plan
      memory.ts            scored lessons
      pivot.ts             mid-week change of direction
      utm.ts               tracked links
  integrations/
    content-studio/        one interface: app templates, Canva
    buffer/                channels, uploads, schedule, metrics
    analytics/             ga4.ts, search-console.ts, google-auth.ts
  media/
    voice.ts               local voice-over
    captions.ts            timed captions
  app/(app)/cmo/
    command-center/        KPIs, attribution, controls
    week/[id]/             Gate 1 brief and Gate 2 queue
scripts/cmo.mjs            commands the skills call
.agent/skills/             analyze-business, plan-week, produce-and-queue, cmo-review
output/campaigns/2026-W52/ finished files and previews, not in git
```

## 6. Database

New tables, added by a migration that keeps all current data. Every table also has `id` and `created_at`.

| Table | Main columns |
|---|---|
| `business_profiles` | `ad_project_id`, `version`, `profile` (JSON), `seo` (JSON), `funnel_gaps` (JSON) |
| `opportunities` | `ad_project_id`, `title`, `kind`, `impact`, `confidence`, `ease`, `days_to_revenue`, `score`, `evidence` (JSON), `status` |
| `weekly_campaigns` | `ad_project_id`, `mission_id`, `opportunity_id`, `week_start`, `brief` (JSON), `status`, `approved_at`, `pivoted_from` |
| `cmo_decisions` | `campaign_id`, `post_id`, `kind` (approve, reject, override, regenerate, pivot, feedback), `note` |
| `strategy_memory` | `ad_project_id`, `dimension` (hook, format, angle, channel, time), `value`, `weight`, `samples`, `last_result` |
| `post_metric_snapshots` | `post_id`, `source`, `taken_at`, `reach`, `likes`, `comments`, `shares`, `saves`, `clicks` |
| `web_metrics_daily` | `ad_project_id`, `date`, `source`, `utm_campaign`, `utm_content`, `sessions`, `conversions`, `revenue`, `impressions`, `clicks`, `query` |

Added columns:

- `cmo_posts`: `tracked_links`, `buffer_posts` (JSON), `approved_at`, `creative` (what each picture was made from), `canva` (the design's id). The first comment is made from the call to action and the tracked link.
- `ad_projects`: `buffer_channels` (JSON), `ga4_property_id`, `search_console_site`

The one-campaign rule:

```sql
CREATE UNIQUE INDEX one_campaign_per_week
  ON weekly_campaigns (ad_project_id, week_start)
  WHERE status NOT IN ('rejected', 'pivoted');
```

## 7. Free-tier stack and limits

| Service | Free limit | What it means here |
|---|---|---|
| [Buffer](https://buffer.com/pricing) | 3 channels, 10 scheduled posts per channel | Enough for one post a day on 3 channels |
| [Buffer API](https://developers.buffer.com/guides/api-limits.md) | 150 requests per 15 minutes, 600 per day, up to 3,000 per 30 days | Far more than one weekly campaign needs |
| Buffer first comment | Listed as not included on Free | Links go in the caption. The first comment is written for you to paste. |
| [Buffer metrics](https://developers.buffer.com/guides/post-metrics.html) | Updated daily, 31-day window on Free. Buffer calls them experimental. | The app saves a daily copy, so history is kept |
| [Canva autofill](https://www.canva.dev/docs/connect/autofill-guide/) | Canva Pro, Teams or Enterprise. Free is not listed. | On Canva Free, the app makes the graphic. Importing it as an editable design needs a test, because Canva does not state which plans may import. |
| [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/quotas) | 200,000 tokens per day per property | A daily sync uses very little |
| [Search Console API](https://developers.google.com/webmaster-tools/limits) | 1,200 queries per minute per site | No practical limit |
| [Tavily](https://docs.tavily.com/documentation/api-credits.md) | 1,000 credits per month | Research is saved and reused through the week |
| Agnes AI, BigModel | Free for now, often busy | Stock footage fills in, as it does today |
| Kokoro, FFmpeg | No service limit, they run on your PC | Uses your processor |

Buffer accepts the media file directly, according to its developer guide, and publishes from its own servers. So scheduled posts would go out **with your PC switched off**, and LinkedIn would work without the token you are missing. Another Buffer page says media must be at a public link, so phase 4 tests this first.

## 8. Build phases

Each phase ends with passing tests and something you can use.

| Phase | What you get | Needs from you |
|---|---|---|
| 1. Profile and opportunities | Full business profile and 3 to 5 scored quick-cash ideas | Nothing |
| 2. Weekly campaign | Monday plan, Gate 1, 7-day calendar, tracked links | Nothing |
| 3. Voice and captions | Videos that speak, in English or Hindi | Choose a voice from samples |
| 4. Buffer and Gate 2 | Review the week once, then it is scheduled | Buffer account and API key |
| 5. Canva (built, not yet tried with a real Canva account) | Designs editable in Canva, or as a downloaded file | Your own Canva app: client ID and secret. |
| 6. Analytics and memory | Command Center with real numbers, learning, mid-week pivot | GA4 and Search Console access |
| 7. Skills and dry run | Four commands, full run on a sample website, walkthrough with screenshots | Nothing |

My working time is roughly 1 to 2 hours in total, mostly test and build runs. That excludes your account setup and waiting for free AI services.

## 9. Risks

| Risk | Plan |
|---|---|
| Hindi voice quality or licence is not good enough | Test first in phase 3. Until then, videos stay captioned and silent. |
| Caption links on Instagram cannot be tapped | Put the tracked link in the bio, and give each channel its own tracking code |
| A few posts a week is too little data to prove what works | Show the sample size, and limit how far memory can move a score |
| ROI needs to know what a sale or lead is worth | Use GA4 revenue when it exists. Otherwise you enter a value per lead. |
| The same post goes out twice, from Buffer and from the direct connection | Each channel uses one route only |

## 10. Choices already made, unless you say otherwise

1. Extend the current app instead of starting again in Python.
2. Both gates are on by default. Today's fully automatic mode stays available for single goals.
3. No website bots for Buffer or Canva.
4. API keys are entered by you in Settings, where they are stored encrypted.
