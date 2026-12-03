import test from 'node:test';
import assert from 'node:assert/strict';
import type { DraftPost, NewsPost, TelegramChannel } from '../types';
import {
  addTelegramChannel,
  applyAiAdjustment,
  computeChannelPostCounts,
  computeExploreCounts,
  computeFeedMetrics,
  createTranslatedPost,
  filterPosts,
  getAvailablePostLanguages,
  getNextPostLanguage,
  getPostCopyText,
  markPostViewed,
  parseMultipleTelegramChannelInputs,
  parseTelegramChannelInput,
  removeDraft,
  removePostById,
  resolvePostDisplayContent,
  toggleBookmark,
  togglePostReaction,
  toggleVote,
  unfollowChannel,
  upsertDraft,
} from './feedLogic';

const samplePosts: NewsPost[] = [
  {
    id: 'p1',
    channelId: 'ch-pitch',
    sourceName: 'Addis Pitch',
    sourceHandle: '@addispitch',
    verified: true,
    forwardedFrom: '@ucl_tactics',
    timestamp: '2m',
    amharicText: 'በአውሮፓ ሻምፒዮንስ ሊግ ጨዋታ ቡድኑ አሸነፈ።',
    originalText: 'The squad won the Champions League fixture.',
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
    channelId: 'ch-track',
    sourceName: 'Track Wire',
    sourceHandle: '@trackwire',
    verified: true,
    timestamp: '15m',
    amharicText: 'ኢትዮጵያውያን ሯጮች በ5,000 ሜትር አዲስ ሰዓት አስመዘገቡ።',
    originalText: 'Ethiopian runners posted a new mark in the 5,000m.',
    upCount: 1,
    downCount: 0,
    vote: 'up',
    bookmarked: true,
    viewsCount: 1,
    viewed: true,
    comments: [],
    adjusted: true,
  },
];

test('filterPosts filters by channelId, searchQuery, and exploreFilter', () => {
  assert.equal(filterPosts(samplePosts, { searchQuery: '' }).length, 2);
  assert.equal(filterPosts(samplePosts, { searchQuery: 'runners' })[0]?.id, 'p2');
  assert.equal(filterPosts(samplePosts, { searchQuery: 'ሻምፒዮንስ' })[0]?.id, 'p1');
  assert.equal(filterPosts(samplePosts, { searchQuery: '', channelId: 'ch-pitch' })[0]?.id, 'p1');
  assert.equal(filterPosts(samplePosts, { searchQuery: '', exploreFilter: 'liked' })[0]?.id, 'p2');
  assert.equal(filterPosts(samplePosts, { searchQuery: '', exploreFilter: 'bookmarked' })[0]?.id, 'p2');
  assert.equal(filterPosts(samplePosts, { searchQuery: '', exploreFilter: 'disliked' }).length, 0);
});

test('toggleVote handles mutually exclusive thumbs up/down and unvoting starting from 0', () => {
  const liked = toggleVote(samplePosts[0], 'up');
  assert.equal(liked.vote, 'up');
  assert.equal(liked.upCount, 1);
  assert.equal(liked.downCount, 0);

  const switchedToDown = toggleVote(liked, 'down');
  assert.equal(switchedToDown.vote, 'down');
  assert.equal(switchedToDown.upCount, 0);
  assert.equal(switchedToDown.downCount, 1);

  const cleared = toggleVote(switchedToDown, 'down');
  assert.equal(cleared.vote, null);
  assert.equal(cleared.downCount, 0);
});

test('markPostViewed starts from 0 and increments once when viewed', () => {
  const firstView = markPostViewed(samplePosts[0]);
  assert.equal(firstView.viewed, true);
  assert.equal(firstView.viewsCount, 1);

  const secondView = markPostViewed(firstView);
  assert.equal(secondView.viewsCount, 1);
});

test('toggleBookmark flips bookmarked state', () => {
  const toggled = toggleBookmark(samplePosts[0]);
  assert.equal(toggled.bookmarked, true);
  assert.equal(toggleBookmark(toggled).bookmarked, false);
});

test('applyAiAdjustment updates Amharic text and appends user + AI comments', () => {
  const updated = applyAiAdjustment(
    samplePosts[0],
    'Make it punchier',
    'በሻምፒዮንስ ሊግ ወሳኝ ድል ተመዘገበ።',
    'Tightened match headline.',
    '1m'
  );
  assert.equal(updated.amharicText, 'በሻምፒዮንስ ሊግ ወሳኝ ድል ተመዘገበ።');
  assert.equal(updated.adjusted, true);
  assert.equal(updated.comments.length, 2);
});

test('upsertDraft and removeDraft manage drafts cleanly', () => {
  const d1: DraftPost = {
    id: 'd1',
    sourceText: 'Match preview',
    amharicText: 'የጨዋታ ቅድመ ዳሰሳ።',
    sourceName: 'Addis Pitch',
    sourceHandle: '@addispitch',
    mediaItems: [],
    updatedAt: 100,
    timestampLabel: 'now',
  };
  const d2: DraftPost = { ...d1, id: 'd2', amharicText: 'ሁለተኛ ረቂቅ።', updatedAt: 200 };

  let list = upsertDraft([], d1);
  list = upsertDraft(list, d2);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'd2');

  list = upsertDraft(list, { ...d1, amharicText: 'የተስተካከለ ረቂቅ።', updatedAt: 300 });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'd1');
  assert.equal(list[0].amharicText, 'የተስተካከለ ረቂቅ።');

  list = removeDraft(list, 'd1');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'd2');
});

test('createTranslatedPost preserves mediaItems and starts counts at 0', () => {
  const created = createTranslatedPost({
    sourceText: 'Derby ends level.',
    amharicText: 'የደርቢው ጨዋታ በአቻ ውጤት ተጠናቀቀ።',
    sourceName: 'Addis Pitch',
    sourceHandle: 'addispitch',
    mediaItems: [{ id: 'm1', url: '/img1.jpg', type: 'image' }],
  });
  assert.equal(created.sourceHandle, '@addispitch');
  assert.equal(created.viewsCount, 0);
  assert.equal(created.viewed, false);
  assert.equal(created.mediaItems?.length, 1);

  const channels: TelegramChannel[] = [
    { id: 'ch-pitch', name: 'Addis Pitch', handle: '@addispitch', verified: true, active: true, postCount: 0 },
    { id: 'ch-track', name: 'Track Wire', handle: '@trackwire', verified: true, active: true, postCount: 0 },
  ];
  const updatedChannels = computeChannelPostCounts(channels, samplePosts);
  assert.equal(updatedChannels[0].postCount, 1);
  assert.equal(updatedChannels[1].postCount, 1);

  const metrics = computeFeedMetrics([...samplePosts, created]);
  assert.deepEqual(metrics, { total: 3, approved: 1, flagged: 0, adjusted: 1 });

  const exploreCounts = computeExploreCounts([...samplePosts, created]);
  assert.deepEqual(exploreCounts, { liked: 1, disliked: 0, bookmarked: 1 });

  const defaultAuthorPost = createTranslatedPost({
    sourceText: 'Breaking dispatch',
    amharicText: 'ሰበር ዜና።',
  });
  assert.equal(defaultAuthorPost.sourceName, 'Journalist AI');
  assert.equal(defaultAuthorPost.sourceHandle, '@journalist_ai');
});

test('parseTelegramChannelInput validates t.me links and usernames', () => {
  const fromLink = parseTelegramChannelInput('https://t.me/ethio_sport');
  assert.equal(fromLink.ok, true);
  if (fromLink.ok) {
    assert.equal(fromLink.handle, '@ethio_sport');
    assert.equal(fromLink.name, 'Ethio Sport');
  }

  const fromPublicFeedLink = parseTelegramChannelInput('t.me/s/FabrizioRomano');
  assert.equal(fromPublicFeedLink.ok, true);
  if (fromPublicFeedLink.ok) {
    assert.equal(fromPublicFeedLink.handle, '@fabrizioromano');
  }

  const fromUsername = parseTelegramChannelInput('@trackwire');
  assert.equal(fromUsername.ok, true);

  const bareUsername = parseTelegramChannelInput('goal_news_et');
  assert.equal(bareUsername.ok, true);

  assert.equal(parseTelegramChannelInput('abc').ok, false);
  assert.equal(parseTelegramChannelInput('https://t.me/+secretInvite').ok, false);
  assert.equal(parseTelegramChannelInput('https://example.com/foo').ok, false);
});

test('addTelegramChannel and unfollowChannel add without duplicates and delist cleanly', () => {
  const initial: TelegramChannel[] = [
    { id: 'ch-pitch', name: 'Addis Pitch', handle: '@addispitch', verified: true, active: true, postCount: 1 },
  ];

  const added = addTelegramChannel(initial, {
    id: 'ch-ethio_sport',
    name: 'Ethio Sport',
    handle: '@ethio_sport',
  });
  assert.equal(added.added, true);
  assert.equal(added.channels.length, 2);

  const duplicate = addTelegramChannel(added.channels, {
    id: 'ch-ethio_sport',
    name: 'Ethio Sport',
    handle: '@ETHIO_SPORT',
  });
  assert.equal(duplicate.added, false);
  assert.ok(duplicate.error);

  const afterUnfollow = unfollowChannel(added.channels, 'ch-pitch');
  assert.equal(afterUnfollow.length, 1);
  assert.equal(afterUnfollow[0].id, 'ch-ethio_sport');
});

import { ensureChannelCursors } from './feedLogic';

test('addTelegramChannel records addedAt and baselineMessageId, and ensureChannelCursors anchors legacy channels', () => {
  const added = addTelegramChannel([], {
    id: 'ch-fabrizio',
    name: 'Fabrizio Romano',
    handle: '@fabrizio',
    addedAt: 1764590400123,
    baselineMessageId: 4512,
  });
  assert.equal(added.added, true);
  assert.equal(added.channels[0].addedAt, 1764590400123);
  assert.equal(added.channels[0].baselineMessageId, 4512);

  const legacyChannels: TelegramChannel[] = [
    {
      id: 'ch-pitch',
      name: 'Addis Pitch',
      handle: '@addispitch',
      verified: true,
      active: true,
      postCount: 1,
    },
    added.channels[0],
  ];
  const existingPosts: NewsPost[] = [
    {
      ...samplePosts[0],
      channelId: 'ch-pitch',
      telegramMessageId: 88,
    },
  ];
  const anchored = ensureChannelCursors(legacyChannels, existingPosts, 1764590500000);
  assert.equal(anchored[0].addedAt, 1764590500000);
  assert.equal(anchored[0].baselineMessageId, 88);
  assert.equal(anchored[1].addedAt, 1764590400123);
  assert.equal(anchored[1].baselineMessageId, 4512);
});

test('togglePostReaction toggles emoji reactions, increments counts, and removes when 0', () => {
  const reacted = togglePostReaction(samplePosts[0], '🔥');
  assert.deepEqual(reacted.reactions, [{ emoji: '🔥', count: 1, reactedByOwner: true }]);

  const addedAnother = togglePostReaction(reacted, '❤️');
  assert.equal(addedAnother.reactions?.length, 2);

  const toggledOff = togglePostReaction(addedAnother, '🔥');
  assert.deepEqual(toggledOff.reactions, [{ emoji: '❤️', count: 1, reactedByOwner: true }]);

  const incrementedPreExisting = togglePostReaction(
    {
      ...samplePosts[0],
      reactions: [{ emoji: '👏', count: 2, reactedByOwner: false }],
    },
    '👏'
  );
  assert.deepEqual(incrementedPreExisting.reactions, [
    { emoji: '👏', count: 3, reactedByOwner: true },
  ]);
});

test('getPostCopyText prefers translated Amharic and falls back for rawPulled posts', () => {
  assert.equal(getPostCopyText(samplePosts[0]), 'በአውሮፓ ሻምፒዮንስ ሊግ ጨዋታ ቡድኑ አሸነፈ።');

  const rawPost: NewsPost = {
    ...samplePosts[0],
    rawPulled: true,
    amharicText: '',
    originalText: '  Original breaking news item.  ',
  };
  assert.equal(getPostCopyText(rawPost), 'Original breaking news item.');
});

test('removePostById removes only the matching post', () => {
  const remaining = removePostById(samplePosts, 'p1');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'p2');
});

test('parseMultipleTelegramChannelInputs extracts 18 pasted links individually without duplicates', () => {
  const eighteenLinks = `
https://t.me/redsmu
https://t.me/Manutd_Arabic1
https://t.me/tg_mufc
https://t.me/news_unitedm
https://t.me/manchesterunited365
https://t.me/DevilsInDetails
https://t.me/United_Manchester
https://t.me/man_united00
https://t.me/redbandsite
https://t.me/redarmy_mufc
https://t.me/manutd_one
https://t.me/manutdanalytics
https://t.me/theunitedmyach
https://t.me/PFUnited
https://t.me/manchester_utdffc
https://t.me/ManUtd_AR2
https://t.me/redvlogstats
https://t.me/United_Arabic_1
`;
  const parsed = parseMultipleTelegramChannelInputs(eighteenLinks);
  assert.equal(parsed.length, 18);
  assert.equal(parsed.every((item) => item.ok), true);
  if (parsed[0].ok && parsed[17].ok) {
    assert.equal(parsed[0].handle, '@redsmu');
    assert.equal(parsed[0].id, 'ch-redsmu');
    assert.equal(parsed[17].handle, '@united_arabic_1');
    assert.equal(parsed[17].id, 'ch-united_arabic_1');
  }

  const mixed = parseMultipleTelegramChannelInputs(
    '1. https://t.me/redsmu, @REDSMU; https://t.me/+secretInvite\n- @tg_mufc'
  );
  assert.equal(mixed.length, 3);
  assert.equal(mixed[0].ok, true);
  assert.equal(mixed[1].ok, false);
  assert.equal(mixed[2].ok, true);
  if (mixed[2].ok) {
    assert.equal(mixed[2].handle, '@tg_mufc');
  }
});

test('non-English posts cycle amharic -> english -> original -> amharic while English posts toggle amharic <-> original', () => {
  const nonEnglishPost = createTranslatedPost({
    sourceText: 'Самуэль Лакхерст: Юнайтед ищет нового директора.',
    englishText: 'Samuel Luckhurst: United are looking for a new director.',
    isEnglishSource: false,
    amharicText: 'ሳሙኤል ላክኸርስት፡ ዩናይትድ አዲስ ዳይሬክተር እየፈለገ ነው።',
  });

  const nonEngAvailable = getAvailablePostLanguages(nonEnglishPost);
  assert.deepEqual(nonEngAvailable, ['amharic', 'english', 'original']);
  assert.equal(getNextPostLanguage('amharic', nonEngAvailable), 'english');
  assert.equal(getNextPostLanguage('english', nonEngAvailable), 'original');
  assert.equal(getNextPostLanguage('original', nonEngAvailable), 'amharic');

  assert.equal(resolvePostDisplayContent(nonEnglishPost, 'amharic').shortLabel, 'AM');
  assert.equal(
    resolvePostDisplayContent(nonEnglishPost, 'english').text,
    'Samuel Luckhurst: United are looking for a new director.'
  );
  assert.equal(
    resolvePostDisplayContent(nonEnglishPost, 'original').text,
    'Самуэль Лакхерст: Юнайтед ищет нового директора.'
  );

  const englishSourcePost = createTranslatedPost({
    sourceText: 'Samuel Luckhurst: United are looking for a new director.',
    englishText: 'Samuel Luckhurst: United are looking for a new director.',
    isEnglishSource: true,
    amharicText: 'ሳሙኤል ላክኸርስት፡ ዩናይትድ አዲስ ዳይሬክተር እየፈለገ ነው።',
  });

  const engAvailable = getAvailablePostLanguages(englishSourcePost);
  assert.deepEqual(engAvailable, ['amharic', 'original']);
  assert.equal(getNextPostLanguage('amharic', engAvailable), 'original');
  assert.equal(getNextPostLanguage('original', engAvailable), 'amharic');
  assert.equal(resolvePostDisplayContent(englishSourcePost, 'original').shortLabel, 'EN');
});



