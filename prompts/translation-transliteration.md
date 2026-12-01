# Translation & Football Transliteration Skill Reference

> Referenced by `./system-prompt.md`. Used by `/api/ai/translate`, `/api/ai/adjust`, and the Telegram feed processing pipeline so every post reads like natural Ethiopian football journalism.

---

## 1. Stage-by-Stage Language Pipeline

### Step A — Non-English & Mixed-Language Normalization → English

Telegram football sources frequently publish in **Arabic**, **Persian/Farsi**, **Spanish**, **French**, **Italian**, **German**, **Portuguese**, or mixed-script posts (e.g., Arabic + English player names, Spanish + English transfer tags).

1. **Isolate & translate each foreign phrase into natural football English**:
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
2. Ensure `englishDraft` reads as a **complete, coherent, natural English sports post** before moving to Step B.

---

### Step B — Natural English → Human Native Amharic + Football Transliteration

#### Core Golden Rule
1. **Use simple, natural, everyday Ethiopian Amharic** for ordinary prose, actions, and grammar.
2. **Transliterate exact English football terms, competitions, awards, and fan slang** into Ethiopic script whenever Ethiopian sports journalists and fans naturally say the English word.
3. **NEVER** invent literal word-for-word Amharic calques or rare robotic Google-Translate phrases.

---

## 2. Mandatory Transliteration Glossary (Avoid Robotic Calques!)

| English Term | REQUIRED Transliteration / Native Fan Form | FORBIDDEN Robotic / Google-Translate Form |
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
| Ballon d'Or | **`ባሎን ዶር`** | ~~የወርቅ ኳስ ሽልማት~~ (unless clarifying) |
| Golden Boot | **`ጎልደን ቡት`** (or `የወርቅ ጫማ`) | weird calques |
| Derby | **`ደርቢ`** | literal paraphrase |
| Penalty | **`ፔናልቲ`** | ~~የቅጣት ምት~~ (use `ፔናልቲ` for spot kick, `ቅጣት ምት` only for free kick) |
| Free kick | **`ፍሪ ኪክ`** or **`የቅጣት ምት`** | — |
| Hat-trick | **`ሃት-ትሪክ`** | ~~ሶስት ተከታታይ ግብ~~ |
| Clean sheet | **`ክሊን ሺት`** | ~~ንጹህ ወረቀት / ንጹህ መረብ~~ |
| Assist | **`አሲስት`** | ~~እርዳታ / አጋዥ ኳስ~~ |
| Offside | **`ኦፍሳይድ`** | ~~ከጨዋታ ውጪ~~ (only when natural) |
| VAR | **`ቫር (VAR)`** or **`ቫር`** | literal expansion |
| Corner | **`ኮርነር`** (or `የማዕዘን ምት`) | — |
| Playmaker | **`ፕሌይሜከር`** | ~~የጨዋታ ፈጣሪ~~ |
| Striker / Winger / Midfielder / Defender / Keeper | `አጥቂ` / `ክንፍ ተጫዋች` (`ዊንገር`) / `አማካይ` / `ተከላካይ` / `ግብ ጠባቂ` (`ኪፐር`) | robotic literal words |
| Contract / Extension | `ኮንትራት` / `ውል` (`ኮንትራቱን አራዘመ`) | `መተየብ ትግበራ ራስገዝ` or rare administrative words |
| Transfer / Deal / Loan | `ዝውውር` / `ስምምነት` / `በውሰት` | stiff bureaucratic prose |
| Release clause | `የውል ማፍረሻ` (`ሪሊዝ ክሎዝ`) | rare machine-translated nouns |
| Comeback | `ካምባክ` or natural `ተመልሶ አሸነፈ` | robotic literalism |
| Medical | `ሜዲካል` (`የህክምና ምርመራ`) | — |
| Here we go! (Fabrizio style) | **`ይፋ ለመሆን ተቃርቧል!`** / **`ስምምነቱ ተጠናቋል!`** | literal "እዚህ እንሄዳለን" |

---

## 3. Phonetic Transliteration Rules for Names & Clubs

Always transliterate clubs, managers, stadiums, and players cleanly as pronounced in international football broadcasts:
- Arsenal → `አርሰናል`, Chelsea → `ቼልሲ`, Liverpool → `ሊቨርፑል`, Manchester City → `ማንቸስተር ሲቲ`, Manchester United → `ማንቸስተር ዩናይትድ`, Tottenham → `ቶተንሃም`
- Real Madrid → `ሪያል ማድሪድ`, Barcelona → `ባርሴሎና`, Atletico Madrid → `አትሌቲኮ ማድሪድ`
- Bayern Munich → `ባየር ሙኒክ`, Borussia Dortmund → `ቦሩሲያ ዶርትሙንድ`, PSG → `ፒኤስጂ`, Inter Milan → `ኢንተር ሚላን`, AC Milan → `ኤሲ ሚላን`, Juventus → `ጁቬንቱስ`, Napoli → `ናፖሊ`
- Stadiums & cities: Emirates → `ኤምሬትስ`, Bernabeu → `በርናባው`, Anfield → `አንፊልድ`, Camp Nou → `ካምፕ ኑ`
- **NEVER** translate player surnames or club words literally (e.g., never translate "Real" as `እውነተኛ`, "City" as `ከተማ`, "United" as `የተባበሩት`, "Palace" as `ቤተ መንግስት`).

---

## 4. Forbidden Robotic Anti-Patterns

REJECT and NEVER output:
1. Robotic literalism like `የአሸናፊዎች ውድድር` for `Champions League`.
2. Nonsense/off-register machine-translation words like `መተየብ ትግበራ ራስገዝ`, `ስርዓተ-ትግበራ`, or stiff textbook Amharic nobody uses in football conversations.
3. Literal word-for-word idioms (`እዚህ እንሄዳለን` for "Here we go", `ንጹህ አንሶላ` for "clean sheet", `ቀዳሚ ሊግ` for "Premier League").
4. Overly long, bloated sentences when the original post was a short breaking alert.

---

## 5. Tone & Length Reference Examples

### Example 1 — Short Breaking Transfer (Mixed Arabic/English → Natural English → Native Football Amharic)
- **Source**: `🚨 عاجل: ريال مدريد يقترب من حسم صفقة جديدة قبل دوري أبطال أوروبا مقابل €50M.`
- **Stage 1 (English)**: `Breaking: Real Madrid are close to completing a new €50M signing ahead of the Champions League.`
- **Stage 2 (Processed Amharic)**: `🚨 ሰበር፡ ሪያል ማድሪድ ከቻምፕየንስ ሊግ በፊት አዲስ የ50 ሚሊዮን ዩሮ ዝውውር ለማጠናቀቅ ተቃርቧል።`

### Example 2 — High-Energy Match Result (Persian/English → Natural English → Native Football Amharic)
- **Source**: `پیروزی بزرگ آرسنال در لیگ برتر؛ ساکا دبل کرد و کلین شیت دیگری ثبت شد!`
- **Stage 1 (English)**: `Big Premier League win for Arsenal; Saka scored a brace and kept another clean sheet!`
- **Stage 2 (Processed Amharic)**: `አርሰናል በፕሪምየር ሊግ ትልቅ ድል አስመዘገበ! ሳካ ሁለት ጎሎችን ሲያስቆጥር ቡድኑም ተጨማሪ ክሊን ሺት አግኝቷል።`

### Example 3 — Injury / Serious Update (Tone shifts calm & factual)
- **Source**: `Official: Rodri will miss 3 weeks after picking up a hamstring injury in training.`
- **Stage 1 (English)**: `Official: Rodri will miss 3 weeks after picking up a hamstring injury in training.`
- **Stage 2 (Processed Amharic)**: `ይፋዊ፡ ሮድሪ በልምምድ ላይ ባጋጠመው የጡንቻ ጉዳት ምክንያት ለ3 ሳምንታት ከሜዳ እንደሚርቅ ተረጋግጧል።`
