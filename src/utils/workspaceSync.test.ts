import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyWorkspaceState,
  isPermanentTelegramAuthError,
  mergeWorkspaceStates,
  resolveEffectiveTelegramSession,
  sanitizeAdminsForRole,
  sanitizeDraftQueue,
  shouldShowTelegramSessionNotice,
} from './workspaceSync';
import type { DraftPost, TelegramUserProfile } from '../types';

test('sanitizeAdminsForRole exposes invitationCode only to owner', () => {
  const admins: TelegramUserProfile[] = [
    {
      id: 'admin-one',
      name: 'Abebe',
      username: '@abebe_news',
      bio: '',
      lastSeen: 'online',
      verified: true,
      role: 'admin',
      invitationCode: 'ABCD2345',
      addedAt: 1000,
    },
  ];

  const ownerView = sanitizeAdminsForRole(admins, 'owner');
  assert.equal(ownerView[0].invitationCode, 'ABCD2345');

  const adminView = sanitizeAdminsForRole(admins, 'admin');
  assert.equal('invitationCode' in adminView[0], false);
  assert.equal(adminView[0].username, '@abebe_news');
});

test('resolveEffectiveTelegramSession suppresses wiped or duplicated env sessions until re-authenticated', () => {
  // Active env session works normally
  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: null,
      envSessionString: 'env-session-1',
      invalidatedEnvSession: null,
      sessionWiped: false,
      loggedOutManually: false,
    }),
    'env-session-1'
  );

  // Wiped session blocks both runtime and env session
  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: 'runtime-1',
      envSessionString: 'env-session-1',
      invalidatedEnvSession: null,
      sessionWiped: true,
      loggedOutManually: true,
    }),
    ''
  );

  // Duplicated env session is suppressed even before manual wipe
  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: null,
      envSessionString: 'env-session-1',
      invalidatedEnvSession: 'env-session-1',
      sessionWiped: false,
      loggedOutManually: false,
    }),
    ''
  );

  // Re-authenticating with a fresh runtime session restores connectivity immediately
  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: 'fresh-runtime-session',
      envSessionString: 'env-session-1',
      invalidatedEnvSession: 'env-session-1',
      sessionWiped: false,
      loggedOutManually: false,
    }),
    'fresh-runtime-session'
  );
});

test('mergeWorkspaceStates shares channels and posts across devices while guarding admins replacement', () => {
  const initial = createEmptyWorkspaceState();
  const afterOwnerUpdate = mergeWorkspaceStates(
    initial,
    {
      admins: [
        {
          id: 'admin-dawit',
          name: 'Dawit',
          username: '@dawit',
          bio: '',
          lastSeen: 'online',
          verified: false,
          role: 'admin',
          invitationCode: 'WXYZ6789',
          addedAt: 1000,
        },
      ],
      channels: [
        {
          id: 'ch-trustedpay1',
          name: 'TrustedPay',
          handle: '@trustedpay1',
          verified: true,
          active: true,
          postCount: 2,
        },
      ],
    },
    { allowAdminsReplace: true }
  );

  assert.equal(afterOwnerUpdate.admins.length, 1);
  assert.equal(afterOwnerUpdate.channels.length, 1);

  // Non-owner device cannot overwrite admins even if payload tries
  const afterAdminSync = mergeWorkspaceStates(
    afterOwnerUpdate,
    {
      admins: [],
      groupMessages: [
        {
          id: 'gm-1',
          senderId: 'admin-dawit',
          senderName: 'Dawit',
          senderRole: 'admin',
          text: 'Ready to translate',
          timestamp: '10:00 AM',
          dateLabel: 'Today',
          createdAt: 2000,
        },
      ],
    },
    { allowAdminsReplace: false }
  );

  assert.equal(afterAdminSync.admins.length, 1);
  assert.equal(afterAdminSync.groupMessages.length, 1);
});

test('resolveEffectiveTelegramSession suppresses hashed invalidated sessions across restarts and allows new sessions', () => {
  const fakeHash = (s: string) => `hash:${s}`;

  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: null,
      envSessionString: 'dead-env-session',
      invalidatedEnvSession: null,
      invalidatedSessionHashes: ['hash:dead-env-session'],
      hashFn: fakeHash,
      sessionWiped: false,
      loggedOutManually: false,
    }),
    ''
  );

  // If the owner rotates SESSION_STRING in Secrets to a new string, it activates cleanly
  assert.equal(
    resolveEffectiveTelegramSession({
      runtimeSessionString: null,
      envSessionString: 'fresh-env-session',
      invalidatedEnvSession: null,
      invalidatedSessionHashes: ['hash:dead-env-session'],
      hashFn: fakeHash,
      sessionWiped: false,
      loggedOutManually: false,
    }),
    'fresh-env-session'
  );
});

test('shouldShowTelegramSessionNotice hides MTProto session controls from admins completely', () => {
  assert.equal(
    shouldShowTelegramSessionNotice({ role: 'admin', telegramConnected: false }),
    false
  );
  assert.equal(
    shouldShowTelegramSessionNotice({ role: 'admin', telegramConnected: true }),
    false
  );
  assert.equal(
    shouldShowTelegramSessionNotice({ role: 'owner', telegramConnected: false }),
    true
  );
  assert.equal(
    shouldShowTelegramSessionNotice({ role: 'owner', telegramConnected: true }),
    false
  );
});

test('mergeWorkspaceStates honors deletedPostIds tombstones so deleted posts do not resurrect', () => {
  const initial = mergeWorkspaceStates(
    createEmptyWorkspaceState(),
    {
      posts: [
        {
          id: 'p1',
          channelId: 'ch-1',
          sourceName: 'Source',
          sourceHandle: '@src',
          verified: false,
          timestamp: 'now',
          amharicText: 'Post 1',
          originalText: 'Post 1',
          upCount: 0,
          downCount: 0,
          vote: null,
          bookmarked: false,
          viewsCount: 0,
          viewed: false,
          comments: [],
          adjusted: false,
        },
        {
          id: 'p2',
          channelId: 'ch-1',
          sourceName: 'Source',
          sourceHandle: '@src',
          verified: false,
          timestamp: 'now',
          amharicText: 'Post 2',
          originalText: 'Post 2',
          upCount: 0,
          downCount: 0,
          vote: null,
          bookmarked: false,
          viewsCount: 0,
          viewed: false,
          comments: [],
          adjusted: false,
        },
      ],
    },
    { preferIncomingCollections: true }
  );

  const afterDelete = mergeWorkspaceStates(
    initial,
    {
      posts: [initial.posts[1]],
      deletedPostIds: ['p1'],
    },
    { preferIncomingCollections: true }
  );

  assert.deepEqual(afterDelete.posts.map((p) => p.id), ['p2']);
  assert.deepEqual(afterDelete.deletedPostIds, ['p1']);

  // Stale peer pushing p1 again cannot resurrect it
  const afterStalePeer = mergeWorkspaceStates(
    afterDelete,
    {
      posts: initial.posts,
    },
    { preferIncomingCollections: true }
  );
  assert.deepEqual(afterStalePeer.posts.map((p) => p.id), ['p2']);
});

test('isPermanentTelegramAuthError strictly distinguishes permanent revocation from transient timeouts', () => {
  assert.equal(isPermanentTelegramAuthError('AUTH_KEY_DUPLICATED'), true);
  assert.equal(isPermanentTelegramAuthError('AUTH_KEY_UNREGISTERED'), true);
  assert.equal(isPermanentTelegramAuthError('SESSION_REVOKED'), true);
  assert.equal(isPermanentTelegramAuthError('USER_DEACTIVATED_BAN'), true);

  assert.equal(isPermanentTelegramAuthError('authCheck timed out'), false);
  assert.equal(isPermanentTelegramAuthError('ECONNRESET'), false);
  assert.equal(isPermanentTelegramAuthError('FLOOD_WAIT_30'), false);
  assert.equal(isPermanentTelegramAuthError('Not connected'), false);
  assert.equal(isPermanentTelegramAuthError(''), false);
});

test('mergeWorkspaceStates never rolls channel baselineMessageId backwards or downgrades translated posts to rawPulled', () => {
  const base = mergeWorkspaceStates(
    createEmptyWorkspaceState(),
    {
      channels: [
        {
          id: 'ch-redsmu',
          name: 'RedsMU',
          handle: '@redsmu',
          verified: true,
          active: true,
          postCount: 1,
          baselineMessageId: 500,
        },
      ],
      posts: [
        {
          id: 'tg-redsmu-500',
          channelId: 'ch-redsmu',
          sourceName: 'RedsMU',
          sourceHandle: '@redsmu',
          verified: true,
          timestamp: '2m',
          amharicText: 'የተተረጎመ ፖስት።',
          originalText: '',
          upCount: 0,
          downCount: 0,
          vote: null,
          bookmarked: false,
          viewsCount: 0,
          viewed: false,
          comments: [],
          adjusted: false,
          telegramMessageId: 500,
          rawPulled: false,
        },
      ],
    },
    { preferIncomingCollections: true }
  );

  // Older/stale incoming state attempts to roll baseline back to 490 and push a rawPulled copy of 500
  const merged = mergeWorkspaceStates(
    base,
    {
      channels: [
        {
          id: 'ch-redsmu',
          name: 'RedsMU',
          handle: '@redsmu',
          verified: true,
          active: true,
          postCount: 1,
          baselineMessageId: 490,
        },
      ],
      posts: [
        {
          ...base.posts[0],
          amharicText: '',
          originalText: 'Untranslated raw copy',
          rawPulled: true,
        },
      ],
    },
    { preferIncomingCollections: true }
  );

  assert.equal(merged.channels[0].baselineMessageId, 500);
  assert.equal(merged.posts[0].rawPulled, false);
  assert.equal(merged.posts[0].amharicText, 'የተተረጎመ ፖስት።');
});

test('mergeWorkspaceStates removes posts published to Telegram channel and strips processed/deleted items from rawQueue', () => {
  const base = mergeWorkspaceStates(
    createEmptyWorkspaceState(),
    {
      posts: [
        {
          id: 'p-live',
          channelId: 'ch-1',
          sourceName: 'Source',
          sourceHandle: '@src',
          verified: true,
          timestamp: '1m',
          amharicText: 'ዜና።',
          originalText: 'News.',
          upCount: 0,
          downCount: 0,
          vote: null,
          bookmarked: false,
          viewsCount: 10,
          viewed: true,
          comments: [],
          adjusted: false,
        },
        {
          id: 'p-sent',
          channelId: 'ch-1',
          sourceName: 'Source',
          sourceHandle: '@src',
          verified: true,
          timestamp: '1m',
          amharicText: 'የወጣ ዜና።',
          originalText: 'Sent News.',
          upCount: 0,
          downCount: 0,
          vote: null,
          bookmarked: false,
          viewsCount: 10,
          viewed: true,
          comments: [],
          adjusted: false,
          publishedToChannelAt: 1_700_000_500_000,
          publishedChannelHandle: '@united_editor',
          publishedTelegramMessageId: 42,
        },
      ],
      rawQueue: [
        {
          id: 'p-live',
          messageId: 10,
          channelId: 'ch-1',
          channelName: 'Source',
          channelHandle: '@src',
          verified: true,
          originalText: 'News.',
          mediaItems: [],
          postedAtMs: 1000,
          timestamp: '1m',
          queuedAt: 1000,
          status: 'queued',
        },
        {
          id: 'p-waiting',
          messageId: 11,
          channelId: 'ch-1',
          channelName: 'Source',
          channelHandle: '@src',
          verified: true,
          originalText: 'Still raw in queue',
          mediaItems: [],
          postedAtMs: 2000,
          timestamp: 'now',
          queuedAt: 2000,
          status: 'queued',
        },
      ],
    },
    { preferIncomingCollections: true }
  );

  assert.deepEqual(base.posts.map((p) => p.id), ['p-live']);
  assert.deepEqual((base.rawQueue ?? []).map((q) => q.id), ['p-waiting']);
});

test('sanitizeDraftQueue drops duplicate-rejection cards and deduplicates pending drafts while keeping distinct/published ones', () => {
  const baseDraft = (overrides: Partial<DraftPost>): DraftPost => ({
    id: 'draft-1',
    sourceText: 'Joel Glazer bought a property in Palm Beach.',
    amharicText: 'ጆኤል ግሌዘር በፓም ቢች ግቢ ገዛ።\n\n@united_editor\n@united_editor',
    sourceName: 'MUFC Source',
    sourceHandle: '@tg_mufc',
    mediaItems: [],
    updatedAt: 1_700_000_000_000,
    timestampLabel: '2m',
    status: 'scheduled',
    scheduledFor: 1_700_000_100_000,
    pacingReason: 'Ready for next 2h slot',
    ...overrides,
  });

  const input: DraftPost[] = [
    baseDraft({
      id: 'draft-rejected',
      pacingReason: 'Exact same post already recorded from @tg_mufc this week.',
    }),
    baseDraft({
      id: 'draft-dupe-source-1',
      sourcePostId: 'post-99',
      amharicText: 'ኦቨን ሃርግሪቭስ ስለ ዩናይትድ አስተያየት ሰጠ።\n\n@united_editor\n@united_editor',
    }),
    baseDraft({
      id: 'draft-dupe-source-2',
      sourcePostId: 'post-99',
      amharicText: 'ኦቨን ሃርግሪቭስ ስለ ዩናይትድ አስተያየት ሰጠ (ሌላ ቅጂ)።',
    }),
    baseDraft({
      id: 'draft-body-1',
      sourcePostId: 'post-100',
      amharicText: 'ብሩኖ ፈርናንዴዝ ከኤፍኤ ቅጣት ነፃ ሆኗል።\n\n@united_editor\n@united_editor',
    }),
    baseDraft({
      id: 'draft-body-2',
      sourcePostId: 'post-101',
      amharicText: 'ብሩኖ ፈርናንዴዝ ከኤፍኤ ቅጣት ነፃ ሆኗል።',
    }),
    baseDraft({
      id: 'draft-published-1',
      sourcePostId: 'post-200',
      status: 'published',
      amharicText: 'ቀድሞ የወጣ ዜና ስለ ማንቸስተር ዩናይትድ ዝውውር።',
    }),
    baseDraft({
      id: 'draft-published-2',
      sourcePostId: 'post-201',
      status: 'published',
      amharicText: 'ቀድሞ የወጣ ዜና ስለ ማንቸስተር ዩናይትድ ዝውውር።',
    }),
  ];

  const clean = sanitizeDraftQueue(input);
  assert.deepEqual(
    clean.map((d) => d.id),
    ['draft-dupe-source-1', 'draft-body-1', 'draft-published-1', 'draft-published-2']
  );
});

test('mergeWorkspaceStates honors deletedDraftIds tombstones so deleted drafts never resurrect', () => {
  const base = createEmptyWorkspaceState();
  const sampleDraft: DraftPost = {
    id: 'draft-del-1',
    sourceText: 'Joel Glazer spent $68M on Palm Beach mansion.',
    amharicText: 'ጆኤል ግሌዘር 68 ሚሊዮን ዶላር አውጥቷል።',
    sourceName: 'MUFC Source',
    sourceHandle: '@tg_mufc',
    mediaItems: [],
    updatedAt: 1_700_000_000_000,
    timestampLabel: '2m',
    status: 'scheduled',
    queueOrder: 1,
    scheduledFor: 1_700_000_100_000,
  };

  const mergedAfterDelete = mergeWorkspaceStates(
    {
      ...base,
      drafts: [],
      deletedDraftIds: ['draft-del-1'],
      updatedAt: 2000,
    },
    {
      drafts: [sampleDraft],
      updatedAt: 1500,
    },
    { preferIncomingCollections: false }
  );

  assert.deepEqual(mergedAfterDelete.drafts, []);
  assert.deepEqual(mergedAfterDelete.deletedDraftIds, ['draft-del-1']);

  const mergedWithIncomingPrefer = mergeWorkspaceStates(
    {
      ...base,
      drafts: [sampleDraft],
      updatedAt: 1000,
    },
    {
      drafts: [],
      deletedDraftIds: ['draft-del-1'],
      updatedAt: 2500,
    },
    { preferIncomingCollections: true }
  );

  assert.deepEqual(mergedWithIncomingPrefer.drafts, []);
  assert.deepEqual(mergedWithIncomingPrefer.deletedDraftIds, ['draft-del-1']);
});

test('sanitizeDraftQueue drops pending drafts that duplicate already-published drafts or differ only by emojis/handles', () => {
  const makeDraft = (overrides: Partial<DraftPost>): DraftPost => ({
    id: 'd-default',
    sourceText: 'Sam Luckhurst: Manchester United returned to Carrington at 2am.',
    amharicText: '🌘 | ሳም ላክኸርስት፣ ዘ ሰን፦ ማንቸስተር ዩናይትድ ትላንት ሌሊት ወደ ካሪንግተን ተመለሰ።',
    sourceName: 'MUFC',
    sourceHandle: '@tg_mufc',
    mediaItems: [],
    updatedAt: 1_700_000_000_000,
    timestampLabel: '1m',
    ...overrides,
  });

  const clean = sanitizeDraftQueue([
    makeDraft({
      id: 'draft-pending-copy',
      status: 'scheduled',
      amharicText:
        '🌖 | ሳም ላክኸርስት፣ ዘ ሰን፦ ማንቸስተር ዩናይትድ ትላንት ሌሊት ወደ ካሪንግተን ተመለሰ። @tg_mufc',
    }),
    makeDraft({
      id: 'draft-pending-second-copy',
      status: 'draft',
      sourceText: 'Different english text entirely for checking body dedup',
      amharicText:
        '🌘 | ሳም ላክኸርስት፣ ዘ ሰን፦ ማንቸስተር ዩናይትድ ትላንት ሌሊት ወደ ካሪንግተን ተመለሰ። 😭',
    }),
    makeDraft({
      id: 'draft-sent',
      status: 'published',
      publishedAt: 1_700_000_050_000,
    }),
  ]);

  assert.deepEqual(
    clean.map((d) => d.id),
    ['draft-sent']
  );
});


