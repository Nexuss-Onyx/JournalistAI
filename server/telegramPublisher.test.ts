import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeDataUrlMedia,
  publishToTelegramChannel,
  resolveMediaItemForUpload,
  splitCaptionForTelegram,
} from './telegramPublisher';

test('decodeDataUrlMedia extracts binary buffer and filename from base64 data URLs', () => {
  const sample = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const decoded = decodeDataUrlMedia(sample, 2);
  assert.ok(decoded);
  assert.equal(decoded.contentType, 'image/png');
  assert.equal(decoded.filename, 'media_2.png');
  assert.ok(decoded.buffer.length > 0);
});

test('splitCaptionForTelegram keeps short captions inline and moves >1024 char bodies to follow-up text', () => {
  const shortRes = splitCaptionForTelegram('Breaking Amharic sports headline');
  assert.equal(shortRes.caption, 'Breaking Amharic sports headline');
  assert.equal(shortRes.overflowText, null);

  const longText = 'ሀ'.repeat(1200);
  const longRes = splitCaptionForTelegram(longText);
  assert.equal(longRes.caption, '');
  assert.equal(longRes.overflowText, longText);
});

test('resolveMediaItemForUpload handles MTProto proxy paths (including thumb=1) and external https URLs', async () => {
  const external = await resolveMediaItemForUpload(
    { id: 'm1', type: 'image', url: 'https://cdn.example.com/photo.jpg' },
    0
  );
  assert.equal(external.externalUrl, 'https://cdn.example.com/photo.jpg');

  let seenThumbOption: boolean | undefined;
  const mtprotoThumb = await resolveMediaItemForUpload(
    { id: 'm2', type: 'image', url: '/api/telegram/mtproto-media?channel=trustedpay1&msgId=55&thumb=1' },
    0,
    async (channel, msgId, options) => {
      seenThumbOption = options?.thumbOnly;
      return {
        buffer: Buffer.from(`${channel}:${msgId}`),
        contentType: 'image/jpeg',
      };
    }
  );
  assert.equal(seenThumbOption, true);
  assert.ok(mtprotoThumb.binary);
  assert.equal(mtprotoThumb.binary.filename, 'tg_55_0.jpg');

  const avatarProxy = await resolveMediaItemForUpload(
    {
      id: 'm3',
      type: 'image',
      url: '/api/telegram/avatar-proxy?url=https%3A%2F%2Fcdn4.telesco.pe%2Ffile%2Fphoto.jpg',
    },
    1
  );
  assert.equal(avatarProxy.externalUrl, 'https://cdn4.telesco.pe/file/photo.jpg');

  const avatarDirect = await resolveMediaItemForUpload(
    {
      id: 'm4',
      type: 'video',
      url: '/api/telegram/avatar?url=https%3A%2F%2Fcdn4.telesco.pe%2Ffile%2Fclip.mp4',
    },
    2
  );
  assert.equal(avatarDirect.externalUrl, 'https://cdn4.telesco.pe/file/clip.mp4');
});

test('publishToTelegramChannel sends multi-item albums strictly via sendMediaGroup without downgrading', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; mediaJson?: Array<{ type: string; media: string; caption?: string }>; textBody?: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/sendMediaGroup')) {
      const form = init?.body as FormData;
      const mediaJson = JSON.parse(String(form.get('media') || '[]')) as Array<{
        type: string;
        media: string;
        caption?: string;
      }>;
      calls.push({ url, mediaJson });
      return new Response(
        JSON.stringify({
          ok: true,
          result: mediaJson.map((_, idx) => ({ message_id: 900 + idx })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    const res = await publishToTelegramChannel({
      botToken: '123:test-token',
      targetChannel: '@united_editor',
      text: 'ማንቹሪያኖቹ የዛሬውን ልምምድ ጨርሰዋል !!',
      mediaItems: [
        { id: 'a1', type: 'image', url: '/api/telegram/mtproto-media?channel=src1&msgId=101' },
        { id: 'a2', type: 'image', url: '/api/telegram/mtproto-media?channel=src1&msgId=102&thumb=1' },
        { id: 'a3', type: 'video', url: '/api/telegram/mtproto-media?channel=src1&msgId=103' },
      ],
      downloadMtprotoMediaFn: async (_ch, msgId, options) => ({
        buffer: Buffer.from(`bytes-${msgId}`),
        contentType: msgId === 103 && !options?.thumbOnly ? 'video/mp4' : 'image/jpeg',
      }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.messageId, 900);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].mediaJson?.length, 3);
    assert.deepEqual(
      calls[0].mediaJson?.map((m) => ({ type: m.type, media: m.media })),
      [
        { type: 'photo', media: 'attach://file_0' },
        { type: 'photo', media: 'attach://file_1' },
        { type: 'video', media: 'attach://file_2' },
      ]
    );
    assert.equal(calls[0].mediaJson?.[0]?.caption, 'ማንቹሪያኖቹ የዛሬውን ልምምድ ጨርሰዋል !!');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publishToTelegramChannel hydrates external album URLs when Bot API CDN fetch fails and refuses partial album downgrades', async () => {
  const originalFetch = globalThis.fetch;
  let mediaGroupAttempts = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/sendMediaGroup')) {
      mediaGroupAttempts += 1;
      const form = init?.body as FormData;
      const mediaJson = JSON.parse(String(form.get('media') || '[]')) as Array<{ media: string }>;
      // First attempt fails if any external URL is un-hydrated; second attempt succeeds with attach://
      if (mediaGroupAttempts === 1 && mediaJson.some((m) => m.media.startsWith('https://'))) {
        return new Response(
          JSON.stringify({ ok: false, description: 'Bad Request: failed to get HTTP URL content' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: [{ message_id: 501 }, { message_id: 502 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://cdn.example.com/')) {
      return new Response(Uint8Array.from([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  try {
    const okAlbum = await publishToTelegramChannel({
      botToken: '123:test-token',
      targetChannel: '@united_editor',
      text: 'Album caption',
      mediaItems: [
        { id: 'e1', type: 'image', url: 'https://cdn.example.com/1.jpg' },
        { id: 'e2', type: 'image', url: 'https://cdn.example.com/2.jpg' },
      ],
    });
    assert.equal(okAlbum.ok, true);
    assert.equal(mediaGroupAttempts, 2);

    // Partial failure (only 1 of 2 album items resolvable) must fail explicitly rather than downgrading album
    const brokenAlbum = await publishToTelegramChannel({
      botToken: '123:test-token',
      targetChannel: '@united_editor',
      text: 'Partial album',
      mediaItems: [
        { id: 'b1', type: 'image', url: '/api/telegram/mtproto-media?channel=c1&msgId=1' },
        { id: 'b2', type: 'image', url: '/api/telegram/mtproto-media?channel=c1&msgId=2' },
      ],
      downloadMtprotoMediaFn: async (_ch, msgId) =>
        msgId === 1 ? { buffer: Buffer.from('ok'), contentType: 'image/jpeg' } : null,
    });
    assert.equal(brokenAlbum.ok, false);
    assert.match(brokenAlbum.error || '', /1 of 2 album media items/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publishToTelegramChannel normalizes Telegram custom emoji tags and removes unmappable glyphs before posting', async () => {
  const originalFetch = globalThis.fetch;
  let postedText = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/sendMessage')) {
      const body = JSON.parse(String(init?.body || '{}')) as { text?: string };
      postedText = body.text || '';
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 909, chat: { id: 1 } } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected Bot API call: ${url}`);
  }) as typeof fetch;

  try {
    const res = await publishToTelegramChannel({
      botToken: '123:test-token',
      targetChannel: '@united_editor',
      text: '<tg-emoji emoji-id="99"><img alt="🚨"></tg-emoji> \uFFFC\uE005 ማንቸስተር ዩናይትድ አሸነፈ 🔥\uFE0E\n\n@united_editor\n@united_editor',
    });
    assert.equal(res.ok, true);
    assert.equal(res.messageId, 909);
    assert.equal(postedText, '🚨 ማንቸስተር ዩናይትድ አሸነፈ 🔥\n\n@united_editor\n@united_editor');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

