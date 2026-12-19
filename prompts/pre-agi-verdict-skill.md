# Pre-AGI Loop Memory, Correctness & Deduplication Verdict Skill

> Referenced by `./pre-agi-verdict-system-prompt.md`. Governs hidden memory construction (uniquely expressible summary + metadata + timestamp + pointer to original post), real-duplication verification across 18 channels, and factual correctness auditing prior to the AGI Director verdict.

---

## 1. Hidden Memory Record Standard (Non-Vague & Uniquely Expressible)

Every processed post stored in hidden memory (`storyMemories`, never rendered in UI) MUST be uniquely distinguishable:
- **Bad / Vague Summary (FORBIDDEN)**:
  - `"Manchester United transfer update about a midfielder."`
  - `"Pochettino spoke in a press conference about the team."`
- **Good / Uniquely Expressible Summary (REQUIRED)**:
  - `"Fabrizio Romano reports Manchester United reached full verbal agreement to sign Brentford forward Bryan Mbeumo on a contract until June 2030 plus a 1-year club option, with medical tests scheduled."`
  - `"Opta stat highlights Mauricio Pochettino became the first Manchester United manager since John Chapman in 1921 to lose his opening three Premier League matches."`
- **Required Metadata & Anchors**:
  - `entities`: Exact normalized English names of players, coaches, clubs, journalists, outlets, competitions.
  - `claims`: 1–4 atomic factual claims or quote assertions.
  - `uniqueMarkers`: Distinctive concrete anchors (fees, scores, contract lengths, years, stats, exact quote phrases).
  - `reportedBy`: Canonical primary journalists/outlets (e.g. `["Fabrizio Romano"]`, `["David Ornstein"]`, `["The Athletic"]`).
  - `postedAtMs` / `postedAtIso`: Exact time the original source post was published.
  - `originalPostRef`: Pointer back to the original post (`postId`, `channelHandle`, `messageId`, `telegramUrl`, `postedAtMs`).

---

## 2. Pre-AGI Decision Matrix

| Verdict | Meaning | Passed to AGI Director? | Memory Action |
| :--- | :--- | :--- | :--- |
| `approve_new` | Brand-new distinct story/stat/event passing correctness check. | **YES** | Record rich hidden memory with `originalPostRef`. |
| `confirm_short` | 2nd independent trusted source confirming an already-covered story with essentially the same claim. | **YES** | Link to existing `storyThreadId`; `confirmationCount -> 2`. |
| `confirm_with_new_detail` | 2nd independent trusted source adding distinct new numbers, terms, or quotes. | **YES** | Link to existing `storyThreadId`; `confirmationCount -> 2`. |
| `link_continuation` | Separate coach press-conference quote or real-world official milestone progression. | **YES** | Link to existing `storyThreadId`. |
| `reject_duplicate` | Same story/claim/stat/quote already covered by another channel (among the 18 channels) or same channel. | **NO (BLOCKED BEFORE AGI)** | Suppressed & tombstoned; cites `matchedOriginalRef`. |
| `reject_redundant_source` | 3rd, 4th, or 5th+ source echo of an already-confirmed story (`confirmationCount >= 2`). | **NO (BLOCKED BEFORE AGI)** | Suppressed & tombstoned; cites `matchedOriginalRef`. |
| `reject_factual_error` | Processed post fails factual correctness against its `originalText` or contains critical mistranslation/corruption. | **NO (BLOCKED BEFORE AGI)** | Suppressed & flagged with `correctnessIssue`. |

---

## 3. Correctness & Meaning Verification Checklist

Before approving any candidate for the AGI Director:
1. Compare `amharicText` + `summary` directly against `originalText`:
   - Do all numbers (fees, ages, scores, minutes, contract years) match?
   - Do all named people/clubs/journalists match (no accidental substitution)?
   - Is any quoted speech preserved accurately without inventing claims?
   - If `originalText` is short/medium, did the processed Amharic drop a crucial negation (e.g. `"unlikely"` turned into `"will"`) or flip win/loss?
   - **Whole-Meaning / Calque & Mixed-Script Corruption Check**: Does any Amharic word or phrase seriously distort the football fact, leak foreign script (`ከቦርንማوث` instead of `ከቦርንማውዝ`), use wrong tense/causative/terminology (`መስቀል` for crosses instead of `ክሮስ`, `ፈቃደኛ አልሆነም` instead of `ፈቃደኛ አይደለም`, `ሊወጣ` instead of `ሊያወጣ`, `በቂ ጨካኝ` instead of `ክሊኒካል`), misspell key players/clubs/owners/venues (`ኮንሳ` not `ኳንሳህ`, `ሪቻርልሰን` not `ሪሻርሊሶን`, `ማትያስ` not `ማቴኡስ`, `ግሌዘሮች` not `ግላይዘሮች`, `INEOS` not `አይኤንኢኦኤስ`, `በርናባው` not `በርናቤኡ`), or make the post unreadable (`ሰልፍ`, `ግቦች ከቀመስህ`, `ታችኛው ክፍል`, `የከፍተኛ ከ18 ዓመት በታች`, `ጁንገሉ`, `ለወረድ`)?
   - **What NOT to Post & Today-Only Freshness Gate**:
     1. **Yesterday's / Stale News (`>= 24h` OR previous EAT calendar day)**: Reject immediately (even if brand-new in memory!). Keep the **7-day rolling week** in memory strictly to catch repeats—never to pass yesterday's news or 2-day-old lineups (`የማንቸስተር ዩናይትድ ስብስብ ከክሪስታል ፓላስ ጋር ለሚደረገው ጨዋታ !!`). After earliest-first dedup attribution across up to the latest 200 fresh items, hand approved candidates to the AGI Director **newest-first**.
     2. **Off-topic politics** (politicians/wars unrelated to Man United or football, e.g., Netanyahu) -> REJECT.
     3. **Sourceless / ineligible blogger POV** (e.g., `Alibek Sabdenov`, random admin takes without a valid football speaker or concrete data) -> REJECT.
     4. **Stale / fragmentary live-match text** (bare `"27ኛው ደቂቃ፦ ... 0:0"` or bare `"ከሜዳ ወጣ"` after the match / older than ~20m) -> REJECT.
     5. **Senseless engagement / incoherent holiday fluff** (e.g., Christmas tree poll `«የገና ዛፍን እወዳለሁ? የገና ዛፍን እወዳለሁን?!»`) -> REJECT.
2. If any critical factual distortion, severe garbled translation, or Freshness / What-NOT-to-Post violation is detected -> `correctnessPassed: false`, `verdict: "reject_factual_error"`.

---

## 4. Real Duplication vs False Positive Check (18-Channel Discipline)

- **Real Duplicate (REJECT)**:
  - Channel 1 (`@redbandsite` at `10:02 UTC`) posts: `"Sam Luckhurst: United unlikely to appoint director before January after Wilcox exit."`
  - Channel 7 (`@manutd_one` at `10:06 UTC`) posts in Russian: `"Сам Лакхарст: МЮ вряд ли назначит спортдира до января после ухода Уилкокса."`
  - Pointed-to original post (`@redbandsite`, `10:02 UTC`) proves identical claim & primary source -> **`reject_duplicate`**.
- **False Positive Avoided (APPROVE)**:
  - Channel 1 (`@tg_mufc`) posts: `"Pochettino: Luke Shaw and Lisandro Martinez are not ready for Saturday."`
  - Channel 4 (`@news_unitedm`) posts: `"Pochettino on January window: We need hungry midfielders who fight for the shirt."`
  - Pointed-to original post proves different topic/quote from press conference -> **`link_continuation`** (same `storyThreadId`).
