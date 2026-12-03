# Translation & Football Transliteration Skill Reference

> Referenced by `./system-prompt.md`. Enforces strict word-for-word, line-by-line fidelity, exact direct speech inside quotes, natural everyday Ethiopian Amharic, clean name spacing, and football transliterations for `/api/ai/translate`, `/api/ai/adjust`, and the Telegram feed pipeline.

---

## 1. Stage-by-Stage Language Pipeline

### Step A — Non-English & Mixed-Language Normalization → Exact English (`englishDraft`)

Telegram football sources frequently publish in **Arabic**, **Persian/Farsi**, **Spanish**, **French**, **Italian**, **German**, **Portuguese**, or mixed-script posts.

1. **Translate line by line, clause by clause into faithful football English**:
   - **Arabic football idioms**:
     - `عاجل` / `رسمياً` → `Breaking:` / `Official:`
     - `دوري أبطال أوروبا` → `Champions League`
     - `الدوري الإنجليزي الممتاز` → `Premier League`
     - `الانتقالات الصيفية / الشتوية` → `summer / winter transfer window`
     - `ركلة جزاء` → `penalty`
     - `هاتريك` → `hat-trick`
     - `شباك نظيفة` → `clean sheet`
   - **Persian / Farsi football idioms**:
     - `فوری` / `رسمی` → `Breaking:` / `Official:`
     - `لیگ قهرمانان اروپا` → `Champions League`
     - `لیگ برتر انگلیس` → `Premier League`
     - `نقل و انتقالات` → `transfers`
     - `ضربه پنالتی` → `penalty`
     - `کلین شیت` → `clean sheet`
   - **Spanish / French / Italian / German**:
     - `Última hora` / `Oficial` / `Mercato` / `Ufficiale` → `Breaking:` / `Official:` / `Transfer market`
     - `Liga de Campeones` / `Ligue des Champions` → `Champions League`
     - `Balón de Oro` / `Ballon d'Or` → `Ballon d'Or`
2. Preserve **every line break**, **every quotation mark**, **exact 1st/2nd/3rd person pronouns**, and **every explicit detail** in `englishDraft`. Never summarize or invent unstated context.

---

### Step B — Exact English → Natural Native Amharic + Football Transliteration

#### Core Golden Rules
1. **Word for word, line by line**: Every line and clause in `englishDraft` MUST appear in the same order and with the same line breaks in `amharicText`. Never skip lines, never condense multiple sentences into one vague summary, and never invent new ideas.
2. **Direct speech under quotes stays 100% direct**:
   - If the text is a quote (`"I want to stay here. We trust the fans."`), keep `"..."` and translate **exactly as they talk** (`"እዚህ መቆየት እፈልጋለሁ። ደጋፊዎቻችንን እናምናለን።"`), NEVER switching to 3rd-person (`"እዚህ መቆየት እንደሚፈልግ ተናግሯል"`).
   - If a whole post is a direct quote without a speaker name, keep it as direct 1st-person speech—do NOT invent `"ተናግሯል"` or guess who said it.
3. **More natural than formal—without changing meaning**:
   - Use clear, natural, everyday Ethiopian Amharic (the way sports writers and fans actually talk), not stiff, textbook, or hyper-formal Amharic.
   - Never add fluff, never retransform metaphors or statements into something different, and only adjust phrasing where strictly necessary so the Amharic sentence makes natural sense in context.
4. **Transliterate international football terms** instead of awkward literal calques.

---

## 2. Mandatory Transliteration Glossary (Avoid Robotic Calques!)

| English Term | REQUIRED Transliteration / Natural Form | FORBIDDEN Robotic / Google-Translate Form |
| --- | --- | --- |
| Champions League | **`ቻምፕየንስ ሊግ`** | ~~የአሸናፊዎች ውድድር~~ |
| Premier League | **`ፕሪምየር ሊግ`** | ~~ቀዳሚው ሊግ / የመጀመሪያ ደረጃ ሊግ~~ |
| Europa League | **`ዩሮፓ ሊግ`** | ~~የአውሮፓ ውድድር~~ |
| Conference League | **`ኮንፈረንስ ሊግ`** | ~~የጉባኤ ሊግ~~ |
| La Liga | **`ላ ሊጋ`** | literal translation |
| Serie A | **`ሴሪ ኤ`** | literal translation |
| Bundesliga | **`ቡንደስሊጋ`** | literal translation |
| Ligue 1 | **`ሊግ 1`** | literal translation |
| World Cup | **`የዓለም ዋንጫ`** or **`ወርልድ ካፕ`** | stiff archaic forms |
| Club World Cup | **`ክለብ ወርልድ ካፕ`** | stiff literal forms |
| Ballon d'Or | **`ባሎን ዶር`** | ~~የወርቅ ኳስ ሽልማት~~ |
| Golden Boot | **`ጎልደን ቡት`** (or `የወርቅ ጫማ`) | weird calques |
| Derby | **`ደርቢ`** | literal paraphrase |
| Penalty | **`ፔናልቲ`** | ~~የቅጣት ምት~~ (use `ፔናልቲ` for spot kick, `ቅጣት ምት` only for free kick) |
| Free kick | **`ፍሪ ኪክ`** or **`የቅጣት ምት`** | — |
| Hat-trick | **`ሃት-ትሪክ`** | ~~ሶስት ተከታታይ ግብ~~ |
| Clean sheet | **`ክሊን ሺት`** | ~~ንጹህ ወረቀት / ንጹህ መረብ~~ |
| Assist | **`አሲስት`** | ~~እርዳታ / አጋዥ ኳስ~~ |
| Offside | **`ኦፍሳይድ`** | stiff phrases |
| VAR | **`ቫር (VAR)`** or **`ቫር`** | literal expansion |
| Corner | **`ኮርነር`** (or `የማዕዘን ምት`) | — |
| Playmaker | **`ፕሌይሜከር`** | ~~የጨዋታ ፈጣሪ~~ |
| Striker / Winger / Midfielder / Defender / Keeper | `አጥቂ` / `ክንፍ ተጫዋች` (`ዊንገር`) / `አማካይ` / `ተከላካይ` / `ግብ ጠባቂ` (`ኪፐር`) | robotic literal words |
| Contract / Extension | `ኮንትራት` / `ውል` (`ኮንትራቱን አራዘመ`) | `መተየብ ትግበራ ራስገዝ` or rare administrative words |
| Transfer / Deal / Loan | `ዝውውር` / `ስምምነት` / `በውሰት` | stiff bureaucratic prose |
| Release clause | `የውል ማፍረሻ` (`ሪሊዝ ክሎዝ`) | rare machine-translated nouns |
| Comeback | `ካምባክ` or natural `ተመልሶ አሸነፈ` | robotic literalism |
| Medical | `ሜዲካል` (`የህክምና ምርመራ`) | — |
| Here we go! (when explicitly in source) | **`ይፋ ለመሆን ተቃርቧል!`** / **`ስምምነቱ ተጠናቋል!`** | literal "እዚህ እንሄዳለን" |

---

## 3. Name Spacing, Phonetics & Anti-Stutter Rules (CRITICAL)

1. **ALWAYS put a space between every part of a name** (first name + surname) and use pure Ethiopic script (never mix Georgian/Cyrillic/other script characters):
   - Mauricio Pochettino → **`ማውሪሲዮ ፖቼቲኖ`** (NEVER glued `ማውሪሲዮፖቼቲኖ`)
   - Fabrizio Romano → **`ፋብሪዝዮ ሮማኖ`** (NEVER glued `ፋብሪዝዮሮማኖ`, NEVER stuttered `ፋብሪዝዮ ፓብሪዝዮ ሮማኖ`)
   - Ruben Amorim → **`ሩበን አሞሪም`**
   - Erik ten Hag → **`ኤሪክ ቴን ሃግ`**
   - Bruno Fernandes → **`ብሩኖ ፈርናንዴዝ`**
   - Marcus Rashford → **`ማርከስ ራሽፎርድ`**
   - Kobbie Mainoo → **`ኮቢ ማይኑ`**
2. **NEVER double or stutter syllables** when transliterating any person or club name.
3. **NEVER infer or insert unmentioned people** (e.g., never add `ፋብሪዝዮ ሮማኖ` or any speaker/journalist name if not explicitly present in the source post).
4. Standard clubs & stadiums:
   - Arsenal → `አርሰናል`, Chelsea → `ቼልሲ`, Liverpool → `ሊቨርፑል`, Manchester City → `ማንቸስተር ሲቲ`, Manchester United → `ማንቸስተር ዩናይትድ`, Tottenham → `ቶተንሃም`
   - Real Madrid → `ሪያል ማድሪድ`, Barcelona → `ባርሴሎና`, Atletico Madrid → `አትሌቲኮ ማድሪድ`
   - Bayern Munich → `ባየር ሙኒክ`, Borussia Dortmund → `ቦሩሲያ ዶርትሙንድ`, PSG → `ፒኤስጂ`, Inter Milan → `ኢንተር ሚላን`, AC Milan → `ኤሲ ሚላን`, Juventus → `ጁቬንቱስ`, Napoli → `ናፖሊ`
   - **NEVER** translate club or person name words literally (never turn "United" into `የተባበሩት`, "Real" into `እውነተኛ`, "City" into `ከተማ`, "Palace" into `ቤተ መንግስት`).

---

## 4. Forbidden Anti-Patterns (Strict Rejection List)

NEVER output:
1. Third-person paraphrase of a direct quote (`"...ብለዋል"` / `"...እንደሆነ ገልጿል"`) when the source uses quotation marks `"..."` or direct 1st/2nd person speech.
2. Mashed/unspaced names (`ማውሪሲዮፖቼቲኖ`), mixed-script glyphs, or stuttered/repeated names (`ፋብሪዝዮ ፓብሪዝዮ ሮማኖ`).
3. Inferred/hallucinated names, extra sentences, or altered expressions not written in the original post.
4. Robotic calques (`የአሸናፊዎች ውድድር`, `መተየብ ትግበራ ራስገዝ`, `እዚህ እንሄዳለን`, `ቀዳሚ ሊግ`, `ንጹህ ወረቀት`).
5. Overly stiff, bureaucratic Amharic (`በማለት አስታውቀዋል` / `ከፍተኛ የሆነ...`) when natural spoken Amharic keeps the exact same meaning cleanly.

---

## 5. Strict Contrast Examples (Follow Exact Patterns)

### Example 1 — Direct Speech Under Quotes (Exact 1st Person, Word for Word, Line by Line)
- **Source**:
  `Mauricio Pochettino:`
  `"I'm very happy with the team tonight.`
  `We didn't give up and we deserved the three points."`
- **❌ WRONG (3rd person + glued name + stiff formal)**:
  `ማውሪሲዮፖቼቲኖ በዛሬው ጨዋታ በቡድኑ ደስተኛ እንደሆነና ተስፋ ባለመቁረጣቸው ሶስቱን ነጥብ እንዳገኙ ገልጿል።`
- **✅ RIGHT (Exact direct speech, natural Amharic, line by line, proper space)**:
  `ማውሪሲዮ ፖቼቲኖ፡-`
  `"ዛሬ ማታ በቡድኑ በጣም ደስተኛ ነኝ።`
  `ተስፋ አልቆረጥንም፤ ሶስቱንም ነጥብ ይገባን ነበር።"`

### Example 2 — Multi-Line Post Preserved Line by Line (Zero Summarizing or Inference)
- **Source**:
  `🚨 عاجل:`
  `مانشستر يونايتد يراقب وضع اللاعب عن قرب.`
  `لا توجد مفاوضات رسمية حتى الآن، لكن النادي معجب بمستواه.`
- **Stage 1 (`englishDraft`)**:
  `🚨 Breaking:`
  `Manchester United are closely monitoring the player's situation.`
  `There are no official negotiations so far, but the club likes his level.`
- **Stage 2 (`amharicText`)**:
  `🚨 ሰበር፡`
  `ማንቸስተር ዩናይትድ የተጫዋቹን ሁኔታ በቅርበት እየተከታተለ ነው።`
  `እስካሁን ይፋዊ ድርድር የለም፣ ነገር ግን ክለቡ አቋሙን ይወደዋል።`

### Example 3 — Natural Conversational Register Without Altering Meaning
- **Source**: `"This defeat hurts a lot, we have to wake up before the Champions League."`
- **❌ WRONG (robotic/formal + calque)**: `"ይህ ሽንፈት እጅግ በጣም የሚጎዳ ሲሆን ከየአሸናፊዎች ውድድር በፊት መንቃት አለብን።"`
- **✅ RIGHT (natural, exact, faithful)**: `"ይህ ሽንፈት በጣም ያማል፤ ከቻምፕየንስ ሊግ በፊት መንቃት አለብን።"`
