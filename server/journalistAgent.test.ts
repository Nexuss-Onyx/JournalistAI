import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiKeyPool } from './geminiKeyPool';
import {
  formatDeterministicHumanPost,
  runFinalJournalistAgent,
} from './journalistAgent';

test('formatDeterministicHumanPost breaks dense AI walls into 1-2 sentence spaced beats with @united_editor watermark', () => {
  const denseAiPost =
    'ማንቸስተር ዩናይትድ ከጥር በፊት አዲስ የስፖርት ዳይሬክተር የመሾም ዕድሉ ጠባብ ነው። ክለቡ ጥልቅ የምልመላ ሂደት ማካሄድ ይፈልጋል። ሂደቱ እስካሁን በይፋ አልተጀመረም። ፖቼቲኖ በጥር ዝውውር ላይ ሚና ይኖረዋል።\n@tg_mufc';

  const formatted = formatDeterministicHumanPost(denseAiPost, '@united_editor');
  assert.equal(formatted.includes('@tg_mufc'), false);
  assert.match(formatted, /\n\n@united_editor\n@united_editor$/);
  // Broken into multiple readable spaced blocks
  const blocks = formatted.split('\n\n');
  assert.equal(blocks.length, 3);
});

test('runFinalJournalistAgent rejects empty posts and safely formats with double watermark when no AI key is configured', async () => {
  const pool = new GeminiKeyPool([]);
  const emptyRes = await runFinalJournalistAgent({
    pool,
    amharicText: '   ',
    sourceText: '',
  });
  assert.equal(emptyRes.ok, false);

  const validRes = await runFinalJournalistAgent({
    pool,
    amharicText: 'አንድሬ ኦናና በዚህ ክረምት በውሰት ማንቸስተር ዩናይትድን ይለቃል ተብሎ ይጠበቃል። @redbandsite',
    sourceText: 'Andre Onana is expected to leave Man United on loan this summer.',
    watermarkHandle: '@united_editor',
  });
  assert.equal(validRes.ok, true);
  assert.equal(validRes.usedFallback, true);
  assert.match(validRes.polishedText, /አንድሬ ኦናና/);
  assert.equal(validRes.polishedText.includes('@redbandsite'), false);
  assert.match(validRes.polishedText, /\n\n@united_editor\n@united_editor$/);
  assert.equal(validRes.scriptWarning, undefined);
});

test('runFinalJournalistAgent attaches non-blocking scriptWarning when unexpected non-EN/AM letters remain', async () => {
  const pool = new GeminiKeyPool([]);
  const warnedRes = await runFinalJournalistAgent({
    pool,
    amharicText: 'ማንቸስተር ዩናይትድ INEOS שלום ዜና።',
    sourceText: 'Manchester United INEOS news.',
    watermarkHandle: '@united_editor',
  });
  assert.equal(warnedRes.ok, true);
  assert.equal(warnedRes.scriptWarning?.hasWarning, true);
  assert.ok(warnedRes.scriptWarning?.scripts.includes('Hebrew'));
});
