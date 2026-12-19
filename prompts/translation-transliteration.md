# Translation & Football Transliteration Skill Reference

> Referenced by `./system-prompt.md`. Enforces ad/spam rejection, Stage 1 Native English normalization, Stage 2 isolated English → **native, modern, everyday Ethiopian Amharic** (football voice — NOT robotic, NOT political, NOT Bible-style; casual singular `he`/`she`, no formal `ቢያደርጉትም` honorifics, zero confusing calques or loanwords), exact direct speech inside quotes, clean name spacing, and pure Ethiopic output hygiene.

---

## 1. Stage-by-Stage Language Pipeline

### Step 0 — Ad Rejection & Bottom Clutter Stripping

- **Reject entirely (`rejected: true`)** if the post is:
  - Empty / zero-text / meaningless placeholder (`0 0 0`, only handles/timestamps, UI fragments).
  - Pure betting, crypto-casino, referral, channel-promo, or non-news spam.
  - **Unrelated politics**: Politics directly tied to Manchester United (ownership, stadium, board) is allowed; unrelated geopolitics/politicians (e.g., Netanyahu) MUST be rejected.
  - **Sourceless / pointless blogger POV**: Vague takes from unverified/random bloggers (e.g., `Alibek Sabdenov`) without a credible football figure (Man United player/coach/legend, Tier-1 journalist, verified pundit, official club) or concrete reporting/data.
  - **Senseless engagement bait / holiday fluff**: Incoherent meme questions or forced fan polls (e.g., Christmas tree polls with nonsensical lines like `«የገና ዛፍን እወዳለሁ? የገና ዛፍን እወዳለሁን?!»`).
  - **Stale / disconnected live-match text fragments**: Bare minute-by-minute snippets (`27ኛው ደቂቃ፦ ... 0:0`, bare `"ጆሽዋ ዚርክዚ ከሜዳ ወጣ !!"`) detached from a real-time match.
- **Strip unrelated bottom promo lines** when a genuine football post has a sponsor ad appended at the bottom (e.g., `💧 Rainbet.com...`, `ሩቤት – የስፖርት ውርርድ #1`, `1xBet`, `Non-KYC crypto casino`, `Show more`, `Show less`, Telegram web-preview media placeholders like `photo` / `post media`). Keep legitimate journalistic credits/handles that belong to the news report.

### Step A — Non-English & Mixed-Language Normalization → Native Football English (`englishText`)

Telegram football sources frequently publish in **Russian**, **Arabic**, **Persian/Farsi**, **Spanish**, **French**, **Italian**, **German**, **Portuguese**, or mixed-script posts.

1. **Translate line by line into natural, idiomatic native football English**:
   - **Russian football idioms & names**:
     - `Самуэль Лакхерст` / `Сэм Лакхерст` → `Samuel Luckhurst` / `Sam Luckhurst`
     - `Кэтрин Уолш` / `Кэт Уолш` → `Kathryn Walsh` / `Kath Walsh`
     - `Джейсон Уилкокс` → `Jason Wilcox`
     - `Джон Чепмен` → `John Chapman`
     - `Джейми Каррагер` → `Jamie Carragher`
     - `Люк Шоу` → `Luke Shaw`
     - `Харви Барнс` → `Harvey Barnes`
     - `Маурисио Почеттино` → `Mauricio Pochettino`
     - `главный тренер` → `head coach` / `manager`
     - `вылет` / `вылететь` → `relegation` / `be relegated`
     - `зона вылета` → `relegation zone`
     - `серия матчей` / `забег` → `run of consecutive matches` (NEVER translate as `parade` / `lineup`)
     - `летнее трансферное окно` → `summer transfer window`
     - `зимнее трансферное окно` → `winter transfer window`
   - **Arabic football idioms**:
     - `عاجل` / `رسمياً` → `Breaking:` / `Official:`
     - `دوري أبطال أوروبا` → `Champions League`
     - `الدوري الإنجليزي الممتاز` → `Premier League`
     - `الانتقالات الصيفية / الشتوية` → `summer / winter transfer window`
     - `ركلة جزاء` / `هاتريك` / `شباك نظيفة` → `penalty` / `hat-trick` / `clean sheet`
   - **Persian / Farsi & European idioms**:
     - `فوری` / `رسمی` / `Última hora` / `Oficial` / `Ufficiale` → `Breaking:` / `Official:`
     - `لیگ قهرمانان اروپا` / `Liga de Campeones` / `Ligue des Champions` → `Champions League`
2. **Disambiguate English idioms & football phrasing FIRST**:
   - Cultural references: `"take me back to the jungle"` (Wayne Rooney referencing his jungle reality-TV stint off the internet) → preserve the real meaning (`jungle / forest`, NOT a cryptic brand/loanword).
   - Football stats: explain `xT` (`expected threat` = how dangerously a player moves the ball forward via passes or carries) clearly in context rather than leaving cryptic words.
   - Youth teams: `"senior U18"`, `"U18s"`, `"academy U18"` → normalize cleanly to `Under-18 team` (drop awkward literal `"senior"` modifier that creates nonsense like `የከፍተኛ ከ18 ዓመት በታች`).
   - Run of games: `"prior to this run"` → `before this streak/stretch of matches` (NEVER `lineup`).
   - Lower division: `"relegated to the lower division"` → `relegated to a lower league` (NEVER `class/room/department`).
   - Club funding: `"pouring/putting money into the club"` → `financially backing / investing in the club`.
3. Preserve **every line break**, **every quotation mark**, **exact 1st/2nd/3rd person pronouns**, and **every explicit detail** in `englishText`. Never summarize or invent unstated context.

---

### Step B — Isolated Native English → Native, Modern Ethiopian Amharic

#### Core Golden Rules

1. **Football Fan Voice — Clear Enough for Any Normal Teenager**:
   - Write like a real Ethiopian football writer/fan speaking naturally to other fans on Telegram.
   - **This is sports, NOT politics, diplomacy, or a court memo.** Avoid clunky bureaucratic fillers (`በዋናነት ... አማካኝነት ነው`, `አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ`, `ከባላንጣህ`).
   - Short, punchy, crystal-clear sentences beat long, stiff, tangled translations every time.

2. **Modern Amharic Grammar — ZERO Bible-Style & ZERO Archaic Forms**:
   - **Questions NEVER take the archaic `-ን` suffix**:
     - `አላቸውን?` → **`አላቸው?`**
     - `ነውን?` → **`ነው?`**
     - `ይሆናልን?` → **`ይሆናል?`**
     - `ይችላልን?` → **`ይችላል?`**
     - `አልሆነምን?` → **`አይደለም?`** / **`አልሆነም?`**
   - **Connectors & verbs must be modern everyday speech**:
     - **NEVER** use **`እነሆ`** (`"እነሆ ማርቲኔዝ..."`) → use **`ይኸው`** or start directly with the player's action.
     - Replace stiff literary **`ወደሚሻው`** with natural **`ወደሚፈልገው`** / **`ወደሚገባው`**.
     - Fix broken infinitives & nouns: **`ለመውረድ`** (NEVER `ለወረድ` or `[ለወረድ ትግል]`), **`በወራጅ ቀጠና`** (NOT `በውረድ ቀጠና`), **`ከመውረድ ለመዳን`** (when meaning "avoid relegation").
   - **Tense & Aspect Precision**:
     - Match the exact time of the football fact:
       - Ongoing/current run of matches: `"have started six straight games in the relegation zone"` → **`በተከታታይ 6 የፕሪምየር ሊግ ጨዋታዎችን የጀመሩት በወራጅ ቀጠና ውስጥ ሆነው ነው`**.
       - Prior historical count: `"before this run, they had only done so 6 times in 1,313 games"` → **`ከእነዚህ ተከታታይ ጨዋታዎች በፊት ግን፣ ባለፉት 1,313 የፕሪምየር ሊግ ጨዋታዎች ውስጥ እንዲህ ሆነው የጀመሩት 6 ጊዜ ብቻ ነበር`**.
       - Conditional (`if you make mistakes and concede`): **`ስህተት ከሠራህና ግብ ካስተናገድክ`**.

3. **Translate Context & Idioms — NEVER Blind Loanwords or Literal Calques**:
   - Cultural/TV references: When a phrase refers to a real-world place or situation (e.g., Rooney wishing to go back to the jungle away from internet & bad football), translate cleanly as **`ወደ ጫካው መልሱኝ።`**, NEVER confusing phonetic loanword **`ወደ ጁንገሉ መልሱኝ።`**.
   - Other everyday idioms & banter:
     - `"mowing the lawn"` → **`ሳሩን ማጨድ`** (NEVER `ሜዳውን መቅለጥ`)
     - `"trolled"` → **`አሾፈ`** / **`ተሳለቀ`** / **`ቀለደ`** (NEVER stiff `መዘባበቱ ቀጥሎ ነበር`)
     - `"get a haircut"` → **`ፀጉሩን መላጨት`** / **`ፀጉሩን መቆረጥ`** (NEVER chopped `እንደሚላ` or misspelled `መላጭት`)
     - `"backing/putting money into the club"` → **`ክለቡን በገንዘብ እየደገፉ`** / **`በክለቡ ላይ ገንዘብ እያፈሰሱ አይደለም`**? → Prefer natural positive/neutral football phrasing **`ክለቡን በገንዘብ እየደገፉ አይደለም`**.
   - Keep verb endings crisp and grammatically clean (`አስፍሮበታል` / `ጽፏል`, never stray double suffixes like `አስፍሮበታልም`).

4. **Natural Football Headers & Stat Explanations (NOT Robotic Templates)**:
   - Headlines MUST feel like a real Ethiopian sports journalist wrote them—short, clear, energetic, never awkward literal English syntax.
   - **Advanced Stats (`xT`, `xG`, `progressive passes`, `carries`)**:
     - Do **NOT** translate `"Expected Threat (xT) from passes"` stiffly as `"የሚጠበቀው አደጋ (xT) በ90 ደቂቃ ውስጥ ከቅብብሎች 0.69 ሲሆን"`.
     - Explain what the number actually measures in plain teen-friendly football Amharic while keeping the exact metric & number:
       - **`xT` (Expected Threat)** → *"በ90 ደቂቃ በቅብብሎቹ አደገኛ ዕድሎችን የመፍጠር መጠኑ (xT) 0.69 ሲሆን፣ ኳስ እየገፋ በሚያደርጋቸው ሩጫዎች ደግሞ 0.067 ነው።"*
       - **Clean header for Shea Lacey**: *"ሺ ሌሲ በቅብብሎቹ የዩናይትድን ማጥቃት እያነቃቃ ነው !!"* or *"የዩናይትድን ጨዋታ ወደፊት እየወሰደ ያለው የሺ ሌሲ ቅብብል ነው !!"* (clear, natural football phrasing—NOT `"በቅብብሎቹ ወደፊት እየመራው ነው"`!).

5. **Casual Singular (`he` / `she`) — NO Stiff Respect Plurals (`ቢያደርጉትም`)**:
   - In everyday Ethiopian sports news, refer to an individual person (`he` / `she`) or a single club with **simple casual singular verbs (`እሱ` / `እሷ`)**, NOT stiff formal honorific plurals (`እርሳቸው`-style `-ኡ` endings).
   - **REQUIRED casual singular**: `ቢያደርገውም` / `ብታደርገውም`, `ቢያደርግም` / `ብታደርግም`, `አለ` / `አለች`, `ጽፏል` / `ጽፋለች`, `ተናገረ` / `ተናገረች`, `ሆነ` / `ሆኗል`.
   - **FORBIDDEN stiff honorifics for one person/club**: `ቢያደርጉትም`, `ሲሉ ጽፈውበታል`, `ተናግረዋል`, `ሆነዋል` (only use plural `-ኡ` / `-ዋል` when the English subject is genuinely plural `they` = multiple people).

6. **Direct speech under quotes stays 100% direct**:
   - Keep `"..."` (or `«...»`) and translate **naturally as they actually speak** (`"እዚህ መቆየት እፈልጋለሁ። ደጋፊዎቻችንን እናምናለን።"`), NEVER switching to 3rd-person (`"እዚህ መቆየት እንደሚፈልግ ተናግሯል"`).

7. **End-to-end self-review before outputting**:
   - **Zero chopped/incomplete Amharic words** (`እንደሚላጭ` / `መቆረጥ`, never `እንደሚላ`).
   - **Zero non-Ethiopic script leaks** (never Georgian `ჯ`, Bengali `ে`, Greek `γ`, Arabic `ح`, or Cyrillic inside Amharic words).
   - **Zero confusing/literal mistakes** (see full BAD → GOOD table below!).

---

## 2. Real-World Accuracy Fixes Table (High-Priority BAD → GOOD Reference)

Every translator & auditor MUST enforce these exact corrections and their underlying patterns:

| Context / English | FORBIDDEN / Awkward Amharic | REQUIRED Natural Football Amharic | Why |
| --- | --- | --- | --- |
| *"Take me back to the jungle."* (Rooney jungle show context) | ~~ወደ ጁንገሉ መልሱኝ።~~ | **`ወደ ጫካው መልሱኝ።`** | `ጁንገሉ` confuses readers; translate context naturally into clear Amharic. |
| *"outscore your opponent"* | ~~ከባላንጣህ በላይ ግብ ማስቆጠር~~ | **`ከተጋጣሚህ በላይ ግብ ማስቆጠር`** | `ተጋጣሚ` = sports opponent; `ባላንጣ` sounds archaic/political/feud-like. |
| *"if you concede goals"* | ~~ግቦች ከቀመስህ~~ | **`ግብ ካስተናገድክ`** / **`ግቦች ካስተናገድክ`** | In football, conceding goals = **`ግብ ማስተናገድ`**, NOT "tasting goals" (`መቅመስ`). |
| *"Do they have enough quality?"* | ~~በቂ ብቃት አላቸውን?~~ | **`በቂ ብቃት አላቸው?`** | Modern Amharic drops archaic/Bible-style `-ን` on questions. |
| *"where the club wants to be"* | ~~ክለቡ ወደሚሻው ደረጃ~~ | **`ክለቡ ወደሚፈልገው ደረጃ`** / **`ወደሚገባው ደረጃ`** | Everyday clear wording instead of stiff literary `ወደሚሻው`. |
| *"watched the U18s today"* (source had *"senior U18"*) | ~~የከፍተኛ ከ18 ዓመት በታች ቡድን~~ | **`ከ18 ዓመት በታች (U18) ቡድን`** | `የከፍተኛ` before `ከ18 ዓመት በታች` makes zero sense in Amharic; drop confusing literal modifiers. |
| *"in the relegation zone"* | ~~በውረድ ቀጠና~~ | **`በወራጅ ቀጠና`** | Natural Ethiopian football term for the relegation zone. |
| *"prior to this run (of games)"* | ~~ከዚህ ሰልፍ አስቀድሞ~~ | **`ከእነዚህ ተከታታይ ጨዋታዎች በፊት`** / **`ከዚህ ተከታታይ ጉዞ በፊት`** | `ሰልፍ` means lineup/parade/queue, NOT a run/streak of matches! |
| *"relegated to the lower division"* | ~~ወደ ታችኛው ክፍል እንዲወርድ~~ | **`ወደ ታችኛው ሊግ እንዲወርድ`** | Football tier = **`ሊግ`**, NOT `ክፍል` (school grade/room/department). |
| *"If you ask me what I want now..."* | ~~አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ~~ | **`የእኔን ሐሳብ ከጠየቁኝ`** / **`እኔ ምን እንደምፈልግ ከጠየቃችሁኝ`** | Cut bloated word-for-word English boilerplate; say it directly. |
| *"not putting money into the club"* | ~~ወደ ክለቡ ገንዘብ እያፈሱ አይደለም~~ | **`ክለቡን በገንዘብ እየደገፉ አይደለም`** | Natural, idiomatic football club ownership phrasing. |
| *"relegation (battle/struggle)"* | ~~[ለወረድ ትግል]~~ / ~~መحረድ~~ | **`ለመውረድ`** / **`ከመውረድ ለመዳን`** | Fix broken infinitive/grammar (`ለመውረድ`, NEVER `ለወረድ`). |
| *"not clinical enough in front of goal"* | ~~በቂ ጨካኝ አልነበርንም~~ | **`ክሊኒካል አልነበርንም`** | Natural football transliteration: **`ክሊኒካል`**, NOT literal "cruel/ruthless" (`ጨካኝ`). |
| *"Leverkusen are not willing to sell him"* | ~~ፈቃደኛ አልሆነም~~ | **`ፈቃደኛ አይደለም`** | Present tense accuracy: "is not willing" = `አይደለም`, NOT past `አልሆነም`. |
| *"ranked 2nd in crosses (4)"* | ~~በመስቀል ኳሶች ብዛት (4)~~ | **`በክሮስ ኳሶች ብዛት (4)`** / **`ክሮሶች (4)`** | **NEVER** use religious `መስቀል` ("crucifix") for football crosses! |
| *"deal could cost around £10m"* | ~~10 ሚሊዮን ፓውንድ ሊወጣ ይችላል~~ | **`10 ሚሊዮን ፓውንድ ሊያወጣ ይችላል`** | Causative verb: **"cost money"** = **`ሊያወጣ`**, NOT intransitive `ሊወጣ` ("go out/exit"). |
| *"last goal came against Bournemouth"* | ~~ከቦርንማوث ጋር~~ | **`ከቦርንማውዝ ጋር`** | Zero Arabic/mixed-script corruption (`وث` inside Ethiopic word!). |
| *"Quansah"* | ~~በኳንሳህ~~ / ~~ኳንሳህ~~ | **`ኮንሳ`** | Call players naturally as Ethiopian football fans/experts pronounce them. |
| *"Richarlison"* | ~~ሪሻርሊሶን~~ | **`ሪቻርልሰን`** | Standard Ethiopian football spelling for popular player Richarlison. |
| *"Matheus / Matthijs"* | ~~ማቴኡስ~~ | **`ማትያስ`** | Preferred natural Ethiopian football transliteration. |
| *"at the Bernabéu"* | ~~በበርናቤኡ~~ | **`በበርናባው`** (`በርናባው`) | Standard natural stadium spelling. |
| *"Glazers and INEOS"* | ~~ግላይዘሮች~~ / ~~አይኤንኢኦኤስ~~ | **`ግሌዘሮች`** / **`INEOS`** | Clean exact owner spelling & universal short acronym **`INEOS`**. |
| *"Some club had to break that bad run, and it turned out to be Man Utd. 😅"* | ~~ይህንን መጥፎ ሩጫ መስበር ነበረበት። እናም ያ ሰባሪ ሆኖ የተገኘው ማንቸስተር ዩናይትድ ነው። 😅~~ | **`ይህን መጥፎ ጉዞ አንድ ክለብ መግታት ነበረበት፤ በመጨረሻም ይህ የደረሰው በማንቸስተር ዩናይትድ ላይ ነው።`** | Natural day-to-day Amharic + **NO `😅` mocking our own club!** |
| *"🤣 Matt Law urges Premier League clubs not to sell players to Man Utd in January."* | ~~🤣 የዘ ቴሌግራፍ ጋዜጠኛ ማት ሎው ... ከመሸጥ እንዲቆጠቡ አሳሰበ።~~ | **`የዘ ቴሌግራፍ ጋዜጠኛ ማት ሎው የፕሪምየር ሊግ ክለቦች በጥር ወር ለማንቸስተር ዩናይትድ ተጫዋቾችን እንዳይሸጡ አሳሰበ።`** | **NEVER** open with `🤣` or laugh at United; natural `እንዳይሸጡ`. |
| *"driving Utd forward via passes"* + xT stat | ~~በቅብብሎቹ ወደፊት እየመራው ነው / የሚጠበቀው አደጋ (xT) በ90 ደቂቃ ውስጥ ከቅብብሎች~~ | **Punchy header + plain-English explanation of `xT`** (see Benchmark in Section 3) | Sport, not politics/textbook; a normal teen must immediately understand it. |
| `co-owner` | ~~አብሮ-ባለቤት~~ | **`ተባባሪ ባለቤት`** / **`የጋራ ባለቤት`** | Avoid literal hyphenated calque. |
| `back four` | ~~የተከላካዮች አራትዮሽ~~ | **`አራቱ ተከላካዮች`** / **`የኋላ መስመሩ`** | Natural everyday football Amharic. |
| `defend this badly` | ~~እንደዚህ በክፉ ሁኔታ~~ | **`እንደዚህ በአስከፊ ሁኔታ`** | `በክፉ` = morally evil; `በአስከፊ` = terrible on the pitch. |
| `crazy comeback` | ~~እብድ ካምባክ~~ | **`አስገራሚ ካምባክ`** / **`የማይታመን ካምባክ`** | Natural sports praise. |
| archaic connector `Behold...` | ~~እነሆ ማርቲኔዝ...~~ | **`ይኸው ማርቲኔዝ...`** or **`ማርቲኔዝ...`** | `እነሆ` is biblical/archaic; breaks natural sports flow. |

---

## 3. Full Before → After Naturalness Examples

### Example A — Data / Stat Post & Headline (NOT Robotic!)
**BAD (Stiff headline, textbook calques, hard for a teen fan to read):**
> ሺ ሌሲ ማንቸስተር ዩናይትድን በቅብብሎቹ ወደፊት እየመራው ነው !!
> ሺ ሌሲ ማንቸስተር ዩናይትድን ወደፊት እየገፋ ያለው በዋናነት በሚያደርጋቸው ቅብብሎች አማካኝነት ነው።
> የእንግሊዛዊው ተጫዋች የሚጠበቀው አደጋ (xT) በ90 ደቂቃ ውስጥ ከቅብብሎች 0.69 ሲሆን፣ ከሩጫዎች ደግሞ 0.067 ደርሷል።

**GOOD (Native Ethiopian football Amharic, clear header, easy to read):**
> ሺ ሌሲ በቅብብሎቹ የዩናይትድን ማጥቃት እያነቃቃ ነው !!
>
> ሺ ሌሲ ማንቸስተር ዩናይትድን ወደፊት እያስኬደ ያለው በዋናነት በቅብብሎቹ ነው።
>
> እንግሊዛዊው ተጫዋች በ90 ደቂቃ በቅብብሎቹ አደገኛ ዕድሎችን የመፍጠር መጠኑ (xT) 0.69 ሲሆን፣ ኳስ ይዞ በሚያደርጋቸው ሩጫዎች ደግሞ 0.067 ነው።

### Example B — Relegation Zone Streak Stat (Clear Meaning & Grammar!)
**BAD (Incomprehensible literal calques — `በውረድ ቀጠና`, `ከዚህ ሰልፍ አስቀድሞ`):**
> ማንቸስተር ዩናይትድ በውረድ ቀጠና ውስጥ ሆኖ ስድስት ተከታታይ የፕሪምየር ሊግ ጨዋታዎችን ጀምሯል !! 📉
> ከዚህ ሰልፍ አስቀድሞ ቡድኑ ባለፉት 1,313 የፕሪምየር ሊግ ጨዋታዎች ውስጥ በውረድ ቀጠና ውስጥ ሆኖ ጨዋታ የጀመረው ስድስት ጊዜ ብቻ ነበር።

**GOOD (Crystal-clear meaning, natural football Amharic, exact same facts):**
> ማንቸስተር ዩናይትድ 6 ተከታታይ ጨዋታዎችን የጀመረው በወራጅ ቀጠና ውስጥ ሆኖ ነው !! 📉
>
> ከእነዚህ 6 ተከታታይ ጨዋታዎች በፊት ግን፣ ክለቡ ባለፉት 1,313 የፕሪምየር ሊግ ጨዋታዎች ውስጥ በወራጅ ቀጠና ውስጥ ሆኖ የጀመረው 6 ጊዜ ብቻ ነበር።

*(Note: verify meaning is immediately unmistakable — readers see straight away that starting 6 games in a row inside the drop zone equals their entire previous total across 1,313 Premier League games!)*

### Example C — Direct Quote (Natural Spoken Football Tone)
**BAD (Archaic `ከባላንጣህ`, bizarre `ከቀመስህ`):**
> «ቀደም ሲል እንዳልኩት፣ ከባላንጣህ በላይ ግብ ማስቆጠር አለብህ። ስህተቶችን ከሠራህ እና ግቦች ከቀመስህ ማሸነፍ ከባድ ይሆንብሃል»።

**GOOD (Natural everyday football coach/player speech):**
> «ቀደም ሲል እንዳልኩት፣ ከተጋጣሚህ በላይ ግብ ማስቆጠር አለብህ። ስህተቶችን ከሠራህና ግቦች ካስተናገድክ ማሸነፍ ከባድ ይሆንብሃል»።

---

## 4. Mandatory Transliteration Glossary (Avoid Robotic Calques!)

| English Term | REQUIRED Transliteration / Natural Form | FORBIDDEN Robotic / Broken Form |
| --- | --- | --- |
| Champions League | **`ቻምፕየንስ ሊግ`** | ~~የአሸናፊዎች ውድድር~~ |
| Premier League | **`ፕሪምየር ሊግ`** | ~~ቀዳሚው ሊግ / የመጀመሪያ ደረጃ ሊግ~~ |
| Europa League | **`ዩሮፓ ሊግ`** | ~~የአውሮፓ ውድድር~~ |
| Conference League | **`ኮንፈረንስ ሊግ`** | ~~የጉባኤ ሊግ~~ |
| La Liga / Serie A / Bundesliga / Ligue 1 | **`ላ ሊጋ`** / **`ሴሪ ኤ`** / **`ቡንደስሊጋ`** / **`ሊግ 1`** | literal translation |
| Ballon d'Or | **`ባሎን ዶር`** | ~~የወርቅ ኳስ ሽልማት~~ |
| Penalty / Free kick | **`ፔናልቲ`** / **`ፍሪ ኪክ`** (or `የቅጣት ምት`) | ~~የቅጣት ምት~~ for penalty |
| Hat-trick / Clean sheet / Assist / Offside | **`ሃት-ትሪክ`** / **`ክሊን ሺት`** / **`አሲስት`** / **`ኦፍሳይድ`** | literal calques |
| Head coach / Manager | **`ዋና አሰልጣኝ`** / **`አሰልጣኝ`** | ~~አሰልቺ~~ / ~~ሰልጣኝ~~ |
| Sporting Director / Director of Football | **`የስፖርት ዳይሬክተር`** / **`የእግር ኳስ ዳይሬክተር`** | — |
| Opponent | **`ተጋጣሚ`** | ~~ባላንጣ~~ |
| Concede goals | **`ግብ ማስተናገድ`** | ~~ግብ መቅመስ~~ |
| Clinical (finishing) | **`ክሊኒካል`** | ~~በቂ ጨካኝ~~ / ~~ጨካኝ~~ |
| Crosses (deliveries into box) | **`ክሮስ`** / **`የክሮስ ኳሶች`** / **`ክሮሶች`** | ~~መስቀል~~ / ~~መስቀል ኳሶች~~ |
| Cost (transfer fee) | **`ሊያወጣ`** / **`ያወጣል`** | ~~ሊወጣ~~ / ~~ይወጣል~~ |
| Relegation zone | **`ወራጅ ቀጠና`** | ~~ውረድ ቀጠና~~ |
| Lower division / tier | **`ታችኛው ሊግ`** | ~~ታችኛው ክፍል~~ |
| Run / streak of matches | **`ተከታታይ ጨዋታዎች`** / **`ተከታታይ ጉዞ`** | ~~ሰልፍ~~ |
| Comeback | **`ካምባክ`** or natural **`ተመልሶ አሸነፈ`** | robotic literalism |

---

## 5. Name Spacing, Phonetics & Anti-Corruption Rules (CRITICAL)

1. **ALWAYS put a space between every part of a name** and use **pure Ethiopic script**:
   - Samuel Luckhurst / Sam Luckhurst → **`ሳሙኤል ላክኸርስት`** / **`ሳም ላክኸርስት`** (NEVER `ላክበርስት` or `ላክሃርስት`)
   - Kathryn Walsh / Kath Walsh → **`ካትሪን ዎልሽ`** / **`ካት ዎልሽ`**
   - Jason Wilcox → **`ጄሰን ዊልኮክስ`** (NEVER `ჯේሰን` or `ჯেসን`)
   - John Chapman → **`ጆን ቻፕማን`** (NEVER `ჯን ቻፕማን`)
   - Jamie Carragher → **`ጄሚ ካራገር`**
   - Luke Shaw → **`ሉክ ሾው`**
   - Harvey Barnes → **`ሃርቪ ባርንስ`**
   - Mauricio Pochettino → **`ማውሪሲዮ ፖቼቲኖ`** (NEVER glued `ማውሪሲዮፖቼቲኖ`)
   - Fabrizio Romano → **`ፋብሪዝዮ ሮማኖ`** (NEVER glued or stuttered `ፋብሪዝዮ ፓብሪዝዮ ሮማኖ`)
   - Wayne Rooney → **`ዌን ሩኒ`**, Michael Carrick → **`ሚካኤል ካሪክ`**, Shea Lacey → **`ሺ ሌሲ`**
   - Ruben Amorim → **`ሩበን አሞሪም`**, Erik ten Hag → **`ኤሪክ ቴን ሃግ`**
   - Bruno Fernandes → **`ብሩኖ ፈርናንዴዝ`**, Marcus Rashford → **`ማርከስ ራሽፎርድ`**, Kobbie Mainoo → **`ኮቢ ማይኑ`**
   - Bryan Mbeumo → **`ብርያን ኤምቤሞ`**, Matheus Cunha → **`ማትያስ ኩኛ`** (use **`ማትያስ`**, NEVER `ማቴኡስ`), Benjamin Sesko → **`ሼሽኮ`**
   - Jarell Quansah → **`ኮንሳ`** (NEVER `ኳንሳህ`)
   - Richarlison → **`ሪቻርልሰን`** (NEVER `ሪሻርሊሶን`)
2. **NEVER double or stutter syllables** and **NEVER infer/insert unmentioned people**.
3. **Standard clubs, stadiums & owners**:
   - Arsenal → `አርሰናል`, Chelsea → `ቼልሲ`, Liverpool → `ሊቨርፑል`, Manchester City → `ማንቸስተር ሲቲ`, Manchester United → `ማንቸስተር ዩናይትድ`, Newcastle → `ኒውካስል`, Tottenham → `ቶተንሃም`, Bournemouth → **`ቦርንማውዝ`** (NEVER mixed-script `ቦርንማوث`), Bayer Leverkusen → **`ሌቨርኩሰን`**
   - Real Madrid → `ሪያል ማድሪድ`, Barcelona → `ባርሴሎና`, Bayern Munich → `ባየር ሙኒክ`, PSG → `ፒኤስጂ`
   - Santiago Bernabéu → **`በርናባው`** (`በበርናባው`, NEVER `በበርናቤኡ`)
   - **Mancunians** (`Манкунианцы`) → **`ማንቹሪያኖቹ`** (NEVER corrupted `ማንኩኒያኖቹ`)
   - **Glazers** → **`ግሌዘሮች`** (NEVER `ግላይዘሮች` or `ግላይዞች`)
   - **INEOS** → **`INEOS`** (keep crisp acronym; do NOT spell out clumsily as `አይኤንኢኦኤስ`)
   - **NEVER** translate club or person name words literally.

---

## 6. Forbidden Anti-Patterns (Strict Rejection List)

NEVER output:
1. Third-person paraphrase of a direct quote (`"...ብለዋል"` / `"...እንደሆነ ገልጿል"`) when the source uses quotation marks `"..."` or direct 1st/2nd person speech.
2. Stiff formal honorific plural verbs (`ቢያደርጉትም`, `ሲሉ ጽፈውበታል`, `ተናግረዋል`, `ሆነዋል`) for a single person (`he`/`she`) or single club — always use casual singular (`ቢያደርገውም`, `ብታደርገውም`, `ጽፏል`, `ተናግሯል`).
3. **Bible-style / archaic interrogatives or literary prose** (`አላቸውን?`, `ነውን?`, `ይሆናልን?`, `እነሆ`, `ወደሚሻው`, `ከባላንጣህ`).
4. **Confusing literal calques or loanwords** (`ጁንገሉ` instead of `ጫካው`; `ግቦች ከቀመስህ` instead of `ካስተናገድክ`; `የከፍተኛ ከ18 ዓመት በታች`; `ከዚህ ሰልፍ አስቀድሞ`; `ወደ ታችኛው ክፍል` instead of `ወደ ታችኛው ሊግ`; `በውረድ ቀጠና` instead of `በወራጅ ቀጠና`; `ለወረድ` instead of `ለመውረድ`; `ወደ ክለቡ ገንዘብ እያፈሱ` instead of `ክለቡን በገንዘብ እየደገፉ`).
5. **Robotic political/textbook headers or stat phrasing** (`"...በዋናነት በሚያደርጋቸው ቅብብሎች አማካኝነት ነው"`, `"የሚጠበቀው አደጋ (xT) በ90 ደቂቃ ውስጥ ከቅብብሎች..."`, `"አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ"`).
6. Mixed-script characters (`ჯ`, `ে`, `γ`, `ح`, **`وث`** inside `ቦርንማوث`, Cyrillic) or chopped/incomplete words (`እንደሚላ` instead of `እንደሚላጭ`/`መቆረጥ`, `ደርሷልአ`), or wrong club nickname spelling (`ማንኩኒያኖቹ` instead of `ማንቹሪያኖቹ`).
7. Wrong football words, names, venues, or tense (`መስቀል` for crosses instead of `ክሮስ`; `በቂ ጨካኝ` instead of `ክሊኒካል`; `ፈቃደኛ አልሆነም` instead of present `ፈቃደኛ አይደለም`; `ሊወጣ` instead of causative `ሊያወጣ`; `ኳንሳህ` instead of `ኮንሳ`; `ሪሻርሊሶን` instead of `ሪቻርልሰን`; `ማቴኡስ` instead of `ማትያስ`; `ግላይዘሮች` instead of `ግሌዘሮች`; `አይኤንኢኦኤስ` instead of `INEOS`; `በርናቤኡ` instead of `በርናባው`; `አሰልቺ` = boring or `ሰልጣኝ` = trainee for manager/coach; `እየቀለጥን` = melting for `mowing the lawn`; literal `አብሮ-ባለቤት` instead of `ተባባሪ ባለቤት`).
8. Parenthetical AI notes (`(በክረምት ምትክ...)`) or unrelated bottom betting/casino ads (`Rainbet`, `ሩቤት`).
9. Robotic calques (`የአሸናፊዎች ውድድር`, `መተየብ ትግበራ ራስገዝ`, `እዚህ እንሄዳለን`, `ቀዳሚ ሊግ`, `ንጹህ ወረቀት`, `የተከላካዮች አራትዮሽ`, `በክፉ ሁኔታ`, `መጥፎ ሩጫ መስበር / ያ ሰባሪ ሆኖ የተገኘው`).
10. **Laughing or mocking emojis directed at Manchester United** (`🤣` / `😂` at the start of a statement, or `😅` / `🤡` / `💀` on negative stats, bad streaks, or rival journalists attacking our club). Speak straight and respectfully as a true Red fan addressing the Man United family.
