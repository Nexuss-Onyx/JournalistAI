import test from 'node:test';
import assert from 'node:assert/strict';
import type { DraftPost } from '../src/types.js';
import { GeminiKeyPool } from './geminiKeyPool.js';
import type { StoryMemoryRecord } from './storyMemory.js';
import {
  DAILY_PROMO_LINKS,
  collectTodaysPublishedStories,
  ensurePromoLinksFooter,
  generateDailyGreetingPost,
  hasForbiddenTimePhrase,
  stripTimeLocationPhrases,
} from './dailyGreetingAgent.js';

function makePublishedDraft(overrides: Partial<DraftPost> = {}): DraftPost {
  return {
    id: overrides.id ?? 'd-1',
    sourceText: overrides.sourceText ?? 'Bruno Fernandes contract talks update',
    amharicText:
      overrides.amharicText ??
      'ብሩኖ ፈርናንዴዝ በአዲሱ ኮንትራት ዙሪያ ከማንቸስተር ዩናይትድ ጋር ንግግር ጀምሯል።',
    sourceName: 'Fabrizio Romano',
    sourceHandle: '@FabrizioRomano',
    mediaItems: [],
    updatedAt: overrides.updatedAt ?? Date.UTC(2026, 11, 19, 10, 0, 0),
    publishedAt: overrides.publishedAt ?? Date.UTC(2026, 11, 19, 10, 0, 0),
    timestampLabel: 'today',
    status: 'published',
    ...overrides,
  };
}

test('hasForbiddenTimePhrase and stripTimeLocationPhrases remove generic time tags while preserving links', () => {
  const dirty =
    '• በከሰአቱ ዜናችን ብሩኖ ፈርናንዴዝ በ14:30 EAT ልምምድ ሠራ።\n• ዛሬ ጠዋት ክለቡ አዲስ መግለጫ አወጣ።\n• የፎቶ ቻናላችን — https://t.me/+hktBjWsqFv5lNjU0';
  assert.equal(hasForbiddenTimePhrase(dirty), true);

  const cleaned = stripTimeLocationPhrases(dirty);
  assert.equal(hasForbiddenTimePhrase(cleaned), false);
  assert.ok(cleaned.includes('ብሩኖ ፈርናንዴዝ'), 'Must keep football story content');
  assert.ok(
    cleaned.includes('https://t.me/+hktBjWsqFv5lNjU0'),
    'Must preserve promo URLs verbatim'
  );
  assert.ok(!cleaned.includes('በከሰአቱ'));
  assert.ok(!cleaned.includes('14:30'));
});

test('ensurePromoLinksFooter guarantees all 5 exact promo links and double watermark without duplicating present ones', () => {
  const partial =
    'እንደምን አደራችሁ ቤተሰቦቻችን! መልካም ቀን ይሁንላችሁ!\n\nየቻናላችንን ሌሎች የትስስር ገጾች ተቀላቀሉ፦\n• ግሩፓችን — @Man_united_ethio_fans_group';
  const result = ensurePromoLinksFooter(partial, '@united_editor');

  for (const link of DAILY_PROMO_LINKS) {
    const occurrences = result.split(link.url).length - 1;
    assert.equal(occurrences, 1, `Expected exact single occurrence of ${link.url}`);
  }
  assert.ok(result.endsWith('@united_editor\n@united_editor'));
});

test('collectTodaysPublishedStories keeps only today EAT stories, deduplicates, and skips prior greeting posts', () => {
  const dateKey = '2026-12-19';
  const drafts: DraftPost[] = [
    makePublishedDraft({
      id: 'today-1',
      publishedAt: Date.UTC(2026, 11, 19, 8, 0, 0), // 11:00 EAT
      amharicText:
        'ብሩኖ ፈርናንዴዝ በአዲሱ ኮንትራት ዙሪያ ከማንቸስተር ዩናይትድ ጋር ንግግር ጀምሯል።',
    }),
    makePublishedDraft({
      id: 'today-dup',
      publishedAt: Date.UTC(2026, 11, 19, 9, 0, 0), // duplicate story
      amharicText:
        'ብሩኖ ፈርናንዴዝ በአዲሱ ኮንትራት ዙሪያ ከማንቸስተር ዩናይትድ ጋር ንግግር ጀምሯል።',
    }),
    makePublishedDraft({
      id: 'yesterday-1',
      publishedAt: Date.UTC(2026, 11, 18, 19, 0, 0), // 22:00 EAT previous day
      amharicText: 'የትላንት ዜና ስለ ማንቸስተር ዩናይትድ ዝውውር ነው።',
    }),
    makePublishedDraft({
      id: 'morning-greeting-today',
      publishedAt: Date.UTC(2026, 11, 19, 4, 0, 0), // 07:00 EAT
      amharicText:
        'መልካም ቀን ቤተሰብ! • ግሩፓችን — @Man_united_ethio_fans_group',
    }),
  ];

  const memories: StoryMemoryRecord[] = [
    {
      id: 'mem-today',
      createdAt: Date.UTC(2026, 11, 19, 13, 0, 0), // 16:00 EAT
      postedAtMs: Date.UTC(2026, 11, 19, 13, 0, 0),
      channelHandle: '@FabrizioRomano',
      storyKey: 'mainoo-fit',
      storyThreadId: 'mainoo-fit',
      sourceKind: 'club_news',
      summary: 'Kobbie Mainoo returned to full training at Carrington.',
      entities: ['Kobbie Mainoo'],
      claims: ['Returned to full training'],
      reportedBy: ['Fabrizio Romano'],
      confirmationCount: 1,
      confirmedSources: ['Fabrizio Romano'],
      originalText: 'Kobbie Mainoo returned to full training.',
      amharicText: 'ኮቢ ማይኖ በካሪንግተን ሙሉ ልምምድ መጀመሩ ተገልጿል።',
      publishedToChannel: true,
    },
  ];

  const stories = collectTodaysPublishedStories({
    drafts,
    storyMemories: memories,
    dateKey,
    timezone: 'Africa/Addis_Ababa',
  });

  assert.equal(stories.length, 2);
  assert.ok(stories.some((s) => s.body.includes('ብሩኖ')));
  assert.ok(stories.some((s) => s.body.includes('ኮቢ ማይኖ')));
});

test('generateDailyGreetingPost returns ok:false without hardcoded greeting when AI keys are unavailable', async () => {
  const emptyPool = new GeminiKeyPool([]);
  const res = await generateDailyGreetingPost({
    kind: 'morning',
    pool: emptyPool,
    dateKey: '2026-12-19',
    targetChannel: '@united_editor',
  });
  assert.equal(res.ok, false);
  assert.equal(res.skipped, 'ai_unavailable');
  assert.equal(res.text, '');
});
