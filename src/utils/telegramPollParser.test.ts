import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPolledMessages,
  flushPendingPosts,
  parseTelegramChannelHtml,
} from './telegramPollParser';
import type { NewsPost } from '../types';

const SAMPLE_CHANNEL_HTML = `
<div class="tgme_channel_info_header_title"><span dir="auto">TrustedPay Updates</span><i class="verified-icon"></i></div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message service_message" data-post="trustedpay1/1">
    <div class="tgme_widget_message_text">Channel created</div>
  </div>
</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="trustedpay1/10">
    <div class="tgme_widget_message_forwarded_from">Forwarded from <a href="https://t.me/other_channel">Other Channel</a></div>
    <div class="tgme_widget_message_text" dir="auto">This forwarded post should be excluded.</div>
    <time datetime="2026-11-29T17:50:00+00:00">17:50</time>
  </div>
</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="trustedpay1/11">
    <div class="tgme_widget_message_text" dir="auto">Original release note &amp; update.<br/><br/>Line two <tg-emoji emoji-id="1"><b>🔥</b></tg-emoji></div>
    <a class="tgme_widget_message_photo_wrap" href="https://t.me/trustedpay1/11" style="background-image:url('https://cdn4.telesco.pe/file/photo11.jpg')"></a>
    <time datetime="2026-11-29T17:58:00+00:00">17:58</time>
  </div>
</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="trustedpay1/12">
    <div class="tgme_widget_message_text" dir="auto">Second original post at the top!</div>
    <time datetime="2026-11-29T18:00:00+00:00">18:00</time>
  </div>
</div>
`;

test('parseTelegramChannelHtml extracts original and forwarded posts while excluding service messages', () => {
  const now = Date.parse('2026-11-29T18:02:00+00:00');
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', now);

  assert.equal(parsed.channelName, 'TrustedPay Updates');
  assert.equal(parsed.channelHandle, '@trustedpay1');
  assert.equal(parsed.verified, true);
  assert.equal(parsed.latestMessageId, 12);
  assert.equal(parsed.posts.length, 3);

  // Ordered newest-first
  assert.equal(parsed.posts[0].messageId, 12);
  assert.equal(parsed.posts[0].text, 'Second original post at the top!');
  assert.equal(parsed.posts[0].timestamp, '2m');

  assert.equal(parsed.posts[1].messageId, 11);
  assert.equal(parsed.posts[1].text, 'Original release note & update.\n\nLine two 🔥');
  assert.equal(parsed.posts[1].mediaItems.length, 1);
  assert.match(parsed.posts[1].mediaItems[0].url, /^\/api\/telegram\/avatar\?url=/);

  assert.equal(parsed.posts[2].messageId, 10);
  assert.equal(parsed.posts[2].forwardedFrom, 'Other Channel');
  assert.equal(parsed.posts[2].text, 'This forwarded post should be excluded.');
});

test('applyPolledMessages puts processed posts at top when at top, queues pending banner when scrolled down, and rejects unprocessed posts', () => {
  const now = Date.parse('2026-11-29T18:02:00+00:00');
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', now);
  const processedPosts = parsed.posts.map((p) => ({
    ...p,
    processed: true,
    processedText: `አማርኛ: ${p.text}`,
    text: `አማርኛ: ${p.text}`,
  }));

  const seedExisting: NewsPost[] = [
    {
      id: 'post-seed',
      channelId: 'ch-pitch',
      sourceName: 'Addis Pitch',
      sourceHandle: '@addispitch',
      verified: true,
      timestamp: '1h',
      amharicText: 'Existing post',
      originalText: 'Existing post',
      upCount: 0,
      downCount: 0,
      vote: null,
      bookmarked: false,
      viewsCount: 0,
      viewed: false,
      comments: [],
      adjusted: false,
    },
  ];

  // Raw unprocessed text posts MUST be rejected completely
  const rawRejected = applyPolledMessages({
    existingPosts: seedExisting,
    pendingPosts: [],
    incoming: parsed.posts,
    isScrolledDown: false,
    now,
  });
  assert.equal(rawRejected.addedCount, 0);
  assert.equal(rawRejected.posts.length, 1);
  assert.equal(rawRejected.posts[0].id, 'post-seed');

  // Poll 1 while at top -> processed new posts come straight to the top
  const res1 = applyPolledMessages({
    existingPosts: seedExisting,
    pendingPosts: [],
    incoming: processedPosts,
    isScrolledDown: false,
    now,
  });
  assert.equal(res1.addedCount, 3);
  assert.equal(res1.pendingPosts.length, 0);
  assert.equal(res1.posts[0].id, 'tg-trustedpay1-12');
  assert.equal(res1.posts[0].rawPulled, false);
  assert.equal(res1.posts[3].id, 'post-seed');

  // Repeat same poll -> 0 duplicates added
  const resDup = applyPolledMessages({
    existingPosts: res1.posts,
    pendingPosts: res1.pendingPosts,
    incoming: processedPosts,
    isScrolledDown: true,
    now,
  });
  assert.equal(resDup.addedCount, 0);
  assert.equal(resDup.pendingPosts.length, 0);

  // Poll 2 while scrolled down with 1 new message + already-translated post stays locked
  const poll2 = [
    {
      ...processedPosts[0],
      id: 'tg-trustedpay1-13',
      messageId: 13,
      text: 'አዲስ ሰበር ዜና',
      processedText: 'አዲስ ሰበር ዜና',
      processed: true,
    },
    {
      ...processedPosts[1],
      text: 'Original release note (edited)',
      processedText: 'Original release note (edited)',
      processed: true,
    },
  ];
  const res2 = applyPolledMessages({
    existingPosts: res1.posts,
    pendingPosts: res1.pendingPosts,
    incoming: poll2,
    isScrolledDown: true,
    now,
  });
  assert.equal(res2.addedCount, 1);
  assert.equal(res2.pendingPosts.length, 1);
  assert.equal(res2.pendingPosts[0].id, 'tg-trustedpay1-13');
  assert.equal(res2.posts[0].id, 'tg-trustedpay1-12'); // stays anchored while scrolled down

  // User clicks "↑ 1 new message" -> flushes new post to top
  const flushed = flushPendingPosts(res2.posts, res2.pendingPosts);
  assert.equal(flushed.pendingPosts.length, 0);
  assert.equal(flushed.posts[0].id, 'tg-trustedpay1-13');
  assert.equal(flushed.posts[1].id, 'tg-trustedpay1-12');
});

import {
  getPollTargetUsernames,
  normalizeChannelHandles,
  QUICK_POLL_DELAYS_MS,
  shouldTriggerImmediatePoll,
} from './telegramPollParser';

test('getPollTargetUsernames polls strictly active added channels and returns empty when none are added', () => {
  assert.deepEqual(getPollTargetUsernames([]), []);

  const targets = getPollTargetUsernames([
    { id: 'ch-durov', name: 'Pavel Durov', handle: '@durov', verified: true, active: true, postCount: 0 },
    { id: 'ch-muted', name: 'Muted', handle: '@mutedchan', verified: false, active: false, postCount: 0 },
    { id: 'ch-telegram', name: 'Telegram News', handle: '@telegram', verified: true, active: true, postCount: 0 },
    { id: 'ch-durov-dup', name: 'Pavel Durov', handle: '@DUROV', verified: true, active: true, postCount: 0 },
  ]);
  assert.deepEqual(targets, ['durov', 'telegram']);
});

test('normalizeChannelHandles sanitizes links, deduplicates, and filters invalid usernames', () => {
  assert.deepEqual(
    normalizeChannelHandles([
      'https://t.me/s/TrustedPay1',
      '@trustedpay1',
      'durov',
      'bad',
      'https://t.me/+invitehash',
    ]),
    ['trustedpay1', 'durov']
  );
  const twentyFive = Array.from({ length: 25 }, (_, i) => `https://t.me/chan_item_${i + 1}`);
  assert.equal(normalizeChannelHandles(twentyFive).length, 25);
  assert.deepEqual(QUICK_POLL_DELAYS_MS, [5000, 10000, 15000]);
});

test('applyPolledMessages refreshes relative timestamps on unchanged posts without flagging them as new', () => {
  const initialNow = Date.parse('2026-11-29T18:02:00+00:00');
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', initialNow);
  const processedPosts = parsed.posts.map((p) => ({
    ...p,
    processed: true,
    processedText: `AMH: ${p.text}`,
    text: `AMH: ${p.text}`,
  }));
  const firstPass = applyPolledMessages({
    existingPosts: [],
    pendingPosts: [],
    incoming: processedPosts,
    isScrolledDown: false,
    now: initialNow,
  });
  assert.equal(firstPass.posts[0].timestamp, '2m');

  const tenMinutesLater = initialNow + 10 * 60_000;
  const secondPass = applyPolledMessages({
    existingPosts: firstPass.posts,
    pendingPosts: [],
    incoming: processedPosts,
    isScrolledDown: false,
    now: tenMinutesLater,
  });
  assert.equal(secondPass.addedCount, 0);
  assert.equal(secondPass.posts[0].timestamp, '12m');
});

test('shouldTriggerImmediatePoll enforces minimum cooldown between dynamic syncs', () => {
  assert.equal(shouldTriggerImmediatePoll(0, 10_000, 3000), true);
  assert.equal(shouldTriggerImmediatePoll(8_500, 10_000, 3000), false);
  assert.equal(shouldTriggerImmediatePoll(6_500, 10_000, 3000), true);
});

test('applyPolledMessages uses processed Amharic posts without originalText and upgrades legacy rawPulled posts', () => {
  const now = Date.parse('2026-12-01T10:00:00+00:00');
  const legacyRaw: NewsPost = {
    id: 'tg-fabrizio-100',
    channelId: 'ch-fabrizio',
    sourceName: 'Fabrizio Romano',
    sourceHandle: '@fabrizio',
    verified: true,
    timestamp: '5m',
    amharicText: '',
    originalText: 'Champions League quarter-final draw is out!',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    rawPulled: true,
    postedAtMs: now - 5 * 60_000,
  };

  const processedIncoming = [
    {
      id: 'tg-fabrizio-100',
      messageId: 100,
      channelId: 'ch-fabrizio',
      channelName: 'Fabrizio Romano',
      channelHandle: '@fabrizio',
      verified: true,
      text: 'የቻምፕየንስ ሊግ የሩብ ፍጻሜ ዕጣ ይፋ ሆኗል!',
      processedText: 'የቻምፕየንስ ሊግ የሩብ ፍጻሜ ዕጣ ይፋ ሆኗል!',
      processed: true,
      mediaItems: [],
      postedAtMs: now - 5 * 60_000,
      timestamp: '5m',
    },
    {
      id: 'tg-fabrizio-101',
      messageId: 101,
      channelId: 'ch-fabrizio',
      channelName: 'Fabrizio Romano',
      channelHandle: '@fabrizio',
      verified: true,
      text: 'አርሰናል በፕሪምየር ሊግ አዲስ ድል አስመዘገበ።',
      processedText: 'አርሰናል በፕሪምየር ሊግ አዲስ ድል አስመዘገበ።',
      processed: true,
      mediaItems: [],
      postedAtMs: now - 60_000,
      timestamp: '1m',
    },
  ];

  const upgraded = applyPolledMessages({
    existingPosts: [legacyRaw],
    pendingPosts: [],
    incoming: processedIncoming,
    isScrolledDown: false,
    now,
  });

  assert.equal(upgraded.addedCount, 1);
  assert.equal(upgraded.posts[0].id, 'tg-fabrizio-101');
  assert.equal(upgraded.posts[0].rawPulled, false);
  assert.equal(upgraded.posts[0].originalText, '');
  assert.equal(upgraded.posts[0].amharicText, 'አርሰናል በፕሪምየር ሊግ አዲስ ድል አስመዘገበ።');

  assert.equal(upgraded.posts[1].id, 'tg-fabrizio-100');
  assert.equal(upgraded.posts[1].rawPulled, false);
  assert.equal(upgraded.posts[1].originalText, '');
  assert.equal(upgraded.posts[1].amharicText, 'የቻምፕየንስ ሊግ የሩብ ፍጻሜ ዕጣ ይፋ ሆኗል!');
});

import {
  computeInitialChannelBaseline,
  computeManualRefreshCursor,
  computeNextChannelBaseline,
  filterIncomingPostsSinceAdded,
  normalizeIncomingPollCursor,
} from './telegramPollParser';

test('filterIncomingPostsSinceAdded excludes earlier posts by afterMessageId and keeps only newer incoming posts', () => {
  const now = Date.parse('2026-12-01T12:00:00+00:00');
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', now);
  // SAMPLE_CHANNEL_HTML has original posts messageId 11 and 12
  const noneNew = filterIncomingPostsSinceAdded(parsed.posts, {
    afterMessageId: 12,
    sinceMs: now,
  });
  assert.equal(noneNew.length, 0);

  const onlyNewer = filterIncomingPostsSinceAdded(
    [
      ...parsed.posts,
      {
        ...parsed.posts[0],
        id: 'tg-trustedpay1-13',
        messageId: 13,
        text: 'Brand new post after channel added',
        postedAtMs: now - 500, // Telegram 1s resolution even slightly before addedAt ms
      },
    ],
    {
      afterMessageId: 12,
      sinceMs: now,
    }
  );
  assert.equal(onlyNewer.length, 1);
  assert.equal(onlyNewer[0].messageId, 13);
});

test('filterIncomingPostsSinceAdded falls back to second-floored sinceMs when afterMessageId is null', () => {
  const addedAt = Date.parse('2026-11-29T18:00:00.750+00:00');
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', addedAt);
  // messageId 11 is 17:58:00 (older), messageId 12 is 18:00:00.000 (same second as addedAt)
  const filtered = filterIncomingPostsSinceAdded(parsed.posts, {
    afterMessageId: null,
    sinceMs: addedAt,
  });
  assert.deepEqual(
    filtered.map((p) => p.messageId),
    [12]
  );

  const res = applyPolledMessages({
    existingPosts: [],
    pendingPosts: [],
    incoming: parsed.posts,
    isScrolledDown: false,
    now: addedAt,
    cursor: { afterMessageId: 12, sinceMs: addedAt },
  });
  assert.equal(res.addedCount, 0);
  assert.equal(res.posts.length, 0);
});

test('normalizeIncomingPollCursor parses query/body values safely', () => {
  assert.deepEqual(normalizeIncomingPollCursor('42', '1764590400000'), {
    afterMessageId: 42,
    sinceMs: 1764590400000,
  });
  assert.deepEqual(normalizeIncomingPollCursor('-1', 'invalid'), {
    afterMessageId: null,
    sinceMs: null,
  });
  assert.deepEqual(normalizeIncomingPollCursor(0, null), {
    afterMessageId: 0,
    sinceMs: null,
  });
});

test('applyPolledMessages skips posts present in deletedPostIds', () => {
  const parsed = parseTelegramChannelHtml(SAMPLE_CHANNEL_HTML, 'trustedpay1', Date.now());
  const processedPosts = parsed.posts.map((p) => ({
    ...p,
    processed: true,
    processedText: `AMH: ${p.text}`,
    text: `AMH: ${p.text}`,
  }));
  const firstId = processedPosts[0].id;
  const res = applyPolledMessages({
    existingPosts: [],
    pendingPosts: [],
    incoming: processedPosts,
    isScrolledDown: false,
    deletedPostIds: [firstId],
  });

  assert.equal(res.posts.some((p) => p.id === firstId), false);
  assert.equal(res.posts.length, processedPosts.length - 1);
});

test('computeNextChannelBaseline advances past translated posts while keeping rawPulled posts retryable', () => {
  const basePost = (messageId: number, rawPulled: boolean): NewsPost => ({
    id: `tg-durov-${messageId}`,
    channelId: 'ch-durov',
    sourceName: 'Pavel Durov',
    sourceHandle: '@durov',
    verified: true,
    timestamp: 'now',
    amharicText: rawPulled ? '' : `Amharic ${messageId}`,
    originalText: rawPulled ? `English ${messageId}` : '',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    telegramMessageId: messageId,
    rawPulled,
  });

  // 581 translated, 582 still rawPulled -> advance only to 581 so 582 retries next poll
  assert.equal(
    computeNextChannelBaseline({
      currentBaseline: 580,
      latestMessageId: 582,
      channelPosts: [basePost(582, true), basePost(581, false)],
      fetchedPostsCount: 2,
    }),
    581
  );

  // 581 and 582 both translated -> advance to 582
  assert.equal(
    computeNextChannelBaseline({
      currentBaseline: 580,
      latestMessageId: 582,
      channelPosts: [basePost(582, false), basePost(581, false)],
      fetchedPostsCount: 2,
    }),
    582
  );

  // Empty initial baseline + 0 new posts -> snaps to latestMessageId
  assert.equal(
    computeNextChannelBaseline({
      currentBaseline: null,
      latestMessageId: 580,
      channelPosts: [],
      fetchedPostsCount: 0,
    }),
    580
  );
});

test('parseTelegramChannelHtml handles style-before-class photo wraps and video poster tags', () => {
  const html = `
<div class="tgme_channel_info_header_title">Test Channel</div>
<div class="tgme_widget_message_wrap">
  <div class="tgme_widget_message" data-post="testchan/21">
    <a style="background-image:url('https://cdn4.telesco.pe/file/styledfirst.jpg')" class="tgme_widget_message_photo_wrap"></a>
    <time datetime="2026-12-01T12:00:00+00:00">12:00</time>
  </div>
</div>
<div class="tgme_widget_message_wrap">
  <div class="tgme_widget_message" data-post="testchan/22">
    <video src="https://cdn4.telesco.pe/file/vid.mp4" poster="https://cdn4.telesco.pe/file/poster22.jpg"></video>
    <time datetime="2026-12-01T12:01:00+00:00">12:01</time>
  </div>
</div>`;
  const parsed = parseTelegramChannelHtml(html, 'testchan');
  assert.equal(parsed.posts.length, 2);
  assert.equal(parsed.posts[0].messageId, 22);
  assert.equal(parsed.posts[0].mediaItems.length, 1);
  assert.equal(parsed.posts[1].messageId, 21);
  assert.equal(parsed.posts[1].mediaItems.length, 1);
});

test('parseTelegramChannelHtml skips reply quote text in favor of js-message_text, scopes service_message, and handles forwarded videos', () => {
  const html = `
<div class="tgme_channel_info_header_title">Nice Reads</div>
<div data-post="nicereads/31" class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="nicereads/31">
    <a class="tgme_widget_message_reply">
      <div class="tgme_widget_message_text js-message_reply_text">Old quoted message</div>
    </a>
    <div class="tgme_widget_message_text js-message_text">Reply discussing service_message behavior</div>
    <time datetime="2026-12-01T22:36:00+00:00">22:36</time>
  </div>
</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="nicereads/32">
    <div class="tgme_widget_message_forwarded_from">Forwarded from <a href="https://t.me/manutd">Manchester United</a></div>
    <div class="tgme_widget_message_text js-message_text">Mitchell's candidacy confirmed by BBC</div>
    <video src="https://cdn4.telesco.pe/file/clip32.mp4" poster="https://cdn4.telesco.pe/file/clip32.jpg"></video>
    <time datetime="2026-12-01T23:08:00+00:00">23:08</time>
  </div>
</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="nicereads/33">
    <video src="https://cdn4.telesco.pe/file/clip33.mp4"></video>
    <time datetime="2026-12-01T23:09:00+00:00">23:09</time>
  </div>
</div>`;

  const parsed = parseTelegramChannelHtml(html, 'nicereads');
  assert.equal(parsed.posts.length, 3);
  assert.equal(parsed.posts[0].messageId, 33);
  assert.equal(parsed.posts[0].mediaItems[0]?.type, 'video');
  assert.equal(parsed.posts[1].messageId, 32);
  assert.equal(parsed.posts[1].forwardedFrom, 'Manchester United');
  assert.equal(parsed.posts[1].text, "Mitchell's candidacy confirmed by BBC");
  assert.equal(parsed.posts[1].mediaItems.length, 1);
  assert.equal(parsed.posts[2].messageId, 31);
  assert.equal(parsed.posts[2].text, 'Reply discussing service_message behavior');
});

test('computeInitialChannelBaseline and computeManualRefreshCursor listen strictly for new posts without historical backfill', () => {
  assert.equal(computeInitialChannelBaseline(100), 100);
  assert.equal(computeInitialChannelBaseline(3), 3);
  assert.equal(computeInitialChannelBaseline(0), 0);
  assert.equal(computeInitialChannelBaseline(null), null);

  assert.deepEqual(
    computeManualRefreshCursor({
      channel: { id: 'ch-durov', handle: '@durov', baselineMessageId: 580, addedAt: 1000 },
      channelPostsCount: 0,
      deletedPostIds: [],
    }),
    { afterMessageId: 580, sinceMs: 1000 }
  );

  // Even when a channel currently has 0 posts, manual refresh preserves its baseline and never backfills old messages
  const samplePosts = [582, 581, 580, 579, 578].map((id) => ({
    id: `tg-durov-${id}`,
    messageId: id,
    channelId: 'ch-durov',
    channelName: 'Pavel Durov',
    channelHandle: '@durov',
    verified: true,
    text: `Post ${id}`,
    mediaItems: [],
    postedAtMs: id * 1000,
    timestamp: 'now',
  }));
  const durovCursor = computeManualRefreshCursor({
    channel: { id: 'ch-durov', handle: '@durov', baselineMessageId: 580, addedAt: 1000 },
    channelPostsCount: 0,
    deletedPostIds: [],
  });
  assert.deepEqual(
    filterIncomingPostsSinceAdded(samplePosts, durovCursor).map((p) => p.messageId),
    [582, 581]
  );

  assert.deepEqual(normalizeIncomingPollCursor('0', '1000', '5'), {
    afterMessageId: 0,
    sinceMs: 1000,
    backfillLimit: 5,
  });

  assert.deepEqual(
    computeManualRefreshCursor({
      channel: { id: 'ch-durov', handle: '@durov', baselineMessageId: 580, addedAt: 1000 },
      channelPostsCount: 2,
      deletedPostIds: [],
    }),
    { afterMessageId: 580, sinceMs: 1000 }
  );

  assert.deepEqual(
    computeManualRefreshCursor({
      channel: { id: 'ch-durov', handle: '@durov', baselineMessageId: null, addedAt: 1000 },
      channelPostsCount: 0,
      deletedPostIds: [],
    }),
    { afterMessageId: null, sinceMs: 1000 }
  );
});

test('applyPolledMessages permanently locks already-translated posts even if re-delivered with drifted text or media URLs', () => {
  const now = Date.parse('2026-12-03T10:00:00+00:00');
  const newerTranslated: NewsPost = {
    id: 'tg-redsmu-202',
    channelId: 'ch-redsmu',
    sourceName: 'RedsMU',
    sourceHandle: '@redsmu',
    verified: true,
    timestamp: '1m',
    amharicText: 'አዲሱ ፖስት።',
    originalText: '',
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    telegramMessageId: 202,
    rawPulled: false,
    postedAtMs: now - 60_000,
  };
  const olderTranslated: NewsPost = {
    id: 'tg-redsmu-201',
    channelId: 'ch-redsmu',
    sourceName: 'RedsMU',
    sourceHandle: '@redsmu',
    verified: true,
    timestamp: '10m',
    amharicText: 'ኦሪጅናል ትርጉም 201።',
    originalText: '',
    mediaItems: [
      { id: 'tg-m-201-1', url: '/api/telegram/avatar?url=https%3A%2F%2Fcdn.example%2Fold.jpg', type: 'image' },
    ],
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    telegramMessageId: 201,
    rawPulled: false,
    postedAtMs: now - 10 * 60_000,
  };

  // Simulate serverless cold-start re-translating 201 slightly differently and changing CDN media URL
  const redelivered = applyPolledMessages({
    existingPosts: [newerTranslated, olderTranslated],
    pendingPosts: [],
    incoming: [
      {
        id: 'tg-redsmu-201',
        messageId: 201,
        channelId: 'ch-redsmu',
        channelName: 'RedsMU',
        channelHandle: '@redsmu',
        verified: true,
        text: 'ድጋሚ የተተረጎመ 201!',
        processedText: 'ድጋሚ የተተረጎመ 201!',
        processed: true,
        mediaItems: [
          { id: 'tg-m-201-1', url: '/api/telegram/avatar?url=https%3A%2F%2Fcdn.example%2Fnew.jpg', type: 'image' },
        ],
        postedAtMs: now - 10 * 60_000,
        timestamp: '10m',
      },
    ],
    isScrolledDown: false,
    now,
  });

  assert.equal(redelivered.addedCount, 0);
  assert.deepEqual(
    redelivered.posts.map((p) => p.id),
    ['tg-redsmu-202', 'tg-redsmu-201']
  );
  assert.equal(redelivered.posts[1].amharicText, 'ኦሪጅናል ትርጉም 201።');
});

test('normalizeIncomingPollCursor and filterIncomingPostsSinceAdded exclude skipMessageIds', () => {
  const cursor = normalizeIncomingPollCursor('10', '1000', '5', '12,13,12,invalid');
  assert.deepEqual(cursor, {
    afterMessageId: 10,
    sinceMs: 1000,
    backfillLimit: 5,
    skipMessageIds: [12, 13],
  });

  const posts = [14, 13, 12, 11].map((id) => ({
    id: `tg-redsmu-${id}`,
    messageId: id,
    channelId: 'ch-redsmu',
    channelName: 'RedsMU',
    channelHandle: '@redsmu',
    verified: false,
    text: `Post ${id}`,
    mediaItems: [],
    postedAtMs: id * 1000,
    timestamp: 'now',
  }));

  assert.deepEqual(
    filterIncomingPostsSinceAdded(posts, cursor).map((p) => p.messageId),
    [14, 11]
  );
});

test('parseTelegramChannelHtml normalizes <tg-emoji> img alt fallbacks and removes unmappable custom emoji placeholders', () => {
  const html = `
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="mufc/91">
    <div class="tgme_widget_message_text" dir="auto"><tg-emoji emoji-id="555"><picture><img src="a.webp" alt="🔴"></picture></tg-emoji> <tg-emoji emoji-id="777"><span>□</span></tg-emoji> Manchester\uFFFCUnited win 2-0 <tg-emoji emoji-id="888"><b>⚽</b></tg-emoji></div>
    <time datetime="2026-12-03T08:00:00+00:00">08:00</time>
  </div>
</div>`;

  const parsed = parseTelegramChannelHtml(html, 'mufc');
  assert.equal(parsed.posts.length, 1);
  assert.equal(parsed.posts[0].text, '🔴 Manchester United win 2-0 ⚽');
});

