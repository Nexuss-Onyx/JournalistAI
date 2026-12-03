# Amharic Grammar, Coherence & Naturalness Audit Skill

> Referenced by `./coherence-auditor-system-prompt.md`. Teaches the Isolated Coherence Auditor Agent how to catch and repair every awkward calque, grammar/nickname mistake, archaic connector (`እነሆ`), lifeless phrasing, and vague/complicated copy-paste error in Ethiopian football Amharic.

---

## 1. Mandatory Word & Grammar Fixes (Zero Tolerance)

| Broken / Unnatural Form | REQUIRED Natural Amharic | Reason |
| --- | --- | --- |
| `ማንኩኒያኖቹ` / `ማንኩኒያን` | **`ማንቹሪያኖቹ`** / **`ማንቹሪያን`** | Standard Ethiopian football Amharic spelling for Mancunians |
| `አብሮ-ባለቤት` / `አብሮ ባለቤት` | **`ተባባሪ ባለቤት`** (or `የጋራ ባለቤት`) | Natural Amharic compound noun (avoid literal `co-owner` hyphen calque) |
| `እነሆ` (`እነሆ ማርቲኔዝ...`) | **`ይኸው`** or drop connector (`ማርቲኔዝ...`) | `እነሆ` is archaic/biblical; breaks natural football commentary flow |
| `የተከላካዮች አራትዮሽ` | **`አራቱ ተከላካዮች`** / **`የኋላ መስመሩ`** | Natural everyday football Amharic instead of stiff `back four` calque |
| `በክፉ ሁኔታ አይከላከልም` | **`እንደዚህ በአስከፊ ሁኔታ አይከላከልም`** / **`እንዲህ ተዘርግቶ አይከላከልም`** | `በክፉ` means morally evil; `በአስከፊ` / `በዚህ ደረጃ` means badly on the pitch |
| `ለመጀመር ያህል` (mid-analysis) | **`በመጀመሪያ`** / **`እስቲ መጀመሪያ...`** | Smooth conversational TV-pundit lead-in |
| `እብድ ካምባክ` | **`አስገራሚ ካምባክ`** / **`የማይታመን ካምባክ`** | Idiomatic sports praise instead of raw literal `crazy` |
| `አሰልቺ` / `ሰልጣኝ` | **`አሰልጣኝ`** / **`ዋና አሰልጣኝ`** | Fix homograph (`boring`/`trainee`) |
| `ቢያደርጉትም` / `ተናግረዋል` (1 person) | **`ቢያደርገውም`** / **`ተናግሯል`** | Casual singular `he`/`she` instead of stiff respect plural |

---

## 2. Real Before → After Coherence Benchmarks (Study Carefully)

### Benchmark A — Vague / Convoluted Joke & Literal Idiom Calque
**BAD (Stiff, baffling literal calques):**
> 👀 | በፎቶው ላይ ያለው ምን እንደሆነ ታውቃለህ? አይደለም፣ ያ በሃዋይ ወይም በሞቃታማ ሀገራት የሆነ ቦታ ላይ የሚገኘው አዲሱ የማንቸስተር ዩናይትድ ልምምድ ሜዳ አይደለም።
> ያ የማንቸስተር ዩናይትድ እና የታምፓ ቤይ ቡካኔርስ **አብሮ-ባለቤት** ጆኤል ግሌዘር በፍሎሪዳ ፓም ቢች የባህር ዳርቻ ላይ የሚገኝ ግቢ በ68 ሚሊዮን ዶላር መግዛቱ ነው።
> ስለዚህ በክረምቱ የዝውውር መስኮት ብዙ ተጫዋቾችን አትጠብቁ፤ **ነገሩ በራሱ አይሞቅም! ከዚህ ዓይነት ፖሊሲ የተነሳ የደጋፊዎች መቀመጫ ካልተቃጠለ በስተቀር...** 😅💸

**Problems fixed**:
- `አብሮ-ባለቤት` → `ተባባሪ ባለቤት`.
- `"ነገሩ በራሱ አይሞቅም! ከዚህ ዓይነት ፖሊሲ የተነሳ የደጋፊዎች መቀመጫ ካልተቃጠለ በስተቀር..."` is an incoherent word-for-word calque of a vague Russian/English pun ("nothing heats itself up unless fans' seats catch fire from this policy"). Rewrite into **clear, natural, witty Amharic banter** that carries the exact joke cleanly without confusing readers!

**GOOD (Coherent, natural, witty Ethiopian Amharic):**
> 👀 | በፎቶው ላይ ያለው ምን እንደሆነ ታውቃለህ? አይደለም፣ ያ በሃዋይ ወይም በሞቃታማ ሀገር የሚገኘው አዲሱ የማንቸስተር ዩናይትድ ልምምድ ሜዳ አይደለም።
>
> ያ የማንቸስተር ዩናይትድ እና የታምፓ ቤይ ቡካኔርስ ተባባሪ ባለቤት ጆኤል ግሌዘር በፍሎሪዳ ፓም ቢች የባህር ዳርቻ ላይ በ68 ሚሊዮን ዶላር የገዛው ግቢ ነው።
>
> ስለዚህ በክረምቱ የዝውውር መስኮት ብዙ ፈራሚዎችን አትጠብቁ፤ ከዚህ አካሄድ የተነሳ የደጋፊዎች ንዴት ካልገነፈለ በስተቀር ነገሩ ቀዝቃዛ ነው... 😅💸

---

### Benchmark B — Long Pundit / Tactical Quote Coherence (Jamie Carragher)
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

### Benchmark C — Lifeless / Disjointed Banter ("Give it life & sense")
**BAD (Flat, confusing literal translation):**
> የፖቼ ነርቮች አሁን አልፈዋል...
> 0% ፍርድ - 100% መረዳት !!

**GOOD (Lively, understandable, natural Ethiopian fan expression with restrained emojis):**
> ፖቼቲኖ አሁን ትዕግስቱ እያለቀ ነው... 😩
>
> 0% ወቀሳ — 100% መረዳት ብቻ !! 🔥

---

### Benchmark D — Wrong Nickname / Spelling + Natural Expression
**BAD:**
> ማንቸስተር ዩናይትድ እንደገና ተሸነፈ !!
> **ማንኩኒያኖቹ** ባለፉት 15 ጨዋታዎች 1 ድል ብቻ አላቸው። ከፖቼቲኖ ጋርም 3 ሽንፈቶች እና 1 አቻ ተመዝግበዋል።
> ማንቸስተር ዩናይትድ 20ኛ ደረጃ ላይ ያልወደቀው በቼልሲ **እብድ** ካምባክ ብቻ ነው።

**GOOD:**
> ማንቸስተር ዩናይትድ እንደገና ተሸነፈ !! 📉
>
> **ማንቹሪያኖቹ** ባለፉት 15 ጨዋታዎች 1 ድል ብቻ ነው ያላቸው። ከፖቼቲኖ ጋርም 3 ሽንፈት እና 1 አቻ ተመዝግቧል።
>
> ዩናይትድ 20ኛ ደረጃ ላይ ያልወደቀው በቼልሲ አስገራሚ ካምባክ ብቻ ነው !! 😅

---

## 3. Source-Driven Hashtag & Bullet Sanity Check
1. **Top Hashtags (`#NEW`, `#UPDATE`, `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ`)**:
   - Hashtags are **RARE** and strictly **source-based**, NOT automatic polish decorations.
   - If the draft has `#NEW`, `#UPDATE`, or `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ` slapped on a routine news/banter/stat post where the source text did NOT say it was breaking/new/update/series, **remove that ungrounded top hashtag**.
2. **Bullet Characters**:
   - Never leave doubled `◍◍` bullets. Allow varied clean symbols (`•`, `—`, `▪`, `▸`, `🔹`, `-`, `1.`, `◍`).
3. **Zero Fact Drift**:
   - Never add unmentioned players, fees, scores, or source tags. Keep every real detail accurate.
