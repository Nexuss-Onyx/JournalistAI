import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeDataUrlMedia,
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

test('resolveMediaItemForUpload handles MTProto proxy paths and external https URLs', async () => {
  const external = await resolveMediaItemForUpload(
    { id: 'm1', type: 'image', url: 'https://cdn.example.com/photo.jpg' },
    0
  );
  assert.equal(external.externalUrl, 'https://cdn.example.com/photo.jpg');

  const mtproto = await resolveMediaItemForUpload(
    { id: 'm2', type: 'image', url: '/api/telegram/mtproto-media?channel=trustedpay1&msgId=55' },
    0,
    async (channel, msgId) => ({
      buffer: Buffer.from(`${channel}:${msgId}`),
      contentType: 'image/jpeg',
    })
  );
  assert.ok(mtproto.binary);
  assert.equal(mtproto.binary.filename, 'tg_55_0.jpg');
});
