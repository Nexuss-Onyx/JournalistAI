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

test('processPulledPostsWithBudget preserves all fetched posts as raw fallback when translation fails or returns null', async () => {
  const input = [makePost(101, 'Breaking news one'), makePost(102, 'Breaking news two')];

  const out = await processPulledPostsWithBudget(
    input,
    async (text) => {
      if (text.includes('two')) {
        throw new Error('429 rate limit');
      }
      return { amharicText: null };
    },
    { concurrency: 2, perPostTimeoutMs: 1000, batchBudgetMs: 3000 }
  );

  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'tg-durov-101');
  assert.equal(out[0].processed, false);
  assert.equal(out[0].text, 'Breaking news one');
  assert.equal(out[1].id, 'tg-durov-102');
  assert.equal(out[1].processed, false);
  assert.equal(out[1].text, 'Breaking news two');
});

test('processPulledPostsWithBudget enforces per-post and batch deadlines without dropping slow posts', async () => {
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
      // Simulate slow/stalled Gemini request
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { amharicText: 'Should timeout' };
    },
    {
      concurrency: 1,
      perPostTimeoutMs: 250,
      batchBudgetMs: 550,
    }
  );

  assert.equal(out.length, 3);
  assert.equal(out[0].processed, true);
  assert.equal(out[0].text, 'ፈጣን ዜና');
  assert.equal(out[1].processed, false);
  assert.equal(out[1].text, 'Hung post');
  assert.equal(out[2].processed, false);
  assert.equal(out[2].text, 'Post beyond budget');
});

test('processPulledPostsWithBudget passes through captionless media posts and excess posts beyond maxTranslateCount', async () => {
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

  assert.equal(out.length, 3);
  assert.equal(out[0].processed, true);
  assert.equal(out[0].text, '');
  assert.equal(out[1].processed, true);
  assert.equal(out[1].text, 'AMH:Translate me');
  assert.equal(out[2].processed, false);
  assert.equal(out[2].text, 'Overflow raw');
});
