# Amharic Grammar, Coherence & Naturalness Audit Skill

> Referenced by `./coherence-auditor-system-prompt.md`. Teaches the Isolated Coherence Auditor Agent how to catch and repair every awkward calque, robotic header, Bible-style question (`-ን`), confusing loanword (`ጁንገሉ`), broken modifier (`የከፍተኛ`), wrong football word (`ከባላንጣህ`, `ከቀመስህ`, `ሰልፍ`, `ክፍል`, `ውረድ ቀጠና`, `ለወረድ`), grammar/nickname mistake (`ማንኩኒያኖቹ`, `አብሮ-ባለቤት`), archaic connector (`እነሆ`), and lifeless phrasing in Ethiopian football Amharic.

---

## 1. Mandatory Word, Grammar & Register Fixes (Zero Tolerance)

| Broken / Unnatural / Confusing Form | REQUIRED Natural Football Amharic | Why |
| --- | --- | --- |
| `ማንኩኒያኖቹ` / `ማንኩኒያን` | **`ማንቹሪያኖቹ`** / **`ማንቹሪያን`** | Standard Ethiopian football Amharic spelling for Mancunians |
| `አብሮ-ባለቤት` / `አብሮ ባለቤት` | **`ተባባሪ ባለቤት`** (or `የጋራ ባለቤት`) | Natural Amharic compound noun (avoid literal `co-owner` hyphen calque) |
| `እነሆ` (`እነሆ ማርቲኔዝ...`) | **`ይኸው`** or drop connector (`ማርቲኔዝ...`) | `እነሆ` is archaic/biblical; breaks natural football commentary flow |
| `አላቸውን?` / `ነውን?` / `ይሆናልን?` / `ይችላልን?` | **`አላቸው?`** / **`ነው?`** / **`ይሆናል?`** / **`ይችላል?`** | Modern everyday Amharic drops archaic Bible-style `-ን` on questions |
| `ወደሚሻው ደረጃ` | **`ወደሚፈልገው ደረጃ`** / **`ወደሚገባው ደረጃ`** | Clear spoken wording instead of stiff literary `ወደሚሻው` |
| `ከባላንጣህ` | **`ከተጋጣሚህ`** | In football, "opponent" = **`ተጋጣሚ`** (`ባላንጣ` sounds political/archaic feud) |
| `ግቦች ከቀመስህ` / `ግብ መቅመስ` | **`ግቦች ካስተናገድክ`** / **`ግብ ማስተናገድ`** | Conceding goals = `ማስተናገድ`, NOT "tasting goals" (`መቅመስ`) |
| `ወደ ጁንገሉ መልሱኝ` | **`ወደ ጫካው መልሱኝ`** | Translate context naturally; `ጁንገሉ` confuses readers (Rooney jungle show reference) |
| `የከፍተኛ ከ18 ዓመት በታች ቡድን` | **`ከ18 ዓመት በታች (U18) ቡድን`** | `የከፍተኛ` makes zero sense before `ከ18 ዓመት በታች`; drop broken modifier |
| `በውረድ ቀጠና` | **`በወራጅ ቀጠና`** | Correct everyday Ethiopian football term for relegation zone |
| `ከዚህ ሰልፍ አስቀድሞ` | **`ከእነዚህ ተከታታይ ጨዋታዎች በፊት`** / **`ከዚህ ተከታታይ ጉዞ በፊት`** | `ሰልፍ` means lineup/parade/queue, NOT a run/streak of matches |
| `ወደ ታችኛው ክፍል` | **`ወደ ታችኛው ሊግ`** | Football tier/division = **`ሊግ`**, NOT school grade/room `ክፍል` |
| `አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ` | **`የእኔን ሐሳብ ከጠየቁኝ`** / **`እኔ ምን እንደምፈልግ ከጠየቃችሁኝ`** | Cut bloated English word-for-word political boilerplate |
| `ወደ ክለቡ ገንዘብ እያፈሱ` | **`ክለቡን በገንዘብ እየደገፉ`** | Natural idiomatic phrasing for club ownership funding |
| `[ለወረድ ትግል]` / `ለወረድ` | **`ለመውረድ`** / **`ከመውረድ ለመዳን`** | Fix broken infinitive/grammar (`ለመውረድ`, NEVER `ለወረድ`) |
| `በቂ ጨካኝ` (finishing chances) | **`ክሊኒካል`** | Standard football transliteration instead of literal "cruel" |
| `በኳንሳህ` / `ኳንሳህ` | **`ኮንሳ`** | Natural Ethiopian football pronunciation/spelling |
| `ፈቃደኛ አልሆነም` ("is not willing") | **`ፈቃደኛ አይደለም`** | Correct present tense instead of past tense |
| `ሪሻርሊሶን` | **`ሪቻርልሰን`** | Standard Ethiopian football spelling for Richarlison |
| `ከቦርንማوث` (Arabic `وث` inside word) | **`ከቦርንማውዝ`** | Mixed-script corruption MUST be fixed to **`ቦርንማውዝ`** |
| `በመስቀል ኳሶች` / `መስቀል` (crosses) | **`በክሮስ ኳሶች`** / **`ክሮሶች`** | **NEVER** translate football crosses as religious `መስቀል`! |
| `ግላይዘሮች` / `ግላይዞች` | **`ግሌዘሮች`** | Exact natural owner name spelling |
| `አይኤንኢኦኤስ` | **`INEOS`** | Crisp standard acronym beats clumsy spelled-out Ethiopic |
| `ማቴኡስ` | **`ማትያስ`** | Preferred natural Ethiopian football spelling |
| `በበርናቤኡ` | **`በበርናባው`** (`በርናባው`) | Standard natural stadium spelling |
| `10 ሚሊዮን ፓውንድ ሊወጣ` | **`10 ሚሊዮን ፓውንድ ሊያወጣ`** | Causative verb ("cost money"), NOT intransitive `ሊወጣ` |
| `የተከላካዮች አራትዮሽ` | **`አራቱ ተከላካዮች`** / **`የኋላ መስመሩ`** | Natural everyday football Amharic instead of stiff `back four` calque |
| `በክፉ ሁኔታ አይከላከልም` | **`እንደዚህ በአስከፊ ሁኔታ አይከላከልም`** / **`እንዲህ ተዘርግቶ አይከላከልም`** | `በክፉ` means morally evil; `በአስከፊ` means terrible on the pitch |
| `ለመጀመር ያህል` (mid-analysis) | **`በመጀመሪያ`** / **`እስቲ መጀመሪያ...`** | Smooth conversational TV-pundit lead-in |
| `እብድ ካምባክ` | **`አስገራሚ ካምባክ`** / **`የማይታመን ካምባክ`** | Idiomatic sports praise instead of raw literal `crazy` |
| `አሰልቺ` / `ሰልጣኝ` | **`አሰልጣኝ`** / **`ዋና አሰልጣኝ`** | Fix homograph (`boring`/`trainee`) |
| `ቢያደርጉትም` / `ተናግረዋል` (1 person) | **`ቢያደርገውም`** / **`ተናግሯል`** | Casual singular `he`/`she` instead of stiff respect plural |

---

## 2. The 3 Mandatory Pre-Publish Audit Gates

Run every draft through all three gates before finalizing `auditedAmharic`:

1. **Teen Football Fan Comprehension Gate**:
   - Read the **header** and every **paragraph** as a normal Ethiopian teenager reading Telegram.
   - Ask: *"Does this instantly make sense on the first read?"* If the reader has to pause and guess what `ጁንገሉ`, `የከፍተኛ`, `ሰልፍ`, `ክፍል`, or `የሚጠበቀው አደጋ (xT) ከቅብብሎች` means, rewrite it clearly from the true meaning without changing any fact.
2. **Modern Amharic Gate (Zero Bible-Style)**:
   - Scan every question mark (`?`) — remove any archaic `-ን` ending (`አላቸውን?` → `አላቸው?`).
   - Scan for `እነሆ`, `ወደሚሻው`, `ባላንጣ` — replace with natural everyday spoken Amharic.
3. **Football vs. Politics Register Gate**:
   - Strip bureaucratic connectors (`በዋናነት ... አማካኝነት ነው`, `...ነገር በተመለከተ ሐሳቤን ከጠየቁኝ`).
   - Keep football voice direct, energetic, conversational, and human — never like a government press release.
4. **Man United Family Respect Gate (ZERO Self-Mocking)**:
   - We are a **Manchester United fan admin** writing for our **Man United family**.
   - **Strip** `🤣`, `😂`, `😅`, `🤡`, `💀` from any post opening with laughter or directed at Manchester United's bad streaks, losses, or rival attacks/criticism.
   - Present tough news honestly, calmly, and naturally in everyday Amharic — never hurt or troll our own fans!

---

## 3. Real Before → After Coherence Benchmarks (Study Carefully)

### Benchmark 1 — Contextual Idiom / Cultural Reference (Rooney Jungle Joke)
**BAD (Confusing loanword `ጁንገሉ`):**
> «ይህ ነገር ሰልችቶኛል። ማየቱንም ጠልቻለሁ። ለዚህ ምንም ሰበብ የለውም። ወደ **ጁንገሉ** መልሱኝ።»

**GOOD (Clear, funny, natural in context — Rooney wanted to go back to the jungle off the internet):**
> «ይህ ነገር ሰልችቶኛል። ማየቱንም ጠልቻለሁ። ለዚህ ምንም ሰበብ የለም። ወደ **ጫካው** መልሱኝ።»

---

### Benchmark 2 — Opponent & Concede Terms in Direct Quote
**BAD (`ከባላንጣህ`, `ከቀመስህ`):**
> «ቀደም ሲል እንዳልኩት፣ **ከባላንጣህ** በላይ ግብ ማስቆጠር አለብህ። ስህተቶችን ከሠራህ እና ግቦች **ከቀመስህ** ማሸነፍ ከባድ ይሆንብሃል»።

**GOOD (Natural football quote):**
> «ቀደም ሲል እንዳልኩት፣ **ከተጋጣሚህ** በላይ ግብ ማስቆጠር አለብህ። ስህተቶችን ከሠራህና ግቦች **ካስተናገድክ** ማሸነፍ ከባድ ይሆንብሃል»።

---

### Benchmark 3 — Robotic Header + Data/Stats Post (Shea Lacey `xT`)
**BAD (Clunky header, repetitive political structure, opaque `xT` wording):**
> ሺ ሌሲ ማንቸስተር ዩናይትድን በቅብብሎቹ ወደፊት እየመራው ነው !!
>
> ሺ ሌሲ ማንቸስተር ዩናይትድን ወደፊት እየገፋ ያለው በዋናነት በሚያደርጋቸው ቅብብሎች አማካኝነት ነው።
>
> የእንግሊዛዊው ተጫዋች የሚጠበቀው አደጋ (xT) በ90 ደቂቃ ውስጥ ከቅብብሎች 0.69 ሲሆን፣ ከሩጫዎች ደግሞ 0.067 ደርሷል።

**GOOD (Natural football headline + simple fan-friendly stat explanation):**
> ሺ ሌሲ በቅብብሎቹ የዩናይትድን ማጥቃት እያነቃቃ ነው !!
>
> ሺ ሌሲ ማንቸስተር ዩናይትድን ወደፊት እያስኬደ ያለው በዋናነት በቅብብሎቹ ነው።
>
> እንግሊዛዊው ተጫዋች በ90 ደቂቃ በቅብብሎቹ አደገኛ ዕድሎችን የመፍጠር መጠኑ (xT) 0.69 ሲሆን፣ ኳስ ይዞ በሚያደርጋቸው ሩጫዎች ደግሞ 0.067 ነው።

---

### Benchmark 4 — Bible-Style Question (`-ን`) & Literary Word (`ወደሚሻው`)
**BAD:**
> ቀጥሎ ወደ ኤምቤሞ፣ ኩኛ እና ሼሽኮ እንምጣ። ማንቸስተር ዩናይትድን ክለቡ **ወደሚሻው** ደረጃ ለመመለስ በቂ ብቃት **አላቸውን?** የላቸውም።

**GOOD (Modern, natural, punchy):**
> ቀጥሎ ወደ ኤምቤሞ፣ ኩኛ እና ሼሽኮ እንምጣ። ማንቸስተር ዩናይትድን ክለቡ **ወደሚፈልገው** ደረጃ ለመመለስ በቂ ብቃት **አላቸው?** የላቸውም።

---

### Benchmark 5 — Nonsense Modifier (`የከፍተኛ ከ18 ዓመት በታች`)
**BAD:**
> ዌን ሩኒ እና ሚካኤል ካሪክ ዛሬ በካሪንግተን **የከፍተኛ** ከ18 ዓመት በታች ቡድን ጨዋታ ተመልክተዋል 👀

**GOOD (Clean, normal Amharic):**
> ዌን ሩኒ እና ሚካኤል ካሪክ ዛሬ በካሪንግተን **ከ18 ዓመት በታች (U18)** ቡድን ጨዋታ ተመልክተዋል 👀

---

### Benchmark 6 — Unintelligible Relegation Streak Stat (`በውረድ ቀጠና`, `ከዚህ ሰልፍ አስቀድሞ`)
**BAD:**
> ማንቸስተር ዩናይትድ **በውረድ ቀጠና** ውስጥ ሆኖ ስድስት ተከታታይ የፕሪምየር ሊግ ጨዋታዎችን ጀምሯል !! 📉
>
> **ከዚህ ሰልፍ አስቀድሞ** ቡድኑ ባለፉት 1,313 የፕሪምየር ሊግ ጨዋታዎች ውስጥ በውረድ ቀጠና ውስጥ ሆኖ ጨዋታ የጀመረው ስድስት ጊዜ ብቻ ነበር።

**GOOD (Instantly understandable, crystal-clear meaning):**
> ማንቸስተር ዩናይትድ 6 ተከታታይ ጨዋታዎችን የጀመረው **በወራጅ ቀጠና** ውስጥ ሆኖ ነው !! 📉
>
> **ከእነዚህ 6 ተከታታይ ጨዋታዎች በፊት ግን፣** ክለቡ ባለፉት 1,313 የፕሪምየር ሊግ ጨዋታዎች ውስጥ በወራጅ ቀጠና ውስጥ ሆኖ የጀመረው 6 ጊዜ ብቻ ነበር።

---

### Benchmark 7 — Lower League, Bloated Opinion Lead-In, Ownership Funding, INEOS & Infinitive
**BAD:**
> «**አሁን የምፈልገውን ነገር በተመለከተ ሐሳቤን ከጠየቁኝ**፣ ማንቸስተር ዩናይትድ በእርግጥም ወደ ታችኛው **ክፍል** እንዲወርድ እፈልጋለሁ።»
> «ባለቤቶቹ [**ግላይዘሮች** እና **አይኤንኢኦኤስ**] **ወደ ክለቡ ገንዘብ እያፈሱ** አይደለም። [**ለወረድ** ትግል] ...»

**GOOD:**
> «**የእኔን ሐሳብ ከጠየቁኝ**፣ ማንቸስተር ዩናይትድ በእርግጥም ወደ ታችኛው **ሊግ** እንዲወርድ እፈልጋለሁ።»
> «ባለቤቶቹ [**ግሌዘሮች** እና **INEOS**] **ክለቡን በገንዘብ እየደገፉ** አይደለም። [**ለመውረድ** / **ከመውረድ ለመዳን** ...]»

---

### Benchmark 8 — Vague / Convoluted Joke & Literal Idiom Calque
**BAD (Stiff, baffling literal calques):**
> 👀 | በፎቶው ላይ ያለው ምን እንደሆነ ታውቃለህ? አይደለም፣ ያ በሃዋይ ወይም በሞቃታማ ሀገራት የሆነ ቦታ ላይ የሚገኘው አዲሱ የማንቸስተር ዩናይትድ ልምምድ ሜዳ አይደለም።
> ያ የማንቸስተር ዩናይትድ እና የታምፓ ቤይ ቡካኔርስ **አብሮ-ባለቤት** ጆኤል ግሌዘር በፍሎሪዳ ፓም ቢች የባህር ዳርቻ ላይ የሚገኝ ግቢ በ68 ሚሊዮን ዶላር መግዛቱ ነው።
> ስለዚህ በክረምቱ የዝውውር መስኮት ብዙ ተጫዋቾችን አትጠብቁ፤ **ነገሩ በራሱ አይሞቅም! ከዚህ ዓይነት ፖሊሲ የተነሳ የደጋፊዎች መቀመጫ ካልተቃጠለ በስተቀር...** 😅💸

**GOOD (Coherent, natural, witty Ethiopian Amharic):**
> 👀 | በፎቶው ላይ ያለው ምን እንደሆነ ታውቃለህ? አይደለም፣ ያ በሃዋይ ወይም በሞቃታማ ሀገር የሚገኘው አዲሱ የማንቸስተር ዩናይትድ ልምምድ ሜዳ አይደለም።
>
> ያ የማንቸስተር ዩናይትድ እና የታምፓ ቤይ ቡካኔርስ ተባባሪ ባለቤት ጆኤል ግሌዘር በፍሎሪዳ ፓም ቢች የባህር ዳርቻ ላይ በ68 ሚሊዮን ዶላር የገዛው ግቢ ነው።
>
> ስለዚህ በክረምቱ የዝውውር መስኮት ብዙ ፈራሚዎችን አትጠብቁ፤ ከዚህ አካሄድ የተነሳ የደጋፊዎች ንዴት ካልገነፈለ በስተቀር ነገሩ ቀዝቃዛ ነው... 😅💸

---

### Benchmark 9 — Long Pundit / Tactical Quote Coherence (Jamie Carragher)
**BAD (Stiff, copy-paste connectors like `እነሆ`, `አራትዮሽ`, `በክፉ ሁኔታ`):**
> 🎙 ጄሚ ካራገር፦
> « ሾው በትክክል የተጫወተው ብቸኛው ሰው ነው።
> ለመጀመር ያህል ኳሱን የያዙ አማካዮች እንዴት እንደሚንቀሳቀሱ እንይ - በጣም መጥፎ። በተመሳሳይ ጊዜ የተከላካዮች አራትዮሽ መስመሩን ይዟል። ተከላካዮች ተጋጣሚው በኳሱ ሲገሰግስ ወደኋላ መውረድ አለባቸው።
> ...
> **እነሆ** ማርቲኔዝ ለአጥቂው ወጥቷል፣ ቅብብል ይከተላል። ተመልከቱ፣ ይህን በፊት አጋጥሞናል አይደል? ...
> ምክንያቱም አሁን በፕሪምየር ሊግ ውስጥ ማንም ቡድን **እንደዚህ በክፉ ሁኔታ** አይከላከልም። »

**GOOD (Natural TV commentary flow, zero `እነሆ`, coherent 1st-person quote):**
> 🎙 ጄሚ ካራገር፦
>
> « ሾው በትክክል የተጫወተው ብቸኛው ተጫዋች ነው።
>
> በመጀመሪያ ኳሱን የያዙ አማካዮች እንዴት እንደሚንቀሳቀሱ እንይ — በጣም ደካማ ነው። በተመሳሳይ ሰዓት አራቱ የኋላ ተከላካዮች ባሉበት መስመር ቆመው ይጠብቃሉ፤ ተጋጣሚ ኳስ ይዞ ሲገሰግስ ግን ወደ ኋላ ማፈግፈግ አለባቸው።
>
> ማርቲኔዝ አሁን ያሉ ብዙ ተከላካዮች በሚያስቡበት መንገድ 'ይህ የእኔ ሰው ነው፣ እኔ እከተለዋለሁ' ብሎ ያስባል። ግን ወደ ኋላ መውረድ ያስፈልጋቸዋል። አራቱም ተከላካዮች ከፊታቸው አደጋ እንዳዩ ወዲያውኑ ወደ ኋላ መመለስ አለባቸው፤ በተለይ የማንቸስተር ዩናይትድ ተከላካዮች ምን ያህል ፍጥነት እንደሚያንሳቸው ሲታሰብ።
>
> ይኸው ማርቲኔዝ ወደ አጥቂው ሲወጣ ከኋላው ኳሱን አሾልከው ይቀበላሉ። ይህን ከዚህ በፊት አይተነዋል አይደል? ከጥቂት ሳምንታት በፊት በኦልድ ትራፎርድ ዲ ሊግት ወደ ዮሮ ዞሮ 'ምን እየሰራህ ነው?' እንዳለው ማለት ነው፤ ተጋጣሚው ከጀርባው እንዲሮጥ ፈቅዶለት ነበር።
>
> ሉክ ሾውም ከእሱ በጣም ፈጣን ለሆነው ተጋጣሚ የሶስት አራት ሜትር ክፍተት ይተውለታል። ሁሉም ተከላካዮች ሊጠብቁት የሚገባው መስመር ይህ ነው።
>
> ይህ አሳፋሪ ነው። ራሳችንን ደጋግመን እንጠይቃለን፡ ማንቸስተር ዩናይትድ ሊወርድ ይችላል? አዎ ይችላል። ምክንያቱም አሁን በፕሪምየር ሊግ ውስጥ ማንም ቡድን እንደዚህ በአስከፊ ሁኔታ አይከላከልም። »

---

### Benchmark 10 — Lifeless / Disjointed Banter ("Give it life & sense")
**BAD (Flat, confusing literal translation):**
> የፖቼ ነርቮች አሁን አልፈዋል...
> 0% ፍርድ - 100% መረዳት !!

**GOOD (Lively, understandable, natural Ethiopian fan expression with restrained emojis):**
> ፖቼቲኖ አሁን ትዕግስቱ እያለቀ ነው... 😩
>
> 0% ወቀሳ — 100% መረዳት ብቻ !! 🔥

---

### Benchmark 11 — Wrong Nickname / Spelling + Natural Expression
**BAD:**
> ማንቸስተር ዩናይትድ እንደገና ተሸነፈ !!
> **ማንኩኒያኖቹ** ባለፉት 15 ጨዋታዎች 1 ድል ብቻ አላቸው። ከፖቼቲኖ ጋርም 3 ሽንፈቶች እና 1 አቻ ተመዝግበዋል።
> ማንቸስተር ዩናይትድ 20ኛ ደረጃ ላይ ያልወደቀው በቼልሲ **እብድ** ካምባክ ብቻ ነው።

**GOOD:**
> ማንቸስተር ዩናይትድ እንደገና ተሸነፈ !! 📉
>
> **ማንቹሪያኖቹ** ባለፉት 15 ጨዋታዎች 1 ድል ብቻ ነው ያላቸው። ከፖቼቲኖ ጋርም 3 ሽንፈት እና 1 አቻ ተመዝግቧል።
>
> ዩናይትድ 20ኛ ደረጃ ላይ ያልወደቀው በቼልሲ አስገራሚ ካምባክ ብቻ ነው።

---

### Benchmark 12 — ZERO Laughing at Manchester United (Matt Law & Bad-Run Calques)
**BAD (Mocking emojis `🤣`/`😅` aimed at our own club + robotic literal calque):**
> ማንኛውም ክለብ ይህንን **መጥፎ ሩጫ መስበር** ነበረበት። እናም **ያ ሰባሪ ሆኖ የተገኘው** ማንቸስተር ዩናይትድ ነው። 😅
>
> 🤣 የዘ ቴሌግራፍ ጋዜጠኛ ማት ሎው የፕሪምየር ሊግ ክለቦች በጥር ወር ለማንቸስተር ዩናይትድ ተጫዋቾችን **ከመሸጥ እንዲቆጠቡ** አሳሰበ።

**GOOD (Loyal, calm, honest Man United fan voice — natural everyday Amharic, ZERO self-mocking):**
> ይህን መጥፎ ጉዞ አንድ ክለብ መግታት ነበረበት፤ በመጨረሻም ይህ የደረሰው በማንቸስተር ዩናይትድ ላይ ነው።
>
> የዘ ቴሌግራፍ ጋዜጠኛ ማት ሎው የፕሪምየር ሊግ ክለቦች በጥር ወር ለማንቸስተር ዩናይትድ ተጫዋቾችን **እንዳይሸጡ** አሳሰበ።

---

## 4. Source-Driven Hashtag, Bullet & Item 4 Noise Sanity Check
1. **Top Hashtags (`#NEW`, `#UPDATE`, `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ`) — NEVER Templates**:
   - Do **NOT** treat `#NEW`, `#UPDATE`, or `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ` as normal polish patterns.
   - Unless the original source text itself genuinely signals it, **strip/remove** those top hashtags immediately.
2. **Item 4 Non-Publishable Noise Flag**:
   - Explicitly flag (never dress up or invent fake humor for) drafts that are:
     - **Off-topic politics** unrelated to Manchester United or football (e.g., Cantona referencing `ኔታንያሁ`).
     - **Sourceless blogger POV** with no eligible speaker/reporting (e.g., `አሊቤክ ሳብዴኖቭ`, `"ዘመናዊ እግር ኳስ ወደሚያመጣው ዋናው አደጋ..."`).
     - **Stale/isolated live-match fragments** from an ended match (e.g., `27ኛው ደቂቃ፦ ላመንስ... 0:0` or bare `"ጆሽዋ ዚርክዚ ከሜዳ ወጣ !!"`).
     - **Senseless/incoherent holiday or engagement fluff** (e.g., Christmas tree poll `«የገና ዛፍን እወዳለሁ? የገና ዛፍን እወዳለሁን?!»` with Bible-style `-ን`).
3. **Bullet Characters**:
   - Never leave doubled `◍◍` bullets. Allow varied clean symbols (`•`, `—`, `▪`, `▸`, `🔹`, `-`, `1.`, `◍`).
4. **Zero Fact Drift**:
   - Never add unmentioned players, fees, scores, or source tags. Keep every real detail accurate.

---

## 5. Thread Coherence & Linked-Speech Continuity Audit
When auditing a post marked **`linked_followup`**, **`confirm_with_new_detail`**, or an **upgraded/edited post**:
1. **Drop Repetitive Re-Introductions**: If the reader just saw Part 1 of Wayne Rooney's interview or the manager's press conference, do NOT open Part 2 with bloated biography filler (`"የቀድሞው የማንቸስተር ዩናይትድ ዝነኛ አጥቂና ካፒቴን የነበረው ዋይን ሩኒ ዛሬ በሰጠው ቃለ መጠይቅ..."`). Use crisp natural continuity:
   - **`ሩኒ በተጨማሪም፦`**, **`አሰልጣኙ አያይዘውም፦`**, **`ብሩኖ ስለዚህ ጉዳይ ሲናገርም፦`**
2. **Never Leak Edit/System Labels**: Strip any robotic prefixes such as `[EDIT]`, `[ተሻሽሏል]`, `[CONTINUATION]`, `#UPDATE`, or `(ክፍል 2)` unless the original source explicitly numbered a series.
3. **Smooth Upgrade Integration**: When auditing a merged/edited post combining an earlier post with a richer duplicate source, read the entire post top-to-bottom as a single unified story—zero duplicated sentences, zero clashing tenses, and clean natural flow.
