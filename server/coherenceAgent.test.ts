import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiKeyPool } from './geminiKeyPool';
import {
  applyDeterministicCoherenceFixes,
  runCoherenceAuditAgent,
} from './coherenceAgent';

test('applyDeterministicCoherenceFixes repairs Mancunians spelling, co-owner calque, archaic connectors, stiff tactical terms, and doubled bullets', () => {
  const input = [
    '◍◍ ማንኩኒያኖቹ እና አብሮ-ባለቤት ጆኤል ግሌዘር',
    'እነሆ ማርቲኔዝ ለአጥቂው ወጥቷል፤ የተከላካዮች አራትዮሽ በክፉ ሁኔታ ይከላከላል።',
    'በቼልሲ እብድ ካምባክ ተርፈዋል።',
  ].join('\n');

  const fixed = applyDeterministicCoherenceFixes(input);
  assert.equal(fixed.includes('ማንኩኒያኖቹ'), false);
  assert.match(fixed, /ማንቹሪያኖቹ/);
  assert.equal(fixed.includes('አብሮ-ባለቤት'), false);
  assert.match(fixed, /ተባባሪ ባለቤት/);
  assert.equal(/(?<![\u1200-\u137F])እነሆ(?![\u1200-\u137F])/.test(fixed), false);
  assert.match(fixed, /ይኸው ማርቲኔዝ/);
  assert.match(fixed, /አራቱ ተከላካዮች/);
  assert.match(fixed, /በአስከፊ ሁኔታ/);
  assert.match(fixed, /አስገራሚ ካምባክ/);
  assert.equal(fixed.includes('◍◍'), false);
});

test('applyDeterministicCoherenceFixes preserves clean Telegram watermark when requested', () => {
  const formatted = applyDeterministicCoherenceFixes(
    'ማንኩኒያኖቹ አሸነፉ !!\n\n@old_channel',
    { preserveFormatting: true, watermarkHandle: '@united_editor' }
  );
  assert.match(formatted, /ማንቹሪያኖቹ አሸነፉ !!/);
  assert.equal(formatted.includes('@old_channel'), false);
  assert.match(formatted, /\n\n@united_editor\n@united_editor$/);
});

test('runCoherenceAuditAgent rejects empty drafts and applies deterministic grammar & coherence audit offline', async () => {
  const pool = new GeminiKeyPool([]);

  const emptyRes = await runCoherenceAuditAgent({
    pool,
    amharicText: '   ',
  });
  assert.equal(emptyRes.ok, false);

  const audited = await runCoherenceAuditAgent({
    pool,
    amharicText: 'እነሆ ማንኩኒያኖቹ በክፉ ሁኔታ ተጫውተዋል @other_channel',
    sourceText: 'Mancunians played badly.',
    preserveFormatting: true,
    watermarkHandle: '@united_editor',
  });
  assert.equal(audited.ok, true);
  assert.equal(audited.usedFallback, true);
  assert.match(audited.auditedAmharic, /ይኸው ማንቹሪያኖቹ በአስከፊ ሁኔታ/);
  assert.equal(audited.auditedAmharic.includes('@other_channel'), false);
  assert.match(audited.auditedAmharic, /\n\n@united_editor\n@united_editor$/);
});
