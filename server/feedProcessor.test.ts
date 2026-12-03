import test from 'node:test';
import assert from 'node:assert/strict';
import { processPulledPostsWithBudget } from './feedProcessor';
import type { PulledTelegramPost } from '../src/types';

function makePost(idNum: number, text = `Post ${idNum}`): PulledTelegramPost {
  return {
    id: `tg-durov-${idNum}`,
    messageId: idNum,
    channelId: 'ch-durov',
    channelName: 'Pavel Durov',
    channelHandle: '@durov',
    verified: true,
    text,
    mediaItems: [],
    postedAtMs: 1_760_000_000_000 + idNum * 1000,
    timestamp: 'now',
  };
}

test('processPulledPostsWithBudget NEVER emits raw posts when translation fails or returns null', async () => {
  const input = [makePost(101, 'Breaking news one'), makePost(102, 'Breaking news two')];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => {
      if (text.includes('two')) {
        throw new Error('429 rate limit');
      }
      return { amharicText: null };
    },
    { concurrency: 1, perPostTimeoutMs: 1000, batchBudgetMs: 3000 }
  );

  assert.equal(out.length, 0);
});

test('processPulledPostsWithBudget halts immediately when rate-limited or paused without touching queued posts', async () => {
  const input = [
    makePost(151, 'First rate limited post'),
    makePost(152, 'Should never run after 429'),
    makePost(153, 'Also skipped'),
  ];
  const called: string[] = [];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => {
      called.push(text);
      return { amharicText: null, paused: true, rateLimited: true, statusCode: 429 };
    },
    { concurrency: 1 }
  );

  assert.deepEqual(called, ['First rate limited post']);
  assert.equal(out.length, 0);
});

test('processPulledPostsWithBudget drops slow/timed-out/budget-exceeded posts instead of emitting raw text', async () => {
  const input = [
    makePost(201, 'Fast post'),
    makePost(202, 'Hung post'),
    makePost(203, 'Post beyond budget'),
  ];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => {
      if (text === 'Fast post') {
        return { amharicText: 'ፈጣን ዜና' };
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { amharicText: 'Should timeout' };
    },
    {
      concurrency: 1,
      perPostTimeoutMs: 250,
      batchBudgetMs: 550,
    }
  );

  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'tg-durov-201');
  assert.equal(out[0].processed, true);
  assert.equal(out[0].text, 'ፈጣን ዜና');
});

test('processPulledPostsWithBudget passes captionless media posts and omits excess posts beyond maxTranslateCount', async () => {
  const mediaOnly: PulledTelegramPost = {
    ...makePost(301, ''),
    mediaItems: [{ id: 'm1', url: '/api/telegram/avatar?url=https%3A%2F%2Ft.me%2Fimg.jpg', type: 'image' }],
  };
  const input = [mediaOnly, makePost(302, 'Translate me'), makePost(303, 'Overflow raw')];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => ({ amharicText: `AMH:${text}` }),
    { maxPosts: 5, maxTranslateCount: 1, concurrency: 2 }
  );

  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'tg-durov-301');
  assert.equal(out[0].processed, true);
  assert.equal(out[0].text, '');
  assert.equal(out[1].id, 'tg-durov-302');
  assert.equal(out[1].processed, true);
  assert.equal(out[1].text, 'AMH:Translate me');
  assert.equal(out[1].originalText, 'Translate me');
});

test('processPulledPostsWithBudget skips rejected ad posts without halting subsequent valid posts and preserves englishText', async () => {
  const input = [
    makePost(401, 'Rainbet Non-KYC Crypto Casino #1'),
    makePost(402, 'Самуэль Лакхерст: Манчестер Юнайтед ищет директора.'),
  ];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => {
      if (text.includes('Rainbet')) {
        return { amharicText: null, rejected: true, rejectReason: 'Pure ad' };
      }
      return {
        amharicText: 'ሳሙኤል ላክኸርስት፡ ማንቸስተር ዩናይትድ አዲስ ዳይሬክተር እየፈለገ ነው።',
        englishText: 'Samuel Luckhurst: Manchester United are searching for a director.',
        isEnglishSource: false,
      };
    },
    { maxPosts: 5, maxTranslateCount: 5, concurrency: 1 }
  );

  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'tg-durov-402');
  assert.equal(out[0].originalText, 'Самуэль Лакхерст: Манчестер Юнайтед ищет директора.');
  assert.equal(
    out[0].englishText,
    'Samuel Luckhurst: Manchester United are searching for a director.'
  );
  assert.equal(out[0].isEnglishSource, false);
});

