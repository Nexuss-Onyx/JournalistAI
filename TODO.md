# JournalistAI — Comprehensive Upgrade Todo List

## Status: Most work is markdown / skill / system-prompt creation. Only `/reinforce` needs new code.

---

## Phase 1: Markdown Skill & Prompt Upgrades (High Priority — No Code)

### 1.1 `prompts/system-prompt.md` — Man Utd fan voice + accuracy
- [ ] Man United family tone: natural, passionate Red fan talking to fellow Reds — NOT a robot
- [ ] NO laughing/joking at start of posts (no 🤣, no "madness" framing)
- [ ] No politics / no club-ownership gossip unless direct football transfer story
- [ ] No auto `#NEW` / `#UPDATE` / `#ጥሩ_እይታ` — hashtags rare, only when source explicitly says so
- [ ] Football-only, everyday Ethiopian Amharic, casual singular he/she verbs

### 1.2 `prompts/translation-transliteration.md` — Accuracy fixes
- [ ] Fix cited errors: ክሊኒካል for ቂጨካኝ; ተጋጣሚህ for ከባላንጣህ; ካስተናገድክ for ከቀመስህ; ኮንሳ for ቆንጆ; አይደለም for አልሆነም
- [ ] መልሱኝ → "ወደ ጫካው መልሱኝ" (not ጁንገሉ which confuses)
- [ ] አላቸው? not አላቸውን? (modern natural, not bible)
- [ ] INEOS not አይኤንኢኦኤስ; ግሌዘሮች not ግላይዞች
- [ ] ለመውረድ not ለወረድ ትግል; በርናባው not በበርናቤኡ; ሊያወጣ not ሊወጣ; ክለቡን በገንዘብ not ወደ ክለቡ ገንዘብ
- [ ] መውረዢ for አድርጌ/መስቀል (not መስቀል)
- [ ] Remove all AI meta-laughing and "madness" framing
- [ ] Club-natural not political; easy for a normal teen to understand
- [ ] Filter noise like ከቦርንማوث (Bayern Munich garble)

### 1.3 `prompts/final-journalist-system-prompt.md` — Formatting archetypes
- [ ] `#NEW`/`#UPDATE` ONLY when source itself explicitly marks it — never auto-prepend
- [ ] Natural archetypes for Man Utd fan voice, human spacing, minimal hashtags
- [ ] No robot formatting; real human Telegram journalist polish

### 1.4 `prompts/final-journalist-skill.md` — Archetype guide
- [ ] Man Utd fan archetypes; beautiful spacing; rare source-based hashtags only

### 1.5 `prompts/coherence-auditor-{system,skill}.md` — Pre-publish Amharic audit
- [ ] Catch all cited Amharic errors before publishing (spelling, nicknames, verb agreement, calques)

### 1.6 `prompts/consistency-verdict-{system,skill}.md` — Dedup + link continuation
- [ ] Today-only dedup, link separated coach statements, reject redundant sources

### 1.7 `prompts/agi-admin-{system,skill}.md` — AGI director (Ander Herrera persona)
- [ ] Man Utd fan admin persona; Ethiopian time (EAT + 6-hour clock) awareness
- [ ] **Block all autonomous posting 00:00–01:00 EAT** — in skill/prompt, BEFORE LLM reaches (no code block needed)
- [ ] Today-only news: notice before the hour, tell AGI to stop after ~5 min
- [ ] Self-aware coherent AGI: edit/continue/interconnect posts, merge duplicates, keep better version

### 1.8 `prompts/pre-agi-verdict-{system,skill}.md` — Factual accuracy gate
- [ ] Reject filtered noise, verify against originalText, reject factual errors

### 1.9 `prompts/triage-{system,skill}.md` — Today-only clustering
- [ ] Cluster today's posts only; reject stale/old news (< 24 hours)

---

## Phase 2: Good Morning / Good Night Posts (Markdown + Minimal Code)

- [ ] Good Morning: dynamic from model (not static), wish well, promote group + links, natural Man Utd voice
- [ ] Good Night: dynamic from model, wish good night + one coherent flowing bullet day summary + group promotion links at bottom
- [ ] No timestamps, no "በከሰአቱ", no generic time/location indicators
- [ ] Group promotion block (append to GM/GN posts):
  - ግሩፓችን @Man_united_ethio_fans_group
  - የፎቶ ቻናላችን https://t.me/+hktBjWsqFv5lNjU0
  - የጎል ቻናላችን https://t.me/+LgcQJWI36JZhZmY0
  - የዩትዩብ ገጻችን https://www.youtube.com/live/ALv4pOFnpZc?si=WU_q4ehfHC2KeYaR
  - የቲክቶክ ገጻችን https://vt.tiktok.com/ZSpNX1uyg/

---

## Phase 3: `/reinforce` Feedback System (CODE — the main coding task)

- [ ] Add `reinforcementFeedback` type to `src/types.ts`
- [ ] Add reinforcement CRUD to `server/diskStorage.ts` (save/load/list/clear, persisted on /data)
- [ ] Create `server/reinforcement.ts` — load feedback, build reinforcement system prompt, apply to all AI stages
- [ ] Add `/api/reinforce` POST route in `server.ts` — admin-only, reply to post/channel comment, accept natural language feedback, store structured
- [ ] Wire reinforcement feedback into every AI stage (translation, consistency, coherence, final journalist, AGI director) via system prompt injection

---

## Phase 4: Build, Deploy, Verify

- [ ] `npx tsc --noEmit` passes
- [ ] `npm run build` succeeds
- [ ] `wasmer deploy --non-interactive --build-remote` succeeds
- [ ] Verify `/api/health`, `/api/status`, `/api/cron/refresh`, `/api/reinforce` on live Wasmer URL
