import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBottomWatermark,
  buildAdjustmentSystemInstruction,
  buildAgiAdminSystemInstruction,
  buildCoherenceAuditorSystemInstruction,
  buildConsistencyVerdictSystemInstruction,
  buildFinalJournalistSystemInstruction,
  buildStage2AmharicSystemInstruction,
  buildTranslationSystemInstruction,
  computeLengthGuidance,
  createBoundedTranslationCache,
  detectUnexpectedScriptChars,
  isPureAdOrEmptyPost,
  loadAgiAdminPrompts,
  loadCoherenceAuditorPrompts,
  loadConsistencyVerdictPrompts,
  loadEditorialPrompts,
  loadFinalJournalistPrompts,
  sanitizeProcessedAmharic,
  stripUnrelatedBottomAds,
} from './prompts';

test('loadEditorialPrompts reads system-prompt.md and translation-transliteration.md from prompts/', () => {
  const prompts = loadEditorialPrompts(true);
  assert.match(prompts.systemPrompt, /translation-transliteration\.md/);
  assert.match(prompts.systemPrompt, /ቻምፕየንስ ሊግ/);
  assert.match(prompts.translationSkill, /Champions League/);
  assert.match(prompts.translationSkill, /የአሸናፊዎች ውድድር/);
  assert.match(prompts.translationSkill, /መተየብ ትግበራ ራስገዝ/);
  assert.match(prompts.translationSkill, /ቢያደርገውም/);

  const combined = buildTranslationSystemInstruction();
  assert.ok(combined.includes(prompts.systemPrompt));
  assert.ok(combined.includes(prompts.translationSkill));
  assert.match(combined, /line by line/i);
  assert.match(combined, /DIRECT SPEECH UNDER QUOTES/i);
  assert.match(combined, /ማውሪሲዮ ፖቼቲኖ/);

  const stage2Prompt = buildStage2AmharicSystemInstruction();
  assert.match(stage2Prompt, /Stage 2 Execution Mode/);
  assert.match(stage2Prompt, /ቢያደርጉትም/);

  const adjustPrompt = buildAdjustmentSystemInstruction();
  assert.match(adjustPrompt, /Editorial Revision Mode/);
});

test('loadFinalJournalistPrompts reads final-journalist-system-prompt.md and final-journalist-skill.md', () => {
  const prompts = loadFinalJournalistPrompts(true);
  assert.match(prompts.systemPrompt, /@united_editor/);
  assert.match(prompts.systemPrompt, /ZERO MEANING DRIFT/);
  assert.doesNotMatch(prompts.skillGuide, /^#NEW$/m);
  assert.doesNotMatch(prompts.skillGuide, /^#UPDATE$/m);
  assert.doesNotMatch(prompts.skillGuide, /^#ጥሩ_እይታ_ከቻናላችን_ተከታታይ$/m);
  assert.match(prompts.skillGuide, /No Auto-Hashtags/i);
  assert.match(prompts.skillGuide, /Sky sport/);
  assert.match(prompts.skillGuide, /Fabrizio Romano/);
  assert.match(prompts.skillGuide, /ኦርንስታይንም/);

  const combined = buildFinalJournalistSystemInstruction('@united_editor');
  assert.ok(combined.includes(prompts.systemPrompt));
  assert.ok(combined.includes(prompts.skillGuide));
});

test('loadConsistencyVerdictPrompts loads consistency system prompt and rigorous skill examples', () => {
  const prompts = loadConsistencyVerdictPrompts(true);
  assert.match(prompts.systemPrompt, /reject_duplicate/);
  assert.match(prompts.systemPrompt, /confirm_short/);
  assert.match(prompts.systemPrompt, /link_continuation/);
  assert.match(prompts.systemPrompt, /reject_redundant_source/);
  assert.match(prompts.skillGuide, /Fabrizio Romano/);
  assert.match(prompts.skillGuide, /David Ornstein/);
  assert.match(prompts.skillGuide, /ኦርኔስቴንም አረጋግጦታል/);

  const combined = buildConsistencyVerdictSystemInstruction();
  assert.ok(combined.includes(prompts.systemPrompt));
  assert.ok(combined.includes(prompts.skillGuide));
});

test('loadCoherenceAuditorPrompts loads coherence auditor system prompt and skill rules', () => {
  const prompts = loadCoherenceAuditorPrompts(true);
  assert.match(prompts.systemPrompt, /ማንቹሪያኖቹ/);
  assert.match(prompts.systemPrompt, /ተባባሪ ባለቤት/);
  assert.match(prompts.systemPrompt, /እነሆ/);
  assert.match(prompts.skillGuide, /ጄሚ ካራገር/);
  assert.match(prompts.skillGuide, /አስገራሚ ካምባክ/);

  const combined = buildCoherenceAuditorSystemInstruction(true);
  assert.ok(combined.includes(prompts.systemPrompt));
  assert.ok(combined.includes(prompts.skillGuide));
  assert.match(combined, /Preserve Telegram Formatting Mode/);
});

test('loadAgiAdminPrompts loads Ander Herrera 21 autonomous admin prompt and dual EAT/Ethiopian temporal skills', () => {
  const prompts = loadAgiAdminPrompts(true);
  assert.match(prompts.systemPrompt, /𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊/);
  assert.match(prompts.systemPrompt, /Africa\/Addis_Ababa/);
  assert.match(prompts.systemPrompt, /6:45 ቀን/);
  assert.match(prompts.systemPrompt, /7-day/i);
  assert.match(prompts.skillGuide, /post_now/);
  assert.match(prompts.skillGuide, /schedule_slot/);
  assert.match(prompts.skillGuide, /hold_for_window/);
  assert.match(prompts.skillGuide, /skip_reject/);
  assert.match(prompts.skillGuide, /6:45 ቀን/);

  const combined = buildAgiAdminSystemInstruction('@united_editor');
  assert.ok(combined.includes(prompts.systemPrompt));
  assert.ok(combined.includes(prompts.skillGuide));
  assert.match(combined, /@united_editor/);
});

test('applyBottomWatermark strips foreign footer handles and appends clean double @united_editor watermark', () => {
  const input = [
    '#NEW',
    '',
    'አንድሬ ኦናና በዚህ ክረምት በውሰት ማንቸስተር ዩናይትድን ይለቃል ተብሎ ይጠበቃል !!',
    '',
    '[ Sky sport ]',
    '',
    '@Man_United_Ethiopia_Fans',
    '@Man_United_Ethiopia_Fans',
  ].join('\n');

  const result = applyBottomWatermark(input, '@united_editor');
  assert.equal(
    result,
    [
      '#NEW',
      '',
      'አንድሬ ኦናና በዚህ ክረምት በውሰት ማንቸስተር ዩናይትድን ይለቃል ተብሎ ይጠበቃል !!',
      '',
      '[ Sky sport ]',
      '',
      '@united_editor',
      '@united_editor',
    ].join('\n')
  );
});

test('computeLengthGuidance scales tier and preserves line count guidance', () => {
  assert.equal(computeLengthGuidance('Arsenal beat Chelsea 2-0!').tier, 'short');
  assert.equal(computeLengthGuidance('A'.repeat(240)).tier, 'medium');
  assert.equal(computeLengthGuidance('B'.repeat(600)).tier, 'long');
  assert.match(computeLengthGuidance('Line 1\nLine 2\nLine 3').guidance, /Preserve all 3 source lines/);
});

test('sanitizeProcessedAmharic eliminates forbidden calques, stray fences, mixed scripts, chopped words, and wrong names/coach words', () => {
  const dirty =
    '```text\nማურিসিዮፖቼቲኖ እና ፋብሪዝዮ ፓብሪዝዮ ሮማኖ በየአሸናፊዎች ውድድር ላይ ተገናኙ። መተየብ ትግበራ ራስገዝ\n```';
  const clean = sanitizeProcessedAmharic(dirty);
  assert.equal(
    clean,
    'ማውሪሲዮ ፖቼቲኖ እና ፋብሪዝዮ ሮማኖ በቻምፕየንስ ሊግ ላይ ተገናኙ።'
  );

  const mixedScript =
    'ሳሙኤል ላክበርስት እና ჯේሰን ዊልኮክስ ከዋና አሰልቺ ጋር ተነጋገሩ። ፀጉሩን እንደሚላ ቃል ገባ። (በክረምት ምትክ በምንጩ መሰረት)\n💧 Rainbet.com Non-KYC crypto casino @rainbetcom';
  const sanitized = sanitizeProcessedAmharic(mixedScript);
  assert.equal(
    sanitized,
    'ሳሙኤል ላክኸርስት እና ጄሰን ዊልኮክስ ከዋና አሰልጣኝ ጋር ተነጋገሩ። ፀጉሩን እንደሚላጭ ቃል ገባ።'
  );
  assert.equal(/[\u10A0-\u10FF\u0980-\u09FF\u0370-\u03FF\u0600-\u06FF\u0400-\u04FF]/.test(sanitized), false);

  const nicknameFixed = sanitizeProcessedAmharic('◍◍ ማንኩኒያኖቹ እና አብሮ-ባለቤት');
  assert.equal(nicknameFixed, '◍ ማንቹሪያኖቹ እና ተባባሪ ባለቤት');

  const item2Fixed = sanitizeProcessedAmharic(
    'ከቦርንማوث ጋር ሪሻርሊሶን፣ በኳንሳህ እና ማቴኡስ፤ የግላይዘሮች እና አይኤንኢኦኤስ በበርናቤኡ። • በመስቀል ኳሶች (4)። በውረድ ቀጠና የከፍተኛ ከ18 ዓመት በታች አላቸውን?'
  );
  assert.equal(
    item2Fixed,
    'ከቦርንማውዝ ጋር ሪቻርልሰን፣ በኮንሳ እና ማትያስ፤ የግሌዘሮች እና INEOS በበርናባው። • በክሮስ ኳሶች (4)። በወራጅ ቀጠና ከ18 ዓመት በታች አላቸው?'
  );
  assert.equal(/[\u0600-\u06FF]/.test(item2Fixed), false);

  const gujaratiFixed = sanitizeProcessedAmharic('– ስለ બાળነቱ እና ለእግር ኳስ ስለነበረው ፍቅር፦');
  assert.equal(gujaratiFixed, '– ስለ ልጅነቱ እና ለእግር ኳስ ስለነበረው ፍቅር፦');
});

test('stripUnrelatedBottomAds removes betting/casino sponsor lines and keeps real news', () => {
  const input = [
    '🚨 Breaking: Manchester United are searching for a new sporting director.',
    'Jason Wilcox left on Tuesday.',
    '💧 Rainbet.com #1 Non-KYC Crypto Casino & Sportsbook @rainbetcom',
    'Show less',
  ].join('\n');
  assert.equal(
    stripUnrelatedBottomAds(input),
    '🚨 Breaking: Manchester United are searching for a new sporting director.\nJason Wilcox left on Tuesday.'
  );

  const inlineSponsor =
    '🗣️ Toby Alderweireld: "ትክክል ብትሆንም እንኳ ዝም በል!" 💧 Rainbet.com the #1 Non-KYC Crypto Casino & Sportsbook @rainbetcom';
  assert.equal(
    stripUnrelatedBottomAds(inlineSponsor),
    '🗣️ Toby Alderweireld: "ትክክል ብትሆንም እንኳ ዝም በል!"'
  );
});

test('isPureAdOrEmptyPost rejects empty posts and pure casino/betting promos while keeping news posts', () => {
  assert.equal(isPureAdOrEmptyPost('', 0), true);
  assert.equal(isPureAdOrEmptyPost('   \n  ', 0), true);
  assert.equal(isPureAdOrEmptyPost('', 1), false);
  assert.equal(
    isPureAdOrEmptyPost('💧 Rainbet.com #1 Non-KYC Crypto Casino & Sportsbook @rainbetcom'),
    true
  );
  assert.equal(isPureAdOrEmptyPost('@pfunited\n0\n0\n0', 0), true);
  assert.equal(
    isPureAdOrEmptyPost('Fabrizio Romano: Pochettino will be involved in transfer targets.'),
    false
  );
});

test('createBoundedTranslationCache evicts oldest entry when capacity is reached', () => {
  const cache = createBoundedTranslationCache(2);
  cache.set('First post', 'የመጀመሪያ ፖስት');
  cache.set('Second post', 'ሁለተኛ ፖስት');
  assert.equal(cache.size, 2);

  // Access First post so Second post becomes oldest
  assert.equal(cache.get('First post'), 'የመጀመሪያ ፖስት');

  cache.set('Third post', 'ሶስተኛ ፖስት');
  assert.equal(cache.size, 2);
  assert.equal(cache.get('Second post'), undefined);
  assert.equal(cache.get('First post'), 'የመጀመሪያ ፖስት');
  assert.equal(cache.get('Third post'), 'ሶስተኛ ፖስት');
});

test('detectUnexpectedScriptChars allows Amharic, English acronyms, handles, URLs, and emojis while warning on foreign scripts', () => {
  const clean = detectUnexpectedScriptChars(
    'ማንቸስተር ዩናይትድ INEOS እና xT 0.69 ⚽🔥 https://example.com/news @united_editor [ Sky sport ]'
  );
  assert.equal(clean.hasWarning, false);
  assert.equal(clean.unexpectedCount, 0);
  assert.deepEqual(clean.scripts, []);

  const arabicLeak = detectUnexpectedScriptChars('ከቦርንማوث ጋር ጨዋታ');
  assert.equal(arabicLeak.hasWarning, true);
  assert.equal(arabicLeak.unexpectedCount, 2);
  assert.ok(arabicLeak.scripts.includes('Arabic'));
  assert.ok(arabicLeak.samples.includes('و'));
  assert.ok(arabicLeak.samples.includes('ث'));

  const mixedLeak = detectUnexpectedScriptChars('ዩናይትድ Привет שלום બાળ');
  assert.equal(mixedLeak.hasWarning, true);
  assert.ok(mixedLeak.scripts.includes('Cyrillic'));
  assert.ok(mixedLeak.scripts.includes('Hebrew'));
  assert.ok(mixedLeak.scripts.includes('Gujarati'));
  assert.match(mixedLeak.message, /Warning only/);
});
