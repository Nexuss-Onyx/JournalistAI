import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePublishFingerprint,
  isAmbiguousTelegramFailure,
  normalizeClaimId,
  PublishGuard,
} from './publishGuard';

test('normalizeClaimId maps post:, draft:, and draft-agi- wrappers to one canonical ID', () => {
  assert.equal(normalizeClaimId('post:12345'), '12345');
  assert.equal(normalizeClaimId('draft:12345'), '12345');
  assert.equal(normalizeClaimId('draft-agi-12345'), '12345');
  assert.equal(normalizeClaimId('  MSG_987  '), 'msg_987');
});

test('computePublishFingerprint catches identical reposts regardless of whitespace/watermark/emoji while distinguishing different stats', () => {
  const simakanA = `
#NEW
ሰበር — ፋብሪዝዮ ሮማኖ፦
ሙሐመድ ሲማካን ወደ አውሮፓ መመለስ እንደሚፈልግ እና ማንቸስተር ዩናይትድ ለእሱ ማራኪ አማራጭ እንደሆነ ተገልጿል።
@united_editor
@united_editor
`;
  const simakanB = `#NEW ሰበር — ፋብሪዝዮ ሮማኖ፦ ሙሐመድ ሲማካን ወደ አውሮፓ መመለስ እንደሚፈልግ እና ማንቸስተር ዩናይትድ ለእሱ ማራኪ አማራጭ እንደሆነ ተገልጿል።\n@other_channel\n@other_channel`;
  assert.equal(computePublishFingerprint(simakanA), computePublishFingerprint(simakanB));

  const lammensA = 'ከማንቸስተር ዩናይትድ ጋር ከነበራቸው 54 ጨዋታዎች በኋላ፦ • ላሚንስ 84 ጎሎችን አስተናግዷል • ኦናና 86 ጎሎችን አስተናግዷል';
  const lammensB = 'ከማንቸስተር ዩናይትድ ጋር ከነበራቸው 54 ጨዋታዎች በኋላ፦ • ላሚንስ 85 ጎሎችን አስተናግዷል • ኦናና 86 ጎሎችን አስተናግዷል';
  assert.notEqual(computePublishFingerprint(lammensA), computePublishFingerprint(lammensB));
});

test('PublishGuard blocks duplicate IDs, duplicate content fingerprints, and concurrent in-flight races', () => {
  let savedSnapshot: Record<string, { state: string; claimed_at: number; message_id?: number | null }> = {};
  const guard = new PublishGuard({
    onPersist: (claims) => {
      savedSnapshot = claims;
    },
  });

  const now = 1_700_000_000_000;
  const text = 'የቀጣዩ የውድድር ዘመን የሜዳ ላይ ማሊያ። የማንቸስተር ዩናይትድ አዲስ ዲዛይን።\n\n@united_editor\n@united_editor';

  // First caller acquires lock
  const first = guard.acquire(
    { targetChannel: '@united_editor', postIds: ['post-kit-1'], text },
    now
  );
  assert.equal(first.allowed, true);

  // Concurrent second caller 1 second later is blocked as in_flight
  const concurrent = guard.acquire(
    { targetChannel: '@united_editor', postIds: ['draft-agi-post-kit-1'], text },
    now + 1_000
  );
  assert.equal(concurrent.allowed, false);
  assert.equal(concurrent.reason, 'in_flight');

  // First caller succeeds
  guard.markSent(first.keys, 555, now + 2_000);

  // Later attempt with same canonical ID (different text) is hard-rejected
  const sameIdLater = guard.acquire(
    {
      targetChannel: '@united_editor',
      postIds: ['draft:draft-agi-post-kit-1'],
      text: 'ሙሉ በሙሉ የተለየ ጽሑፍ ቢሆንም ተመሳሳይ መለያ ነው።',
    },
    now + 60 * 60_000
  );
  assert.equal(sameIdLater.allowed, false);
  assert.equal(sameIdLater.reason, 'already_published');
  assert.equal(sameIdLater.messageId, 555);

  // Later attempt with brand-new ID but identical text (Antony 4x / Fernandez 2x pattern) is hard-rejected
  const sameTextNewId = guard.acquire(
    {
      targetChannel: '@united_editor',
      postIds: ['brand-new-id-999'],
      text,
    },
    now + 6 * 60_000
  );
  assert.equal(sameTextNewId.allowed, false);
  assert.equal(sameTextNewId.reason, 'already_published');

  // Restart simulation: new PublishGuard hydrated from persisted snapshot still blocks!
  const restarted = new PublishGuard();
  restarted.hydrateFromClaims(savedSnapshot);
  assert.equal(
    restarted.isAlreadyPublished(
      { targetChannel: '@united_editor', postIds: ['post-kit-1'] },
      now + 120 * 60_000
    ).blocked,
    true
  );
  assert.equal(
    restarted.isAlreadyPublished(
      { targetChannel: '@united_editor', text },
      now + 120 * 60_000
    ).blocked,
    true
  );
});

test('PublishGuard applies uncertain timeout cooldown so transient network errors do not double-post', () => {
  const guard = new PublishGuard({
    uncertainCooldownMs: 20 * 60_000,
    failedCooldownMs: 5 * 60_000,
  });
  const now = 1_700_000_000_000;
  const text = 'ቤንጃሚን ሼስኮ በጥር ወር ሊመለስ እንደሚችል መጠበቅ ይቻላል ሲል ክሪስ ዊለር ገልጿል።';

  const first = guard.acquire({ targetChannel: '@united_editor', postIds: ['p-1'], text }, now);
  assert.equal(first.allowed, true);
  assert.equal(isAmbiguousTelegramFailure('The operation timed out'), true);
  assert.equal(isAmbiguousTelegramFailure('Bad Request: chat not found'), false);

  guard.markFailed(first.keys, { uncertain: true }, now + 15_000);

  // Blocked during 20m uncertain cooldown
  const earlyRetry = guard.acquire(
    { targetChannel: '@united_editor', postIds: ['p-1'], text },
    now + 3 * 60_000
  );
  assert.equal(earlyRetry.allowed, false);
  assert.equal(earlyRetry.reason, 'cooldown');

  // Allowed after cooldown expires
  const lateRetry = guard.acquire(
    { targetChannel: '@united_editor', postIds: ['p-1'], text },
    now + 25 * 60_000
  );
  assert.equal(lateRetry.allowed, true);
});
