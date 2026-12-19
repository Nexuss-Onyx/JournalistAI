# JournalistAI — Comprehensive Upgrade Todo List

## Scope Rule: Markdown / Paperwork First
Most items below require **substantial, high-precision markdown upgrades** (system prompts, skill references, audit checklists, and real Before → After benchmarks). Only the `/reinforce` feedback feature (Phase 3) and dynamic Good Morning / Good Night trigger wiring (Phase 2) require new application code.

---

## Priority 1 — Accuracy & Native Natural Amharic (Markdown Upgrades — Active Focus)

### 1.1 General Voice & Anti-Robot / Anti-Bible Rules (`prompts/system-prompt.md`)
- [x] Enforce **football-only everyday tone** — sounds like a normal Ethiopian football fan talking to a teen/friend, NEVER politics, legal prose, or academic bureaucracy
- [x] Enforce **modern spoken/written Amharic**, NEVER Bible-style or archaic endings (drop `-ን` on questions like `አላቸውን?` → `አላቸው?`, drop `እነሆ`, avoid stiff `ወደሚሻው` when `ወደሚፈልገው` / `ወደሚገባው` fits)
- [x] Require **natural, non-robotic football headers** (short, punchy, crystal-clear headlines a normal fan instantly gets — no clunky `"በቅብብሎቹ ወደፊት እየመራው ነው"` patterns)
- [x] Enforce **context-first idiom & reference translation** (translate meaning & cultural context instead of blind phonetic loanwords like `ጁንገሉ` when `ጫካው` is clear)
- [x] Enforce **whole-sentence comprehension self-check**: read every headline and sentence back as an Ethiopian teen fan; if ANY phrase is confusing (`ከዚህ ሰልፍ አስቀድሞ`, `የከፍተኛ ከ18 ዓመት በታች`), rewrite cleanly from the true English meaning
- [x] Keep strict direct speech (`«...»` / `"..."`), casual singular `he`/`she` verbs (`ቢያደርገውም`, `ጽፏል`, `አለ`), and pure Ethiopic output hygiene
- [x] **Item 3 — Man United Family Voice & Zero Self-Mocking**: act as a true, loyal Red fan posting for the Man United family — NEVER put `🤣`/`😂`/`😅`/`🤡`/`💀` at the start of statements or laugh/joke at Manchester United's pain, bad runs, or rival criticism (`ማት ሎው`, `"መጥፎ ሩጫ መስበር / ያ ሰባሪ ሆኖ የተገኘው"`)
- [x] **Item 4 — Ban auto-hashtags (`#NEW`, `#UPDATE`, `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ`)** from code patterns, default templates, and `BREAKING_PATTERNS`

### 1.2 Translation & Football Transliteration Skill (`prompts/translation-transliteration.md`)
- [x] Contextual idiom rule: `"take me back to the jungle"` (Rooney jungle show context) → **`ወደ ጫካው መልሱኝ።`** (NOT confusing `ወደ ጁንገሉ መልሱኝ።`)
- [x] Football opponent/concede terms: `ከባላንጣህ` → **`ተጋጣሚህ`**; `ከቀመስህ` → **`ካስተናገድክ`** ("concede goals" = `ግብ ማስተናገድ`, NOT "taste goals")
- [x] Natural football stats & headers (Shea Lacey `xT` example): replace robotic `"የሚጠበቀው አደጋ (xT) ... በዋናነት በሚያደርጋቸው ቅብብሎች አማካኝነት ነው"` with clear, human fan-friendly Amharic phrasing
- [x] Modern interrogatives (no Bible-style `-ን`): `አላቸውን?` → **`አላቸው?`**, `ነውን?` → **`ነው?`**, `ይሆናልን?` → **`ይሆናል?`**, `ይችላልን?` → **`ይችላል?`**; replace stiff `ወደሚሻው` with **`ወደሚፈልገው`** / **`ወደሚገባው`**
- [x] Strip nonsense modifier calques: `የከፍተኛ ከ18 ዓመት በታች` → **`ከ18 ዓመት በታች (U18)`** (never invent/copy meaningless `የከፍተኛ` in front of age groups)
- [x] Relegation zone & streak clarity: `በውረድ ቀጠና` → **`በወራጅ ቀጠና`**; `ከዚህ ሰልፍ አስቀድሞ` (bad calque of "prior to this run") → **`ከዚህ ተከታታይ ጉዞ በፊት`** / **`ከእነዚህ ተከታታይ ጨዋታዎች በፊት`**; explain the full matchday stat clearly so the entire post makes instant sense
- [x] Football tier terminology: `ወደ ታችኛው ክፍል` → **`ወደ ታችኛው ሊግ`** (NEVER generic `ክፍል` = school grade/room/department)
- [x] Natural opinion lead-ins: replace bloated `"አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ"` with crisp **`የእኔን ሐሳብ ከጠየቁኝ`** / **`እኔ ምን እንደምፈልግ ከጠየቃችሁኝ`**
- [x] Owner funding & relegation infinitive grammar: `ወደ ክለቡ ገንዘብ እያፈሱ` → **`ክለቡን በገንዘብ እየደገፉ`**; `[ለወረድ ትግል]` → **`ለመውረድ`** / **`ከመውረድ ለመዳን`**
- [x] Fix all Item 2 football terms, names, transliteration & tense errors:
  - `በቂ ጨካኝ` → **`ክሊኒካል`** ("clinical" finishing)
  - `በኳንሳህ` → **`ኮንሳ`** (player pronunciation/spelling as Ethiopian football experts say it)
  - `ፈቃደኛ አልሆነም` → **`ፈቃደኛ አይደለም`** (present tense accuracy: "is not willing to sell")
  - `ሪሻርሊሶን` → **`ሪቻርልሰን`** (popular player Richarlison)
  - Mixed-script Arabic corruption `ከቦርንማوث` → **`ከቦርንማውዝ`** (plus deterministic pre-strip filter in `server/prompts.ts` so `وث` never gets silently chopped into `ቦርንማ`!)
  - `በመስቀል ኳሶች` → **`በክሮስ ኳሶች`** / **`ክሮሶች`** (football crosses — NEVER religious `መስቀል`!)
  - `የግላይዘሮች` / `ግላይዞች` → **`ግሌዘሮች`**
  - `አይኤንኢኦኤስ` → **`INEOS`** (clean universal acronym beats awkward spelled-out Ethiopic)
  - `ማቴኡስ` → **`ማትያስ`**
  - `በበርናቤኡ` → **`በርናባው`** (`በበርናባው`)
  - `ሊወጣ` → **`ሊያወጣ`** (causative: transfer could **cost** ~£10m, NOT "go out")

### 1.3 Coherence Auditor System Prompt & Skill (`prompts/coherence-auditor-{system-prompt,skill}.md`)
- [x] Pre-publish audit catches ALL newly cited native Amharic errors (word choice, headers, Bible-style `-ን`, `የከፍተኛ`, `ሰልፍ`, `ክፍል`, `ከቀመስህ`, `ከባላንጣህ`, `ጁንገሉ`, `እያፈሱ`, `ለወረድ`, `xT` robot prose)
- [x] Add full real Before → After benchmarks for every cited example
- [x] Enforce the **Teen Football Fan Readability Test** (every header and paragraph must make immediate sense on first read)
- [x] Add **Sport vs. Politics Register Gate** and **Modern Amharic vs. Bible-Style Gate**

### 1.4 Final Journalist System Prompt & Skill (`prompts/final-journalist-{system-prompt,skill}.md`)
- [x] Upgrade headline writing rules so headers sound natural, punchy, and native to Ethiopian football fans (never robotic word-for-word summary headlines)
- [x] Enforce teen-friendly everyday football phrasing, modern interrogatives (`አላቸው?` not `አላቸውን?`), clean tense/infinitive/preposition grammar, and rare strictly source-based hashtags
- [x] Ensure polish pass never re-introduces archaic words, political phrasing, or bloated calques while breaking walls of text cleanly

### 1.5 Pre-AGI Verdict System Prompt & Skill (`prompts/pre-agi-verdict-{system-prompt,skill}.md`)
- [x] Add semantic meaning & comprehensibility accuracy checks to the factual gate (flag posts where bad literal calques invert or obscure the meaning, such as `ሰልፍ` for "run of games", `ከቀመስህ` for "conceding goals", `ክፍል` for "league", or garbled modifiers)
- [x] **Item 4 — Editorial Eligibility ("What NOT to Post")**: reject off-topic politics (`ኔታንያሁ`), sourceless blogger POV (`አሊቤክ ሳብዴኖቭ`), stale live-match fragments (`27ኛው ደቂቃ... 0:0`), and senseless holiday/engagement fluff (`«የገና ዛፍን እወዳለሁ?...»`)
- [x] **Item 4 — Non-blocking foreign-script warning & resend**: detect letters outside English (ASCII Latin) and Amharic (Ethiopic) at final polish without blocking, trigger one warning resend, and attach `scriptWarning` if any remain
- [x] Strengthen today-only freshness (`<24h` & same EAT day, latest 200 newest-first, 7-day memory dedup-only) and noise-filtering checks

### 1.6 Consistency Verdict System Prompt & Skill (`prompts/consistency-verdict-{system-prompt,skill}.md`)
- [x] Clarify 7-day memory is strictly for dedup/no-repeats while only today's fresh news (`<24h` & same EAT day) is eligible for publishing; link separated coach statements, reject redundant sources

### 1.7 AGI Admin System Prompt & Skill (`prompts/agi-admin-{system-prompt,skill}.md`)
- [x] Man Utd fan admin persona (`𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊`); Ethiopian time (EAT + 6-hour clock) awareness
- [x] Block all autonomous posting during sleep hours (`00:00–07:00 EAT` / `6:00 ሌሊት–1:00 ጠዋት`), wind-down notice (`23:00 EAT` / `5:00 ምሽት`), warning (`23:50 EAT` / `5:50 ምሽት`), closed deep sleep with zero LLM calls (`00:10–06:00 EAT` / `6:10–12:00 ሌሊት`), pre-dawn prep hour (`06:00–07:00 EAT` / `12:00–1:00 ጠዋት`), and Good Morning first hook at `07:00 EAT` (`1:00 ጠዋት`) — 18-hour working day
- [x] Today-only news enforcement (`<24h` & same EAT calendar day, latest 200 sorted newest-first, 7-day memory kept for zero repeats, reject 2-day-old Crystal Palace `ስብስብ` lineup)
- [x] Single-post-ID + content-fingerprint + in-flight publish guard (`server/publishGuard.ts`) wired across all 5 publishing paths
- [x] Self-aware coherent editing/merging/interconnecting of posts (`prompts/self-awareness-memory-skill.md`, `edit_existing` richer-duplicate upgrade, `reply_continue` consecutive speaker/media reply threads, rolling `agiReflections` self-improvement loop)

### 1.8 Triage System Prompt & Skill (`prompts/triage-{system-prompt,skill}.md`)
- [x] Prioritize today's posts only; flag stale/old news (`>= 24h` or previous EAT calendar day)

---

## Priority 2 — Good Morning / Good Night Posts (Markdown + Minimal Code)
- [x] Good Morning: dynamic AI post (`prompts/good-morning-night-{system-prompt,skill}.md` + `server/dailyGreetingAgent.ts`), warm natural Man Utd voice, group promotion block, fires FIRST at `07:00 EAT` (`1:00 ጠዋት`)
- [x] Good Night: dynamic AI post, good-night wish + one coherent flowing bullet-point day summary + group promotion links at bottom, fires in closing window before `00:00 EAT` (`6:00 ሌሊት`)
- [x] No timestamps, no `በከሰአቱ`, no generic time/location indicators (enforced in prompt + deterministic stripper `stripTimeLocationPhrases`)
- [x] Group promotion links block (guaranteed exact 5 verbatim via `ensurePromoLinksFooter`):
  - ግሩፓችን `@Man_united_ethio_fans_group`
  - የፎቶ ቻናላችን `https://t.me/+hktBjWsqFv5lNjU0`
  - የጎል ቻናላችን `https://t.me/+LgcQJWI36JZhZmY0`
  - የዩትዩብ ገጻችን `https://www.youtube.com/live/ALv4pOFnpZc?si=WU_q4ehfHC2KeYaR`
  - የቲክቶክ ገጻችን `https://vt.tiktok.com/ZSpNX1uyg/`

---

## Priority 3 — `/reinforce` Feedback System (Code Task)
- [x] Add `ReinforcementRule` / `ReinforcementScope` / `ReinforcementStage` types to `src/types.ts`
- [x] Add reinforcement persistence (`reinforcement-rules.json`) to `server/diskStorage.ts` (atomic load/save, isolated from main state overwrites)
- [x] Create `server/reinforcement.ts` + `prompts/reinforce-{system-prompt,skill}.md` — silent edit-then-save agent, quote-and-reply parsing, seed-once starter rules, and stage-filtered runtime rendering
- [x] Add `GET /api/reinforce`, `DELETE /api/reinforce/:id`, and dual-mode `POST /api/reinforce` (Telegram Bot webhook + authenticated workspace admin API) in `server.ts`
- [x] Wire reinforcement feedback into every AI stage via runtime system prompt injection (`setReinforcementBlockProvider` in `server/prompts.ts`)

---

## Priority 4 — Verification & Release
- [x] `npx --yes tsx --test src/utils/*.test.ts server/*.test.ts` passes
- [x] `npx tsc --noEmit` & `npm run build` pass after any future code changes
- [ ] Live deployment verification of `/api/health`, `/api/status`, `/api/cron/refresh`, `/api/reinforce`
