# JournalistAI — Autonomous Amharic Manchester United Newsroom

**JournalistAI** is a full-stack editorial newsroom and autonomous Telegram channel publisher built for Ethiopian Manchester United supporters (`@united_editor`). It ingests breaking dispatches from monitored Telegram channels via MTProto, deduplicates stories across a rolling 7-day semantic memory, translates and polishes them into everyday spoken Ethiopian Amharic, enforces strict human posting hours on East Africa Time (EAT), and learns continuously from admin `/reinforce` feedback and self-reflective cycle notes.

---

## Core Capabilities

- **Multi-Stage Verified Editorial Pipeline** — Every incoming post passes through deterministic purity filters, cross-channel deduplication, two-step bilingual translation (Source -> Native Football English -> Natural Spoken Amharic), isolated grammar/naturalness auditing, and final journalist polishing before entering the newsroom queue.
- **Batch + Sequential Dual Processing** — Multi-post bursts (2–6 standard items) execute in a single coordinated Gemini batch call while keeping cross-lingual Gate 2b checks and automatic per-post sequential fallback for partial responses or confirmation/continuation modes (`confirm_short`, `confirm_with_new_detail`, `link_continuation`).
- **Self-Aware Autonomous AGI Director (`𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊`)** — Reasons across rolling 7-day `storyMemories` and today's published posts to decide between immediate publishing (`post_now`), upgrading already-published posts with richer verified details (`edit_existing`), chaining multi-part quotes/media via native Telegram replies (`reply_continue`, immediate or deferred), smart daypart slotting (`schedule_slot`), or off-hours deferral (`hold_for_window`).
- **Strict 18-Hour Ethiopian Time Schedule & Dynamic Greetings** — Honors both UTC+3 (`Africa/Addis_Ababa`) and the Ethiopian 12-hour local clock (`ጠዋት / ቀን / ምሽት / ሌሊት`) with zero-LLM deep sleep, pre-dawn deduplication prep, and AI-authored Good Morning (`07:00 EAT` / `1:00 ጠዋት`) and Good Night (`23:50 EAT` / `5:50 ምሽት`) daily summaries.
- **Silent `/reinforce` Admin Feedback Loop** — Channel/group admins reply `/reinforce <feedback>` directly on a Telegram message (or submit via API); an isolated reinforcement agent inspects the post context, structures actionable rules, persists them in `reinforcement-rules.json`, and injects them at runtime into downstream prompts.
- **Hard Idempotency (`PublishGuard`)** — Enforces permanent per-channel dedup across post IDs, normalized content fingerprints, and in-flight mutex locks so duplicate or re-scheduled dispatches can never double-post.

---

## System Architecture

```
Monitored Telegram Channels (MTProto / Web Preview)
        │
        ▼
[0] Intake & Pre-Filters ──► Pure ads/empty noise dropped; captionless media preserved
        │
        ▼
[1] Consistency Verdict (Gate 1) ──► Compare raw dispatch vs rolling 7-day storyMemories
        │                             (approve_new / confirm_short / confirm_with_new_detail / link_continuation / reject)
        ▼
[2-5] Editorial Chain (Batch or Sequential)
        ├── Translate / Transliterate (Source -> Native English -> Spoken Amharic + Memory Metadata)
        ├── Gate 2b Cross-Lingual & Intra-Batch Dedup Re-Check
        ├── Coherence & Naturalness Auditor (Ethiopic script purity, football terms, zero calques)
        └── Final Journalist Polisher (Telegram hierarchy, !!, attribution, stacked watermark)
        │
        ▼
[6] Pre-AGI Enrichment & Factuality Loop (NVIDIA NIM / Gemini fallback)
        │   Verifies originalText vs Amharic claims + exact postedAt freshness (<24h & same EAT day)
        ▼
[7] Autonomous AGI Director (𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊)
        │   Balances EAT clock, self-awareness memory, & rolling agiReflections:
        ├── post_now        ──► PublishGuard ──► Telegram Bot API (Immediate)
        ├── reply_continue  ──► PublishGuard ──► Telegram Reply (Immediate or Deferred Scheduled Slot)
        ├── edit_existing   ──► Telegram editMessageText/Caption + Update storyMemory
        ├── schedule_slot / hold_for_window ──► Scheduled Draft Queue ──► Due Cron Dispatch
        └── skip_reject     ──► Tombstone in deletedPostIds (Kept in 7-day memory only)
```

---

## Hybrid AI Model & Provider Routing

| Pipeline Stage | Primary Provider & Model | Fallback / Failover | Purpose |
| :--- | :--- | :--- | :--- |
| Translation, Coherence, Batch Editorial, Final Polisher, Consistency, Greetings, `/reinforce` | Google Gemini (`gemini-3.5-flash-lite`) | Multi-key pool failover -> `gemini-3.1-flash-lite` | Amharic fluency, football terminology precision, structured JSON outputs |
| Pre-AGI Enrichment (`pre_agi_enrich`) | NVIDIA NIM (`nvidia/nemotron-3.5-super-vl-120b-a12b`) | Automatic fallback to Gemini pool if keys unconfigured/fail | High-volume English semantic claim & entity extraction |
| Pre-AGI Verification Verdict (`pre_agi_verdict`) | NVIDIA NIM (`nvidia/nemotron-3.5-super-vl-120b-a12b`) | Automatic fallback to Gemini pool | Cross-channel duplicate and factual distortion auditing |
| Autonomous AGI Director (`agi_director`) | NVIDIA NIM (`nvidia/nemotron-3-ultra-550b-a55b`) | Automatic fallback to Gemini pool | Global queue orchestration, temporal slotting, reflection learning |

Both providers rotate across comma-separated keys (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, `NVIDIA_API_KEY_1..20`) with per-minute RPM/TPM tracking and automatic rate-limit cooldowns.

---

## End-to-End Post Lifecycle

1. **Channel Ingestion & Raw Queue (`intakeSingleChannelToRawQueue` / `fetchSingleChannelPoll`)**
   - Polls up to 50 monitored Telegram channels via authenticated MTProto (`telegram` / GramJS) with automatic fallback to `t.me/s/<channel>` HTML parsing.
   - Normalizes Telegram `<tg-emoji>` tags and custom glyphs, strips bottom promo links, and rejects standalone ads or empty text.
2. **Gate 1 — Pre-Translation Redundancy (`server/consistencyAgent.ts`)**
   - Evaluates incoming posts chronologically (`messageId` ascending) against the rolling 7-day `storyMemories` ledger.
   - Determines whether a post is brand-new (`approve_new`), second-source corroboration (`confirm_short`, `confirm_with_new_detail`), a multi-part speaker continuation (`link_continuation`), or redundant (`reject_duplicate`, `reject_redundant_source`).
3. **Stages 2–4 — Editorial Chain (`server/editorialPipeline.ts`, `server/batchEditorialAgent.ts`, `server/feedProcessor.ts`, `server/coherenceAgent.ts`, `server/journalistAgent.ts`)**
   - **Batch mode**: Groups 2–6 `standard` posts into one coordinated Gemini request (`runBatchEditorial`) with runtime `/reinforce` rules injected, followed by deterministic coherence/watermark normalization and intra-batch/cross-lingual Gate 2b checks. Any omitted items or non-`standard` directives seamlessly fall back to sequential execution.
   - **Sequential mode**:
     1. *Stage 1 English Pivot*: Rejects spam, off-topic politics, and sourceless blogger opinions; produces literal native English + structured metadata (`summary`, `entities`, `claims`, `uniqueMarkers`, `reportedBy`, `storyKey`).
     2. *Stage 2 Amharic*: Translates strictly from clean English into spoken Ethiopian Amharic using football-native vocabulary (`ቻምፕየንስ ሊግ`, `ክሊኒካል`, `ክሮስ`, casual singular verbs, spaced names).
     3. *Coherence Auditor*: Strips archaic phrasing (`እነሆ`), fixes calques/spelling (`ማንኩኒያኖቹ` -> `ማንቹሪያኖቹ`), eliminates banned template hashtags (`#NEW`, `#UPDATE`), and detects unexpected foreign scripts.
     4. *Final Polisher*: Applies mobile spacing hierarchy, minimal emphasis (`!!`), bracketed source credits, and stacked channel watermarks (`@united_editor\n@united_editor`).
4. **Pre-AGI Enrichment & Verdict Loop (`server/preAgiVerdictAgent.ts`)**
   - Ensures every candidate carries an explicit `originalPostRef` pointer (`postId`, `channelHandle`, `messageId`, `postedAtMs`).
   - Enforces the **Today-Only Freshness Guard**: only dispatches created within the last 24 hours *and* matching the current `Africa/Addis_Ababa` calendar day can be published; older items remain in 7-day memory strictly to prevent repeats.
5. **AGI Autonomous Director (`server/agiAdminAgent.ts`) & `PublishGuard` (`server/publishGuard.ts`)**
   - Ranks the fresh candidate pool (up to 200 items, newest-first), assigns spacing slots, and sends/edits/replies via Bot API (`server/telegramPublisher.ts`) using atomic in-flight claims (`acquire` -> `markSent` / `markFailed`).

---

## 18-Hour Ethiopian Working Schedule & Greetings

All autonomous timing (`getSleepWakePhase` & `getTemporalContext` in `server/agiAdminAgent.ts`) aligns East Africa Time (`Africa/Addis_Ababa`, UTC+3) with the traditional Ethiopian 12-hour clock (`6h` offset):

| EAT Window | Ethiopian Local Clock | Phase | Behavior |
| :--- | :--- | :--- | :--- |
| `06:00 – 06:59` | `12:00 – 12:59 ጠዋት` | `pre_dawn_prep` | LLM deduplication, sorting, and morning queue prep; **zero** channel posts sent |
| `07:00 – 22:59` | `1:00 ጠዋት – 4:59 ምሽት` | `active` | Good Morning greeting posted **first** at `07:00`; normal autonomous publishing |
| `23:00 – 23:49` | `5:00 – 5:49 ምሽት` | `closing_winddown` | Finalizes remaining today items as sleep approaches |
| `23:50 – 23:59` | `5:50 – 5:59 ምሽት` | `closing_grace` | Good Night summary wish (coherent day bullets + 5 promo links, zero timestamps) |
| `00:00 – 00:09` | `6:00 – 6:09 ሌሊት` | `midnight_stop` | Hard no-post settle window |
| `00:10 – 05:59` | `6:10 – 11:59 ሌሊት` | `deep_sleep` | Queue frozen untouched; **zero LLM calls** |

---

## Self-Awareness, Thread Coherence & `/reinforce`

### Self-Awareness & Rolling Reflections (`prompts/self-awareness-memory-skill.md`)
- **`edit_existing`**: When a duplicate story arrives from another monitored source carrying stronger verified numbers, quotes, or details than a previously published message, the Director edits the live Telegram message in place via `editMessageText`/`editMessageCaption` instead of re-posting or silently discarding the upgrade.
- **`reply_continue`**: Chains multi-part manager press conferences, player interviews, or follow-up media seamlessly to the parent Telegram message using `replyToMessageId`—supporting both immediate follow-ups and deferred/scheduled thread slots (`DraftPost.replyToMessageId` preserved across persistence and `processDueScheduledDraftsOnServer`).
- **`agiReflections`**: Compact editorial self-reflection lessons (`agi-reflections.json`) distilled after cycles and fed into subsequent Director runs.

### Silent `/reinforce` Feedback (`server/reinforcement.ts`)
- Authorized channel/group admins (verified via Telegram `getChatAdministrators` or workspace credentials) can reply to any bot post with `/reinforce <instruction>` (e.g., phrasing corrections, terminology rules, or content exclusions).
- The Reinforce Agent interprets natural-language feedback in context, edits/refines rules in `reinforcement-rules.json`, and dynamically renders them into runtime system instructions (`translation`, `coherence`, `journalist`, `consistency`, `pre_agi`, `agi_admin`, `daily_greeting`) without leaking noisy confirmations into public channels.

---

## Persistence & Prompt Library

All operational state is persisted atomically on disk via `server/diskStorage.ts`:

| Store File | Contents |
| :--- | :--- |
| `workspace-state.json` | Feed posts, scheduled/published drafts (`replyToMessageId` & `telegramMessageId`), raw queue, channel baselines, publisher config, `agiState` |
| `story-memories.json` | Rolling 7-day semantic story ledger (`summary`, `entities`, `claims`, `storyThreadId`, `originalPostRef`) |
| `publish-guard.json` | Channel-scoped monotonic idempotency ledger (`postIds` & normalized fingerprints) |
| `reinforcement-rules.json` | Structured admin `/reinforce` feedback rules tagged by target AI stage |
| `agi-reflections.json` | Rolling AGI self-improvement memory notes |
| `telegram-session.json` | MTProto `StringSession` backup for seamless serverless/container restarts |

Prompt and skill definitions live in `/prompts/`:
- `system-prompt.md`, `translation-transliteration.md`
- `consistency-verdict-system-prompt.md`, `consistency-verdict-skill.md`
- `coherence-auditor-system-prompt.md`, `coherence-auditor-skill.md`
- `final-journalist-system-prompt.md`, `final-journalist-skill.md`
- `pre-agi-verdict-system-prompt.md`, `pre-agi-verdict-skill.md`
- `agi-admin-system-prompt.md`, `agi-admin-skill.md`, `self-awareness-memory-skill.md`
- `good-morning-night-system-prompt.md`, `good-morning-night-skill.md`
- `reinforce-system-prompt.md`, `reinforce-skill.md`
- `triage-system-prompt.md`, `triage-skill.md`

---

## API Reference

| Method & Path | Description |
| :--- | :--- |
| `GET /api/health` | Runtime health check, AI pool readiness, MTProto & workspace availability |
| `GET /api/status` | Detailed Gemini/NVIDIA pool capacity, RPM/TPM telemetry, and channel baselines |
| `GET / POST /api/cron/refresh` (`/api/telegram/cron-refresh`) | Automated 5-minute trigger: optional `CRON_SECRET` auth (`Bearer`, `x-cron-secret`, `?secret=`), polls target channels, dispatches due scheduled/reply drafts, and triggers `runAutonomousAgiCycleOnServer` when enabled |
| `POST /api/workspace` / `GET /api/workspace` | Workspace state synchronization across UI and server storage |
| `POST /api/ai/translate` / `POST /api/ai/polish` / `POST /api/ai/adjust` | Direct editorial endpoints for translation, final polishing, and manual adjustments |
| `GET / POST / DELETE /api/reinforce` | Dual-mode `/reinforce` management (Telegram Bot webhook updates + workspace admin CRUD) |
| `GET / POST /api/agi/cycle` | Inspects AGI Director state or manually triggers an autonomous evaluation cycle |
| `POST /api/telegram/*` | MTProto auth flows (phone/QR), channel polling, queue intake, and Bot publishing verification |

---

## Getting Started

### 1. Environment Setup

Copy `.env.example` to `.env` and populate your credentials:

```bash
cp .env.example .env
```

Key environment variables:
- **AI Providers**: `GEMINI_API_KEY` (supports comma-separated keys), optional `GEMINI_MODELS` (`gemini-3.5-flash-lite,gemini-3.1-flash-lite`), optional `NVIDIA_API_KEY` + `NVIDIA_MODEL_ENRICH` / `NVIDIA_MODEL_VERDICT` / `NVIDIA_MODEL_DIRECTOR`.
- **Telegram MTProto**: `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION` (or authenticate interactively via the app).
- **Telegram Bot Publishing**: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_TARGET_CHANNEL` (default `@united_editor`).
- **Automation**: `APP_URL`, optional `CRON_SECRET` to protect `/api/cron/refresh`.

### 2. Install & Run

```bash
# Install dependencies
npm install

# Run development server (Vite + Express on port 3000)
npm run dev

# Run unit test suite (editorial pipeline, deduplication, reinforcement, self-awareness, publish guard, scheduling)
npx tsx --test src/utils/*.test.ts server/*.test.ts

# Typecheck
npm run lint

# Build production bundle (dist/ + server.js)
npm run build

# Start production server
npm start
```

---

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, Motion, Lucide Icons
- **Backend**: Express, TypeScript (`tsx` in dev, `esbuild` bundle in production)
- **AI SDKs**: `@google/genai`, OpenAI-compatible NVIDIA NIM client (`server/providerRouter.ts`)
- **Messaging**: GramJS (`telegram`) MTProto client + Telegram Bot API
