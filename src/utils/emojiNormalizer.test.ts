import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractStandardEmojiFromText,
  isValidStandardEmoji,
  normalizeCustomEmojiText,
  normalizeTelegramHtmlCustomEmojis,
  replaceMtprotoCustomEmojiEntities,
  stripLoneSurrogates,
} from './emojiNormalizer.js';

test('isValidStandardEmoji accepts standard emojis/flags/keycaps and rejects placeholders/PUA/text', () => {
  assert.equal(isValidStandardEmoji('🔥'), true);
  assert.equal(isValidStandardEmoji('❤️‍🔥'), true);
  assert.equal(isValidStandardEmoji('🇬🇧'), true);
  assert.equal(isValidStandardEmoji('1️⃣'), true);
  assert.equal(isValidStandardEmoji('🏴󠁧󠁢󠁥󠁮󠁧󠁿'), true);

  assert.equal(isValidStandardEmoji('\uFFFC'), false);
  assert.equal(isValidStandardEmoji('□'), false);
  assert.equal(isValidStandardEmoji('\uE001'), false);
  assert.equal(isValidStandardEmoji('M'), false);
  assert.equal(isValidStandardEmoji('?'), false);
  assert.equal(isValidStandardEmoji(''), false);
});

test('normalizeTelegramHtmlCustomEmojis preserves img alt / inner standard emojis and drops unmappable custom tags', () => {
  const html = [
    '<tg-emoji emoji-id="5368324170671202286"><picture><img src="x.webp" alt="🚨"></picture></tg-emoji> Breaking news',
    '<tg-emoji emoji-id="111"><span>□</span></tg-emoji> Man<tg-emoji emoji-id="222"><b>U</b></tg-emoji>Utd won',
    '<i class="emoji" style="background-image:url(x)" data-emoji="⚽"></i> Goal!',
  ].join('\n');

  const normalized = normalizeCustomEmojiText(normalizeTelegramHtmlCustomEmojis(html));
  assert.equal(normalized, '🚨 Breaking news\nMan Utd won\n⚽ Goal!');
});

test('replaceMtprotoCustomEmojiEntities maps valid alts from message slice or GetCustomEmojiDocuments and removes unmappable custom logos cleanly', () => {
  // Leading spaces intentionally shift offsets in rawMessage vs trimmed text
  const rawMessage = '  \uFFFC Breaking: United\uFFFCsign Mbeumo! 🔥\uFE0E M\uFFFC';
  const docMap = new Map<string, string>([
    ['doc-fire', '🔥'],
    ['doc-crest', ''],
  ]);

  // Offsets on rawMessage:
  // 2..3: \uFFFC -> resolves via doc-fire to 🔥
  // 20..21: \uFFFC between United and sign -> unmappable doc-crest -> inserts space
  // 34..36: 🔥\uFE0E -> normalized standard emoji 🔥
  // 37..38: 'M' (non-emoji custom letter) -> unmappable -> removed
  // 38..39: \uFFFC -> unmappable -> removed
  const result = replaceMtprotoCustomEmojiEntities(
    rawMessage,
    [
      { offset: 2, length: 1, documentId: 'doc-fire' },
      { offset: 20, length: 1, documentId: 'doc-crest' },
      { offset: 34, length: 3, documentId: 'doc-inline' },
      { offset: 37, length: 1, documentId: 'doc-letter' },
      { offset: 38, length: 1, documentId: 'doc-crest' },
    ],
    docMap
  );

  assert.equal(result, '🔥 Breaking: United sign Mbeumo! 🔥');
});

test('normalizeCustomEmojiText repairs lone surrogates and PUA glyphs while preserving Amharic and normal emojis', () => {
  const broken = 'ብርያን \uD83D ኤምቤሞ \uE010\u{F0123} \uFFFC ወደ ማንቸስተር ተዛወረ 🔥 ⚽ ◍ ነጥብ';
  const cleaned = normalizeCustomEmojiText(stripLoneSurrogates(broken));
  assert.equal(cleaned, 'ብርያን ኤምቤሞ ወደ ማንቸስተር ተዛወረ 🔥 ⚽ ◍ ነጥብ');
  assert.equal(extractStandardEmojiFromText('\uFFFC🚨'), '🚨');
});
