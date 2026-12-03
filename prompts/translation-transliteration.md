# Translation & Football Transliteration Skill Reference

> Referenced by `./system-prompt.md`. Enforces ad/spam rejection, Stage 1 Native English normalization (correcting names/terms first), Stage 2 word-by-word, line-by-line natural everyday Ethiopian Amharic with end-to-end self-review, exact direct speech inside quotes, clean name spacing, and pure Ethiopic output hygiene.

---

## 1. Stage-by-Stage Language Pipeline

### Step 0 — Ad Rejection & Bottom Clutter Stripping

- **Reject entirely (`rejected: true`)** if the post is:
  - Empty / zero-text / meaningless placeholder (`0 0 0`, only handles/timestamps, UI fragments).
  - Pure betting, crypto-casino, referral, channel-promo, or non-news spam.
- **Strip unrelated bottom promo lines** when a genuine football post has a sponsor ad appended at the bottom (e.g., `💧 Rainbet.com...`, `ሩቤት – የስፖርት ውርርድ #1`, `1xBet`, `Non-KYC crypto casino`, `Show more`, `Show less`, Telegram web-preview media placeholders like `photo` / `post media`). Keep legitimate journalistic credits/handles that belong to the news report.

### Step A — Non-English & Mixed-Language Normalization → Native Football English (`englishText`)

Telegram football sources frequently publish in **Russian**, **Arabic**, **Persian/Farsi**, **Spanish**, **French**, **Italian**, **German**, **Portuguese**, or mixed-script posts.

1. **Translate word by word, line by line into natural native football English**:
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
2. Preserve **every line break**, **every quotation mark**, **exact 1st/2nd/3rd person pronouns**, and **every explicit detail** in `englishText`. Never summarize or invent unstated context.

---

### Step B — Native English → Natural Native Amharic + End-to-End Polish

#### Core Golden Rules
1. **Word for word, line by line**: Every line and clause in `englishText` MUST appear in the same order and with the same line breaks in `amharicText`. Never skip lines, never condense multiple sentences into a vague summary, and never add parenthetical translator notes.
2. **Direct speech under quotes stays 100% direct**:
   - Keep `"..."` and translate **exactly as they talk** (`"እዚህ መቆየት እፈልጋለሁ። ደጋፊዎቻችንን እናምናለን።"`), NEVER switching to 3rd-person (`"እዚህ መቆየት እንደሚፈልግ ተናግሯል"`).
3. **Very natural everyday Amharic — zero stiffness, zero meaning drift**:
   - Write crisp, natural Ethiopian Amharic that flows naturally like a real Ethiopian sports journalist—never stiff textbook phrasing, never vague paraphrasing.
   - Keep the exact intention of every sentence while letting the Amharic phrasing read natively.
4. **End-to-end self-review before sending**:
   - Verify **zero non-Ethiopic script leaks** (never Georgian `ჯ`, Bengali `ে`, Greek `γ`, Arabic `ح`, or Cyrillic inside Amharic words).
   - Verify **no wrong Amharic homographs**:
     - `coach` / `manager` / `head coach` → **`አሰልጣኝ`** / **`ዋና አሰልጣኝ`** (NEVER `አሰልቺ` = boring, NEVER `ሰልጣኝ` = trainee!).
     - `relegation` → **`መውረድ`** (NEVER mixed-script `መحረድ`).
     - `summer` → **`በጋ`** (`የበጋው የዝውውር መስኮት`); `winter` → **`ክረምት`** (`የክረምቱ የዝውውር መስኮት` or `የጥር የዝውውር መስኮት` if January).
     - `left-back` / `centre-back` / `striker` → `የግራ ተከላካይ` / `የመሃል ተከላካይ` / `አጥቂ`.

---

## 2. Mandatory Transliteration Glossary (Avoid Robotic Calques!)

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
| Comeback | **`ካምባክ`** or natural **`ተመልሶ አሸነፈ`** | robotic literalism |

---

## 3. Name Spacing, Phonetics & Anti-Corruption Rules (CRITICAL)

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
   - Ruben Amorim → **`ሩበን አሞሪም`**, Erik ten Hag → **`ኤሪክ ቴን ሃግ`**
   - Bruno Fernandes → **`ብሩኖ ፈርናንዴዝ`**, Marcus Rashford → **`ማርከስ ራሽፎርድ`**, Kobbie Mainoo → **`ኮቢ ማይኑ`**
2. **NEVER double or stutter syllables** and **NEVER infer/insert unmentioned people**.
3. **Standard clubs**:
   - Arsenal → `አርሰናል`, Chelsea → `ቼልሲ`, Liverpool → `ሊቨርፑል`, Manchester City → `ማንቸስተር ሲቲ`, Manchester United → `ማንቸስተር ዩናይትድ`, Newcastle → `ኒውካስል`, Tottenham → `ቶተንሃም`
   - Real Madrid → `ሪያል ማድሪድ`, Barcelona → `ባርሴሎና`, Bayern Munich → `ባየር ሙኒክ`, PSG → `ፒኤስጂ`
   - **NEVER** translate club or person name words literally.

---

## 4. Forbidden Anti-Patterns (Strict Rejection List)

NEVER output:
1. Third-person paraphrase of a direct quote (`"...ብለዋል"` / `"...እንደሆነ ገልጿል"`) when the source uses quotation marks `"..."` or direct 1st/2nd person speech.
2. Mixed-script characters (`ჯ`, `ে`, `γ`, `ح`, Cyrillic) or stray trailing typos (`ደርሷልአ`).
3. Wrong Amharic words (`አሰልቺ` = boring or `ሰልጣኝ` = trainee for manager/coach; always use `አሰልጣኝ`).
4. Parenthetical AI notes (`(በክረምት ምትክ...)`) or unrelated bottom betting/casino ads (`Rainbet`, `ሩቤት`).
5. Robotic calques (`የአሸናፊዎች ውድድር`, `መተየብ ትግበራ ራስገዝ`, `እዚህ እንሄዳለን`, `ቀዳሚ ሊግ`, `ንጹህ ወረቀት`).
