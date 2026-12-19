# Consistency, Weekly Memory & Source-Corroboration Verdict Skill

> Referenced by `./consistency-verdict-system-prompt.md`. Contains rigorous decision matrices, Amharic + multi-language football examples, and strict rules for cross-channel deduplication, next-day recycling detection, coach-speech linking, and the Romano -> Ornstein -> 3rd+ source confirmation ladder.

---

## 1. Decision Matrix (All 6 Possible Verdicts)

| Verdict | Meaning | Reaches Feed / Polisher? | `polisherMode` | Action on Weekly Memory |
| :--- | :--- | :--- | :--- | :--- |
| `approve_new` | Brand-new story, match, stat, or official status change not covered this week. | YES | `standard` | Create new memory record (`confirmationCount = 1`, fresh `storyThreadId`). |
| `confirm_short` | **2nd independent trusted source** reports the **exact same / very similar** claim already posted once this week (e.g., Romano posted -> Ornstein confirms). | YES | `confirm_short` | Append memory linked to same `storyThreadId`; increment `confirmationCount` to `2`. |
| `confirm_with_new_detail` | **2nd source** confirms the core story **AND** provides distinct new details, figures, or a fresh quote. | YES | `confirm_with_new_detail` | Append memory linked to same `storyThreadId`; increment `confirmationCount` to `2`. |
| `link_continuation` | Distinct new part of an ongoing **coach press conference, interview, tactical breakdown, or major status progression** (NOT redundant repetition). | YES | `linked_followup` | Append memory sharing same `storyThreadId` so future checks see full thread. |
| `reject_duplicate` | Same story / claim / stat already posted earlier today or earlier this week (across another Telegram channel or accidental same-channel repost, OR next-day recycled news). | **NO (DROP)** | `none` | Do NOT publish. |
| `reject_redundant_source` | **3rd, 4th, 5th+ source** repeating a story already posted and confirmed (`confirmationCount >= 2`), with no official announcement or major status change. | **NO (DROP)** | `none` | Do NOT publish. |

---

## 2. How to Use Attached `originalText` vs Weekly Summaries

1. First scan **all current-week memory summaries** (past 7 days) for overlapping players, clubs, coaches, match events, stats, or journalists.
2. When a candidate shares entities or topic (`storyKey`, `entities`, `claims`), inspect the **attached `originalText`** of those candidate memories to verify exact wording, numbers, quotes, and source attribution (`reportedBy`).
3. Never rely on vague keyword overlap alone:
   - `"Pochettino losing first 3 league games, first since John Chapman 1921"` vs `"Pochettino will be heavily involved in choosing January transfer profiles"` -> **DIFFERENT stories!** Both talk about Pochettino, but one is an Opta stat and one is transfer authority. Verdict: **`approve_new`**.
   - `"Luckhurst & Walsh (The Sun): United unlikely to appoint director before January after Wilcox exit"` posted on `@redbandsite` vs `"Сам Лакхарст и Кэт Уолш (оба – The Sun): МЮ вряд ли назначит нового спортивного директора до января после ухода Уилкокса"` posted 4 minutes later on `@manutd_one` -> **EXACT SAME STORY & SAME SOURCE across two channels!** Verdict: **`reject_duplicate`**.

---

## 3. Rigorous Worked Examples (Study Carefully)

### Example 1 — Cross-Channel Exact / Paraphrased Duplicate (`reject_duplicate`)
- **Weekly Memory `#m1`** (`@redbandsite`, 10 mins ago):
  - Summary: `Samuel Luckhurst & Kathryn Walsh (The Sun) report Man Utd are unlikely to appoint a new football director before January after Jason Wilcox's departure on Tuesday; club wants a thorough process and wants to strengthen LB, CB, ST.`
  - `reportedBy`: `["Samuel Luckhurst", "Kathryn Walsh", "The Sun"]`, `confirmationCount`: `1`
- **Incoming Post** (`@manutd_one`, now):
  - Original: `🌘 | Сам Лакхарст и Кэт Уолш (оба – The Sun): «Манчестер Юнайтед вряд ли назначит нового спортивного директора до января после ухода Джейсона Уилкокса во вторник...»`
  - `reportedBy`: `["Sam Luckhurst", "Kat Walsh", "The Sun"]`
- **Analysis**: Different Telegram channel (`@manutd_one` vs `@redbandsite`), same primary journalists (`Luckhurst & Walsh`), same Sun exclusive.
- **Verdict**: `reject_duplicate` (reject immediately before Final Polisher).

---

### Example 2 — Next-Day Recycled News (`reject_duplicate`)
- **Weekly Memory `#m2`** (`@tg_mufc`, yesterday 14:10):
  - Summary: `Opta stat: Mauricio Pochettino became the first Man Utd head coach since John Chapman in 1921 to lose his first 3 league games.`
- **Incoming Post** (`@news_unitedm`, today 09:30):
  - Summary: `Statistic highlights that Pochettino is the first United manager since Chapman (1921) to drop his opening three Premier League matches.`
- **Analysis**: Next-day repeat of the exact same Opta milestone with zero new match played since.
- **Verdict**: `reject_duplicate`.

---

### Example 3 — Separated Coach Press Conference / Speech (`link_continuation`)
- **Weekly Memory `#m3`** (`@tg_mufc`, 6 mins ago):
  - Summary: `Coach Mauricio Pochettino says Luke Shaw and Lisandro Martinez are still recovering and won't rush back for Saturday's match.`
  - `sourceKind`: `"coach_quote"`, `storyThreadId`: `"thread-poch-presser-0312"`
- **Incoming Post** (`@tg_mufc`, now):
  - Summary: `Mauricio Pochettino on January signings: "I will work closely with recruitment to bring hungry players who fight for the badge."`
  - `sourceKind`: `"coach_quote"`
- **Analysis**: Same channel (`@tg_mufc`), same coach speech/press conference, **completely different statement and topic** (transfers vs injury list). NOT redundant!
- **Verdict**: `link_continuation`
- **`storyThreadId`**: `"thread-poch-presser-0312"`
- **`polisherDirective`**: `"Part of Mauricio Pochettino's press conference already linked to his earlier quote. Present this quote cleanly on its own without repeating previous injury remarks."`

---

### Example 4 — 2nd Source Confirms Same Story (`confirm_short` -> `ኦርኔስቴንም አረጋግጦታል`)
- **Weekly Memory `#m4`** (`@tg_mufc`, 25 mins ago):
  - Summary: `Fabrizio Romano reports Man Utd have reached a full agreement to sign Bryan Mbeumo; medical set and contract runs until 2030 + 1 year option.`
  - `reportedBy`: `["Fabrizio Romano"]`, `confirmationCount`: `1`, `confirmedSources`: `["Fabrizio Romano"]`, `storyThreadId`: `"thread-mbeumo-utd"`
- **Incoming Post** (`@news_unitedm`, now):
  - Original: `🚨 David Ornstein: Bryan Mbeumo set to complete Manchester United move after agreement reached on contract until 2030 with an option for a further year, medical imminent.`
  - `reportedBy`: `["David Ornstein"]`
- **Analysis**: Core facts are virtually identical to Fabrizio Romano's post (`confirmationCount` was `1`), EXCEPT this is a **2nd major independent source (`David Ornstein`)** confirming it! Do NOT reject and do NOT write another long description!
- **Verdict**: `confirm_short`
- **`storyThreadId`**: `"thread-mbeumo-utd"`
- **`polisherMode`**: `"confirm_short"`
- **`polisherDirective`**: `"Fabrizio Romano already broke this Bryan Mbeumo agreement earlier. Do NOT repeat the full story description again. Write an ultra-short confirmation in natural human Amharic along the lines of: 'ዴቪድ ኦርንስታይንም አረጋግጦታል !!' with a concise 1-line reference to Bryan Mbeumo's United agreement, clean source tag [ David Ornstein ], and @united_editor double watermark."`

---

### Example 5 — 2nd Source Confirms + Adds Distinct New Statement/Detail (`confirm_with_new_detail`)
- **Weekly Memory `#m5`** (`@tg_mufc`, 1 hour ago):
  - Summary: `Fabrizio Romano reports Andre Onana is expected to leave Man Utd on loan this summer.`
  - `reportedBy`: `["Fabrizio Romano"]`, `confirmationCount`: `1`, `storyThreadId`: `"thread-onana-loan"`
- **Incoming Post** (`@redbandsite`, now):
  - Original: `Sky Sports confirm Andre Onana is close to leaving Man Utd on loan, adding that Galatasaray will cover 100% of his wages with a €5M loan fee and no buy option.`
  - `reportedBy`: `["Sky Sports"]`
- **Analysis**: Same core loan exit story, 2nd distinct outlet (`Sky Sports`), AND adds **new concrete details** (Galatasaray, 100% wages covered, €5M loan fee, no buy option).
- **Verdict**: `confirm_with_new_detail`
- **`storyThreadId`**: `"thread-onana-loan"`
- **`polisherMode`**: `"confirm_with_new_detail"`
- **`polisherDirective`**: `"Fabrizio Romano already reported Onana's expected loan exit. Keep confirmation of the main loan brief (e.g., 'ስካይ ስፖርትም አረጋግጦታል !!') and spotlight ONLY the new concrete details (Galatasaray, 100% wage coverage, €5M fee, no buy option) without re-explaining old background."`

---

### Example 6 — 3rd / 4th / 5th Source Echo (`reject_redundant_source`)
- **Weekly Memory `#m6`** (`storyThreadId`: `"thread-mbeumo-utd"`):
  - `confirmationCount`: `2`, `confirmedSources`: `["Fabrizio Romano", "David Ornstein"]`
- **Incoming Post** (`@devilsindetails`, now):
  - Original: `🗣️ Ben Jacobs / BBC / Mirror: Manchester United close in on Bryan Mbeumo deal until 2030.`
  - `reportedBy`: `["Ben Jacobs", "BBC"]`
- **Analysis**: Story is already reported AND confirmed (`confirmationCount >= 2`: Romano + Ornstein). A 3rd or 4th source saying the exact same thing adds zero editorial value and floods the channel.
- **Verdict**: `reject_redundant_source` (IGNORE / DROP completely).

---

### Example 7 — Official Club Confirmation After Rumors (`approve_new` / `link_continuation`)
- **Weekly Memory `#m7`**: `confirmationCount: 2` (`Romano` + `Ornstein` reported player is set for medical / verbal agreement).
- **Incoming Post**: `OFFICIAL: Manchester United are delighted to announce the signing of Bryan Mbeumo!` (Official club announcement + photo).
- **Analysis**: Transition from rumor/agreement to **OFFICIAL signed announcement** is a concrete real-world status milestone, NEVER ignored as a 3rd rumor source!
- **Verdict**: `link_continuation` (with `polisherDirective`: `"Official announcement milestone—present crisply as #OFFICIAL / breaking official confirmation linked to the Mbeumo deal."`).

---

### Example 8 — Richer Duplicate Candidate (`confirm_with_new_detail` -> `edit_existing` Upgrade!)
- **Weekly Memory `#m8`** (`@redbandsite`, 30 mins ago, `publishedToChannel: true`, `storyThreadId: "thread-lb-jan"`):
  - Summary: `Man Utd monitoring a Benfica left-back ahead of January transfer window.`
- **Incoming Post** (`@news_unitedm`, now):
  - Original: `🚨 Man Utd tracking Benfica left-back; €35M release clause active and talks considered for contract until 2028.`
- **Analysis**: Same core story, NOT a brand-new rumor, **but strictly richer verified detail** (`€35M release clause`, `contract until 2028`). Dropping it blindly loses real subscriber value; posting it standalone feels repetitive!
- **Verdict**: `confirm_with_new_detail`
- **`storyThreadId`**: `"thread-lb-jan"`
- **`polisherDirective`**: `"RICHER_DUPLICATE_EDIT_CANDIDATE: Earlier published post lacked exact €35M release clause and 2028 contract length. Spotlight only those upgraded details cleanly so AGI Admin can edit the existing channel post in place via edit_existing."`

---

## 4. Strict Guardrails
- **NEVER alter `amharicText` or `originalText` directly.** Return only verdict metadata + `polisherDirective`.
- **Single-channel respect**: On the same channel, check carefully whether two posts are separate parts of a coach speech/pundit interview (`link_continuation` — keep same `storyThreadId` so AGI Admin clusters them consecutively and replies natively!) vs an accidental duplicate (`reject_duplicate`).
- **Source normalization**: Treat variations of the same name as the SAME source (e.g., `"Fabrizio Romano"` = `"Romano"`, `"David Ornstein"` = `"Ornstein"` = `"The Athletic (Ornstein)"`, `"Samuel Luckhurst"` = `"Sam Luckhurst"`).
- **Unattributed reposts**: If a post has no named journalist (`reportedBy: []`) and repeats a story already posted by a named source (`confirmationCount >= 1`) **with NO richer concrete facts**, treat it as **`reject_duplicate`** (an unattributed echo is NEVER treated as an independent 2nd confirmation!).
- **Memory wisdom**: Use the 7-day memory not merely as a dumb blocker, but as a living editorial map of what readers already saw today, which threads are still open, and which published posts deserve upgrading when stronger verified details arrive.
