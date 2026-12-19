import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiKeyPool } from './geminiKeyPool.js';
import {
  SEED_REINFORCEMENT_RULES,
  initializeReinforcementStore,
  parseTelegramReinforceUpdate,
  renderReinforcementPromptBlock,
  runReinforceAgent,
  upsertReinforcementRules,
} from './reinforcement.js';

test('initializeReinforcementStore seeds once when uninitialized and never resurrects deleted rules', () => {
  const fresh = initializeReinforcementStore({ initialized: false, rules: [] }, 1000);
  assert.equal(fresh.needsSave, true);
  assert.equal(fresh.rules.length, SEED_REINFORCEMENT_RULES.length);
  assert.ok(fresh.rules.every((r) => r.header && r.description && r.content && r.isSeed));

  // Explicit empty initialized store must stay empty (deleted seed rules stay deleted)
  const emptied = initializeReinforcementStore({ initialized: true, rules: [] }, 2000);
  assert.equal(emptied.needsSave, false);
  assert.equal(emptied.rules.length, 0);
});

test('parseTelegramReinforceUpdate extracts channel origin, replied post, and quote-and-reply highlight', () => {
  const update = {
    update_id: 99,
    message: {
      message_id: 500,
      chat: { id: -100777888, type: 'supergroup' },
      from: { id: 12345 },
      text: '/reinforce@united_bot Replace መስቀል with ክሮስ in this line',
      quote: { text: 'ሁለተኛ ደረጃ በመስቀል ኳሶች ብዛት' },
      reply_to_message: {
        message_id: 499,
        forward_from_chat: { id: -100111222, type: 'channel' },
        forward_from_message_id: 88,
        caption: 'ሙሉ ዘገባ\n• ሁለተኛ ደረጃ በመስቀል ኳሶች ብዛት\n\n@united_editor\n@united_editor',
        photo: [{ file_id: 'abc' }],
      },
    },
  };

  const parsed = parseTelegramReinforceUpdate(update);
  assert.equal(parsed.isReinforceCommand, true);
  assert.equal(parsed.feedbackText, 'Replace መስቀል with ክሮስ in this line');
  assert.equal(parsed.userId, 12345);
  assert.equal(parsed.highlightedQuote, 'ሁለተኛ ደረጃ በመስቀል ኳሶች ብዛት');
  assert.equal(parsed.targetChannelChatId, '-100111222');
  assert.equal(parsed.targetChannelMessageId, 88);
  assert.equal(parsed.hasMedia, true);
  assert.equal(parsed.isGeneralFeedback, false);

  // Standalone general feedback
  const general = parseTelegramReinforceUpdate({
    update_id: 100,
    message: {
      message_id: 501,
      chat: { id: -100777888, type: 'supergroup' },
      from: { id: 12345 },
      text: '/reinforce Never mock club setbacks with laughing emojis',
    },
  });
  assert.equal(general.isReinforceCommand, true);
  assert.equal(general.isGeneralFeedback, true);
  assert.equal(general.targetChannelMessageId, null);
  assert.equal(general.highlightedQuote, null);
});

test('upsertReinforcementRules splits/adds new rules and refines matching header without duplicating', () => {
  const init = initializeReinforcementStore({ initialized: false, rules: [] }, 1000).rules;
  const first = upsertReinforcementRules(
    init,
    [
      {
        header: 'Custom Transfer Phrasing',
        description: 'Keep transfer fee wording natural.',
        content: 'Use ሊያወጣ instead of ሊወጣ for deal cost.',
        scope: 'grammar_tense',
        stages: ['translation', 'coherence'],
        avoidPatterns: ['ሊወጣ'],
        preferPatterns: ['ሊያወጣ'],
      },
    ],
    2000
  );
  assert.equal(first.addedCount, 1);
  assert.equal(first.updatedCount, 0);

  const second = upsertReinforcementRules(
    first.rules,
    [
      {
        header: 'Custom Transfer Phrasing',
        description: 'Keep transfer cost wording natural and accurate.',
        content: 'Always use causative ሊያወጣ for transfer costs.',
        scope: 'grammar_tense',
        stages: ['translation', 'coherence', 'journalist'],
        avoidPatterns: ['ሊወጣ ይችላል'],
      },
    ],
    3000
  );
  assert.equal(second.addedCount, 0);
  assert.equal(second.updatedCount, 1);
  assert.equal(second.rules.length, first.rules.length);
  const refined = second.rules.find((r) => r.header === 'Custom Transfer Phrasing');
  assert.ok(refined);
  assert.ok(refined!.avoidPatterns?.includes('ሊወጣ'));
  assert.ok(refined!.avoidPatterns?.includes('ሊወጣ ይችላል'));
});

test('renderReinforcementPromptBlock filters by stage and renders Header/Description/Content with live rules first', () => {
  const seeded = initializeReinforcementStore({ initialized: false, rules: [] }, 1000).rules;
  const { rules } = upsertReinforcementRules(
    seeded,
    [
      {
        header: 'Live Admin Override Rule',
        description: 'Added dynamically via /reinforce.',
        content: 'Always keep headline under 12 words.',
        scope: 'formatting',
        stages: ['journalist'],
      },
    ],
    5000
  );

  const journalistBlock = renderReinforcementPromptBlock(rules, 'journalist');
  assert.ok(journalistBlock.includes('### Live Admin Override Rule'));
  assert.ok(journalistBlock.includes('- **Description:** Added dynamically via /reinforce.'));
  assert.ok(journalistBlock.includes('- **Content:** Always keep headline under 12 words.'));
  assert.ok(
    journalistBlock.indexOf('Live Admin Override Rule') <
      journalistBlock.indexOf('Modern Natural Everyday Amharic'),
    'Live /reinforce rules must render ahead of seed rules'
  );

  const greetingOnlyBlock = renderReinforcementPromptBlock(rules, 'daily_greeting');
  assert.ok(greetingOnlyBlock.includes('No Timestamps in Daily Greeting Summaries'));
  assert.ok(!greetingOnlyBlock.includes('Live Admin Override Rule'));
});

test('runReinforceAgent fails gracefully when AI pool is empty', async () => {
  const res = await runReinforceAgent({
    pool: new GeminiKeyPool([]),
    feedbackText: 'Use ክሮስ instead of መስቀል',
    repliedPostText: 'በመስቀል ኳሶች',
  });
  assert.equal(res.ok, false);
  assert.equal(res.editedPostText, null);
  assert.equal(res.rules.length, 0);
});
