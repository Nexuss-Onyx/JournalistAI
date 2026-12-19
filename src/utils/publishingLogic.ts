import type { DraftPost, NewsPost, PublisherConfig } from '../types.js';

export const DEFAULT_SCHEDULE_INSTRUCTION =
  'High-volume fast news (18h working day 06:00–24:00 EAT / 12:00 ጠዋት–6:00 ሌሊት): prep & deduplicate 06:00–07:00 EAT (12:00–1:00 ጠዋት), start with Good Morning + first post at 07:00 EAT (1:00 ጠዋት), post every 15 minutes during the day, wind-down notice at 23:00 EAT (5:00 ምሽት), warning at 23:50 EAT (5:50 ምሽት), zero posts at 00:00 EAT (6:00 ሌሊት), and deep sleep closed (no LLM) 00:10–06:00 EAT (6:10–12:00 ሌሊት)';

export const AGI_ADMIN_TITLE = '𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊';
export const DEFAULT_WORKING_TIMEZONE = 'Africa/Addis_Ababa';
export const DEFAULT_WORKING_START_HOUR = 6; // 06:00 EAT (12:00 ጠዋት Ethiopian — wake up & 1h prep)
export const DEFAULT_FIRST_PUBLISH_HOUR = 7; // 07:00 EAT (1:00 ጠዋት Ethiopian — Good Morning + first channel post)
export const DEFAULT_WORKING_END_HOUR = 24; // 00:00 Midnight EAT (6:00 ሌሊት Ethiopian — 18h working day)
export const DEFAULT_SLEEP_WIND_DOWN_HOUR = 23; // 23:00 EAT (5:00 ምሽት Ethiopian — 1h sleep notice)
export const DEFAULT_SLEEP_CLOSING_WARN_MINUTE = 50; // 23:50 EAT (5:50 ምሽት Ethiopian — 10m closing warning)
export const DEFAULT_SLEEP_HARD_CLOSE_MINUTE = 10; // 00:10 EAT (6:10 ሌሊት Ethiopian — closed, no LLM)

export function getEffectiveWorkingHours(config?: Partial<PublisherConfig>): {
  startHour: number;
  endHour: number;
  timezone: string;
} {
  const rawStart = config?.workingHoursStartHour;
  const startHour =
    typeof rawStart === 'number' && Number.isFinite(rawStart) && rawStart >= 0 && rawStart <= 23
      ? Math.floor(rawStart)
      : DEFAULT_WORKING_START_HOUR;
  const rawEnd = config?.workingHoursEndHour;
  const endHour =
    typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd >= 1 && rawEnd <= 24
      ? Math.floor(rawEnd)
      : DEFAULT_WORKING_END_HOUR;
  const timezone =
    typeof config?.workingTimezone === 'string' && config.workingTimezone.trim()
      ? config.workingTimezone.trim()
      : DEFAULT_WORKING_TIMEZONE;
  return {
    startHour,
    endHour: endHour > startHour ? endHour : 24,
    timezone,
  };
}

export function createDefaultPublisherConfig(
  defaultTargetChannel = ''
): PublisherConfig {
  const parsed = defaultTargetChannel.trim()
    ? normalizeTargetChannelInput(defaultTargetChannel)
    : null;
  return {
    targetChannel: parsed && parsed.ok ? parsed.displayHandle : '',
    channelTitle: '',
    channelVerified: false,
    botIsAdmin: false,
    autonomousPostEnabled: true,
    scheduleInstruction: DEFAULT_SCHEDULE_INSTRUCTION,
    defaultGapMinutes: 15,
    lastPublishedAt: null,
  };
}

export type ParsedTargetChannel =
  | { ok: true; chatId: string; displayHandle: string; isNumericId: boolean }
  | { ok: false; error: string };

export function normalizeTargetChannelInput(raw: string): ParsedTargetChannel {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a destination @channel, t.me link, or numeric chat ID.' };
  }

  // Numeric channel/supergroup ID (e.g. -1001234567890)
  if (/^-?\d{6,20}$/.test(trimmed)) {
    return {
      ok: true,
      chatId: trimmed,
      displayHandle: trimmed,
      isNumericId: true,
    };
  }

  let candidate = trimmed;
  if (/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i.test(candidate)) {
    const normalizedUrl = /^https?:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
    try {
      const url = new URL(normalizedUrl);
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length === 0) {
        return { ok: false, error: 'Telegram link is missing a channel username.' };
      }
      if (segments[0].startsWith('+') || segments[0].toLowerCase() === 'joinchat') {
        return {
          ok: false,
          error: 'For private channels, use the numeric -100... chat ID instead of an invite link.',
        };
      }
      candidate = segments[0].toLowerCase() === 's' && segments[1] ? segments[1] : segments[0];
    } catch {
      return { ok: false, error: 'Invalid Telegram link format.' };
    }
  } else if (/^https?:\/\//i.test(candidate)) {
    return { ok: false, error: 'Use a valid t.me link, @username, or -100... chat ID.' };
  }

  const username = candidate.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(username)) {
    return {
      ok: false,
      error: 'Channel username must be 4-32 characters or a numeric -100... chat ID.',
    };
  }

  const normalizedHandle = `@${username}`;
  return {
    ok: true,
    chatId: normalizedHandle,
    displayHandle: normalizedHandle,
    isNumericId: false,
  };
}

export function computeFeedAverageViews(posts: Pick<NewsPost, 'viewsCount'>[]): number {
  if (!Array.isArray(posts) || posts.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (const post of posts) {
    if (typeof post.viewsCount === 'number' && Number.isFinite(post.viewsCount) && post.viewsCount >= 0) {
      sum += post.viewsCount;
      count += 1;
    }
  }
  return count > 0 ? Math.round(sum / count) : 0;
}

export interface ParsedScheduleInstruction {
  gapMinutes: number;
  prioritizeByViews: boolean;
  minTargetViews: number | null;
  chronologicalFirst: boolean;
}

export function parseScheduleInstruction(
  instruction: string,
  fallbackGapMinutes = 120
): ParsedScheduleInstruction {
  const safeFallback =
    Number.isFinite(fallbackGapMinutes) && fallbackGapMinutes >= 1
      ? Math.min(10080, Math.round(fallbackGapMinutes))
      : 120;
  const text = (instruction || '').toLowerCase();

  let gapMinutes = safeFallback;
  const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/);
  const minMatch = text.match(/(\d+)\s*(?:minutes?|mins?|m)\b/);

  if (hourMatch) {
    const hours = Number.parseFloat(hourMatch[1]);
    if (Number.isFinite(hours) && hours > 0) {
      gapMinutes = Math.max(1, Math.min(10080, Math.round(hours * 60)));
    }
  } else if (minMatch) {
    const mins = Number.parseInt(minMatch[1], 10);
    if (Number.isFinite(mins) && mins > 0) {
      gapMinutes = Math.max(1, Math.min(10080, mins));
    }
  }

  const prioritizeByViews =
    /(average\s*views?|avg\s*views?|high\s*views?|popular|engagement|trending|views?)/i.test(text);

  let minTargetViews: number | null = null;
  const viewsThresholdMatch = text.match(
    /(?:>=?|at\s+least|min(?:imum)?|above|over)\s*(\d+)\s*views?/i
  );
  if (viewsThresholdMatch) {
    const parsedViews = Number.parseInt(viewsThresholdMatch[1], 10);
    if (Number.isFinite(parsedViews) && parsedViews >= 0) {
      minTargetViews = parsedViews;
    }
  }

  const chronologicalFirst = /(oldest|chronological|first\s*in|fifo|order\s+received)/i.test(text);

  return {
    gapMinutes,
    prioritizeByViews,
    minTargetViews,
    chronologicalFirst,
  };
}

export function formatGapLabel(gapMinutes: number): string {
  if (gapMinutes < 60) {
    return `${gapMinutes}m gap`;
  }
  const hours = gapMinutes / 60;
  return Number.isInteger(hours) ? `${hours}h gap` : `${hours.toFixed(1)}h gap`;
}

export function computeLogicalDraftSchedule(params: {
  drafts: DraftPost[];
  posts: Pick<NewsPost, 'id' | 'viewsCount' | 'postedAtMs'>[];
  instruction: string;
  lastPublishedAt?: number | null;
  defaultGapMinutes?: number;
  now?: number;
}): {
  drafts: DraftPost[];
  gapMinutes: number;
  averageViews: number;
  summary: string;
} {
  const now = params.now ?? Date.now();
  const parsed = parseScheduleInstruction(params.instruction, params.defaultGapMinutes ?? 120);
  const averageViews = computeFeedAverageViews(params.posts);
  const effectiveBenchmarkViews = parsed.minTargetViews ?? averageViews;
  const postViewsLookup = new Map<string, number>();
  for (const post of params.posts) {
    if (typeof post.viewsCount === 'number' && Number.isFinite(post.viewsCount)) {
      postViewsLookup.set(post.id, post.viewsCount);
    }
  }

  const publishedDrafts = params.drafts.filter((d) => d.status === 'published');
  const pendingDrafts = params.drafts.filter((d) => d.status !== 'published');

  if (pendingDrafts.length === 0) {
    return {
      drafts: params.drafts,
      gapMinutes: parsed.gapMinutes,
      averageViews,
      summary: 'No pending drafts to schedule.',
    };
  }

  const getDraftViews = (d: DraftPost): number => {
    if (typeof d.sourceViewsCount === 'number' && Number.isFinite(d.sourceViewsCount)) {
      return d.sourceViewsCount;
    }
    if (d.sourcePostId && postViewsLookup.has(d.sourcePostId)) {
      return postViewsLookup.get(d.sourcePostId)!;
    }
    return 0;
  };

  // Sort logically: if view-based pacing is requested (and not overridden by strict FIFO),
  // place stories meeting benchmark views earlier while preserving chronological creation order.
  const orderedPending = [...pendingDrafts].sort((a, b) => {
    if (parsed.prioritizeByViews && !parsed.chronologicalFirst) {
      const aViews = getDraftViews(a);
      const bViews = getDraftViews(b);
      const aMeets = effectiveBenchmarkViews > 0 ? aViews >= effectiveBenchmarkViews : aViews > 0;
      const bMeets = effectiveBenchmarkViews > 0 ? bViews >= effectiveBenchmarkViews : bViews > 0;
      if (aMeets !== bMeets) {
        return aMeets ? -1 : 1;
      }
      if (aViews !== bViews) {
        return bViews - aViews;
      }
    }
    const orderA = typeof a.queueOrder === 'number' ? a.queueOrder : Number.MAX_SAFE_INTEGER;
    const orderB = typeof b.queueOrder === 'number' ? b.queueOrder : Number.MAX_SAFE_INTEGER;
    if (parsed.chronologicalFirst || orderA === orderB) {
      return a.updatedAt - b.updatedAt;
    }
    return orderA - orderB;
  });

  const gapMs = parsed.gapMinutes * 60_000;
  const lastPub =
    typeof params.lastPublishedAt === 'number' && Number.isFinite(params.lastPublishedAt)
      ? params.lastPublishedAt
      : 0;
  // First slot: either right after the pacing gap since last published post, or +gapMs from now
  // (using a small 1-minute floor so drafts don't instantly fire mid-edit unless gapMs is 1m).
  const minInitialLeadMs = Math.min(gapMs, 60_000);
  const firstSlotAt = Math.max(now + minInitialLeadMs, lastPub > 0 ? lastPub + gapMs : now + gapMs);

  let cursorTime = firstSlotAt;
  const scheduledPending: DraftPost[] = orderedPending.map((draft, index) => {
    const views = getDraftViews(draft);
    const gapLabel = formatGapLabel(parsed.gapMinutes);
    let slotTime = cursorTime;

    const belowBenchmark =
      parsed.prioritizeByViews &&
      effectiveBenchmarkViews > 0 &&
      views < effectiveBenchmarkViews;

    // Below-average-view stories are paced with an extra half-gap when view pacing is active
    if (index > 0) {
      const stepMs = belowBenchmark ? Math.round(gapMs * 1.5) : gapMs;
      slotTime = cursorTime + stepMs;
    }
    cursorTime = slotTime;

    const viewsNote =
      parsed.prioritizeByViews && effectiveBenchmarkViews > 0
        ? views >= effectiveBenchmarkViews
          ? ` · ${views} views (>= ${effectiveBenchmarkViews} avg)`
          : ` · ${views} views (< ${effectiveBenchmarkViews} avg, delayed)`
        : '';

    return {
      ...draft,
      status: 'scheduled',
      queueOrder: index + 1,
      scheduledFor: slotTime,
      pacingReason: `#${index + 1} · ${gapLabel}${viewsNote}`,
    };
  });

  const summary = `Scheduled ${scheduledPending.length} ${
    scheduledPending.length === 1 ? 'draft' : 'drafts'
  } (${formatGapLabel(parsed.gapMinutes)}${
    parsed.prioritizeByViews && effectiveBenchmarkViews > 0
      ? `, ${effectiveBenchmarkViews} avg-view benchmark`
      : ', logical queue order'
  }).`;

  return {
    drafts: [...scheduledPending, ...publishedDrafts],
    gapMinutes: parsed.gapMinutes,
    averageViews,
    summary,
  };
}

export function getDueScheduledDrafts(drafts: DraftPost[], now = Date.now()): DraftPost[] {
  return drafts
    .filter(
      (draft) =>
        draft.status === 'scheduled' &&
        !draft.publishedAt &&
        typeof draft.scheduledFor === 'number' &&
        Number.isFinite(draft.scheduledFor) &&
        draft.scheduledFor <= now &&
        Boolean(draft.amharicText.trim() || draft.sourceText.trim())
    )
    .sort((a, b) => {
      const orderA = typeof a.queueOrder === 'number' ? a.queueOrder : Number.MAX_SAFE_INTEGER;
      const orderB = typeof b.queueOrder === 'number' ? b.queueOrder : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return (a.scheduledFor ?? 0) - (b.scheduledFor ?? 0);
    });
}

export function guardAgentToolExecution(params: {
  requestedTool: 'draft_post' | 'schedule_draft' | 'publish_post';
  autonomousPostEnabled: boolean;
  hasTargetChannel: boolean;
}): {
  effectiveTool: 'draft_post' | 'schedule_draft' | 'publish_post';
  downgradedFromPublish: boolean;
  reason?: string;
} {
  if (params.requestedTool === 'publish_post') {
    if (!params.autonomousPostEnabled) {
      return {
        effectiveTool: 'draft_post',
        downgradedFromPublish: true,
        reason: 'Autonomous AI Post is disabled by admins, so post was kept in Drafts.',
      };
    }
    if (!params.hasTargetChannel) {
      return {
        effectiveTool: 'draft_post',
        downgradedFromPublish: true,
        reason: 'No destination Telegram channel is configured yet, so post was kept in Drafts.',
      };
    }
  }
  return {
    effectiveTool: params.requestedTool,
    downgradedFromPublish: false,
  };
}

export interface ZonedClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
  monthName: string;
}

export type EthiopianDayPeriod = 'ጠዋት' | 'ቀን' | 'ምሽት' | 'ሌሊት';

export function getZonedClockParts(
  utcMs: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): ZonedClockParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'long',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const numericMonthFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    month: '2-digit',
  });
  const dateObj = new Date(utcMs);
  const parts = formatter.formatToParts(dateObj);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const monthParts = numericMonthFmt.formatToParts(dateObj);
  const numericMonth = monthParts.find((p) => p.type === 'month')?.value ?? '1';
  const year = Number.parseInt(map.year ?? '2026', 10);
  const month = Number.parseInt(numericMonth, 10);
  const day = Number.parseInt(map.day ?? '1', 10);
  const rawHour = Number.parseInt(map.hour ?? '0', 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(map.minute ?? '0', 10);
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday: map.weekday ?? 'Monday',
    monthName: map.month ?? 'January',
  };
}

export function formatStandard12hTime(hour24: number, minute: number): string {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  const meridiem = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
}

/**
 * Converts 24-hour Africa/Addis_Ababa time into Ethiopian 12-hour local clock time
 * (6-hour offset: 6:00 AM EAT = 12:00 ጠዋት, 12:45 PM EAT = 6:45 ቀን, 6:00 PM EAT = 12:00 ምሽት, 12:00 AM EAT = 6:00 ሌሊት).
 */
export function formatEthiopianLocalClock(
  hour24: number,
  minute: number
): {
  hour: number;
  minute: number;
  period: EthiopianDayPeriod;
  formatted: string;
} {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  const rawEth = (h + 6) % 12;
  const ethHour = rawEth === 0 ? 12 : rawEth;
  let period: EthiopianDayPeriod;
  if (h >= 6 && h < 12) {
    period = 'ጠዋት';
  } else if (h >= 12 && h < 18) {
    period = 'ቀን';
  } else if (h >= 18) {
    period = 'ምሽት';
  } else {
    period = 'ሌሊት';
  }
  return {
    hour: ethHour,
    minute: m,
    period,
    formatted: `${ethHour}:${String(m).padStart(2, '0')} ${period}`,
  };
}

export function formatDualEatTime(
  utcMs: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): {
  standard12h: string;
  standard24h: string;
  ethiopianLocal: string;
  ethiopianPeriod: EthiopianDayPeriod;
  dualLabel: string;
  fullDateTimeLabel: string;
} {
  const parts = getZonedClockParts(utcMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const tzShort = timezone === 'Africa/Addis_Ababa' ? 'EAT' : timezone;
  const standard24h = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  const standard12h = formatStandard12hTime(parts.hour, parts.minute);
  const eth = formatEthiopianLocalClock(parts.hour, parts.minute);
  const dualLabel = `${standard12h} ${tzShort} (${eth.formatted})`;
  const fullDateTimeLabel = `${standard12h} ${tzShort} on ${parts.weekday}, ${parts.monthName} ${parts.day}, ${parts.year} (${eth.formatted} Ethiopian local clock)`;
  return {
    standard12h,
    standard24h,
    ethiopianLocal: eth.formatted,
    ethiopianPeriod: eth.period,
    dualLabel,
    fullDateTimeLabel,
  };
}

export function formatScheduledTimeLabel(
  scheduledFor: number,
  now = Date.now(),
  timezone = DEFAULT_WORKING_TIMEZONE
): string {
  const diffMs = scheduledFor - now;
  if (diffMs <= 60_000) {
    return 'Due now';
  }
  const diffMins = Math.round(diffMs / 60_000);
  const dual = formatDualEatTime(scheduledFor, timezone);
  if (diffMins < 60) {
    return `In ${diffMins}m · ${dual.dualLabel}`;
  }
  const diffHours = Math.floor(diffMins / 60);
  const remMins = diffMins % 60;
  const rel = remMins > 0 ? `${diffHours}h ${remMins}m` : `${diffHours}h`;
  return `In ${rel} · ${dual.dualLabel}`;
}
