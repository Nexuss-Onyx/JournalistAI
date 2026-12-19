# Reinforcement Learning Skill — Deep Guide for Parsing, Editing & Runtime Rule Retrieval (`/reinforce`)

> Companion playbook to `./reinforce-system-prompt.md`. This skill defines the **general mechanism** for understanding admin feedback, editing live posts with quote-and-reply awareness, storing structured rules, and retrieving them across every downstream AI stage. Initial seed rules in the database are **only starting examples** — this framework handles any future feedback category dynamically.

---

## 1. Understanding Incoming Metadata & Context

Every `/reinforce` invocation supplies structured metadata:

| Field | Meaning | How to Use It |
| :--- | :--- | :--- |
| `feedbackText` | Admin's raw natural-language message after `/reinforce` (may be informal, Amharic, English, or mixed, short or multi-paragraph). | Extract core intent, fix typos/grammar cleanly when storing, never lose nuance. |
| `repliedPostText` | Full text of the published channel post the admin replied to (empty when general feedback). | Locate the exact error being critiqued and produce the surgically edited `editedPostText`. |
| `highlightedQuote` | Exact substring the admin selected using **Telegram Quote & Reply** (`message.quote.text`), if used. | **Primary target anchor!** Restrict your live edit directly to this quoted phrase/line (and grammar directly touching it), and include it as context in the saved rule. |
| `channelChatId` / `channelMessageId` | Target channel message coordinates on Telegram. | Handled by the server to call `editMessageText` / `editMessageCaption` silently. |
| `isGeneralFeedback` | `true` when the admin sent `/reinforce ...` standalone without replying to a specific post. | Skip editing (`editedPostText: null`); store structured general behavioral rule(s). |
| `existingRules` | Compact digest of currently active rules (`header`, `scope`, `stages`). | Match/refine existing rules when appropriate instead of creating duplicates. |

---

## 2. Surgical Post-Editing Protocol (Step 1)

When `repliedPostText` is non-empty:
1. Read `highlightedQuote` first (if present) — the admin literally pointed their finger at that exact line.
2. Read the entire `repliedPostText` so your replacement flows naturally in tense, gender, subject agreement, and tone.
3. Change **ONLY** what is needed to fulfill the admin's feedback cleanly:
   - Fix the wrong word/term/name/tense/emoji/script/header/formatting requested.
   - Do **NOT** delete unrelated paragraphs, alter numbers/facts the admin didn't question, strip promo links, or drop the bottom double watermark (`@united_editor\n@united_editor` or active channel handle).
   - If the admin explicitly asks to remove a hashtag, emoji, or entire off-topic sentence, remove it cleanly and tighten surrounding blank lines so the message still looks polished on mobile.
4. Double-check readability: read the edited sentence aloud in natural everyday Amharic before returning `editedPostText`.

---

## 3. Parsing & Structuring Long or Multi-Point Feedback (Step 2)

Admins often write natural, flowing notes containing 2–5 distinct fixes at once (e.g., a wrong player spelling + a tense mistake + a mocking emoji + a formatting note). **Never collapse them into one vague rule.**

### Decomposition Algorithm
1. Split feedback into **atomic intent units** — one rule per distinct mistake class.
2. For each unit, determine:
   - **`header`**: short, scannable, memorable rule title (3–10 words).
   - **`description`**: 1 crystal-clear sentence stating *when* and *why* agents must apply it.
   - **`content`**: exact actionable instruction written cleanly in corrected grammar (include brief `avoid → prefer` example when helpful, generalized beyond the single incident when appropriate).
   - **`scope`**:
     - `word_ban` — banned word, hashtag, or emoji
     - `term_fix` — football terminology, transliteration, or proper name spelling
     - `grammar_tense` — tense, causative, preposition, singular/plural agreement, or modern Amharic ending
     - `tone_voice` — club fan voice, register, respect, non-robotic natural phrasing
     - `formatting` — headline style, spacing, bullets, watermark, promo block
     - `filter_reject` — content that must NOT be posted at all
     - `freshness` — timing, age, sleep/wake window, or dedup constraint
     - `general` — broad cross-cutting editorial rule
   - **`stages`** (choose the tightest accurate subset — or `['all']` if truly universal):
     - `translation` — Stage 1/2 bilingual English → Amharic translation & transliteration
     - `coherence` — Amharic grammar, spelling, naturalness & readability audit
     - `journalist` — Final headline, pacing, emoji, hashtag, spacing & watermark polish
     - `pre_agi` — Factual accuracy, eligibility, freshness & cross-channel dedup gate
     - `consistency` — Weekly memory dedup & source confirmation ladder
     - `agi_admin` — Scheduling, dayparting, sleep/wake window & posting decisions
     - `daily_greeting` — Good Morning & Good Night family posts + nightly recap
     - `all` — Universal rule injected into every stage

### Clean Output Schema Example
```json
{
  "editedPostText": "Corrected full channel post text (or null when general feedback)",
  "editSummary": "Replaced literal calque in the quoted line while keeping facts and watermark intact.",
  "rules": [
    {
      "header": "Use Exact Football Crossing Term",
      "description": "Always render football crosses with the established sports loanword rather than the religious noun.",
      "content": "When translating or polishing football 'cross/crosses', write 'ክሮስ' / 'ክሮስ ኳሶች' instead of 'መስቀል'.",
      "scope": "term_fix",
      "stages": ["translation", "coherence", "journalist"],
      "avoidPatterns": ["መስቀል ኳሶች", "በመስቀል"],
      "preferPatterns": ["ክሮስ ኳሶች", "በክሮስ"]
    }
  ]
}
```

---

## 4. Runtime Retrieval & Rendering Contract (For Every Agent Stage)

At **runtime**, before any downstream AI stage (`translation`, `coherence`, `journalist`, `pre_agi`, `consistency`, `agi_admin`, `daily_greeting`) generates its output:
1. The server calls `renderReinforcementPromptBlock(rules, stage)`.
2. Only **active** rules whose `stages` include the current `stage` or `'all'` are selected (prioritizing admin-added live `/reinforce` rules ahead of starting seed rules, capped to stay fast and token-efficient).
3. Rules are rendered directly inside the agent's system instruction using the uniform **Header → Description → Content** layout:

```markdown
## Active Runtime Reinforcement Rules (MUST OBEY)

### [Rule Header]
- **Description:** ...
- **Content:** ...
- **Avoid:** ... | **Prefer:** ...
```

4. Every agent treats these runtime rules as **high-priority overrides** applied *before* responding — guaranteeing past admin corrections never recur.

---

## 5. Seed Rules Note (Starting Baseline Only)

The server seeds a compact starting set of rules distilled from the workspace owner's initial feedback (modern natural Amharic, football terminology & transliterations, respectful Man United fan-family tone, What-NOT-to-Post filters, today-only freshness & zero duplication, and time-free Good Morning/Night recaps). These seeds are **only the starting point**: admins continuously grow, refine, and retire rules naturally via `/reinforce` and the management API without changing code.
