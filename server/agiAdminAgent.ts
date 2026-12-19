import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AgiDaypart,
  AgiDecisionAction,
  AgiDecisionRecord,
  AgiReflectionCategory,
  AgiReflectionNote,
  AgiUrgency,
  DraftPost,
  NewsPost,
} from '../src/types.js';
import {
  AGI_ADMIN_TITLE,
  DEFAULT_FIRST_PUBLISH_HOUR,
  DEFAULT_SLEEP_CLOSING_WARN_MINUTE,
  DEFAULT_SLEEP_HARD_CLOSE_MINUTE,
  DEFAULT_SLEEP_WIND_DOWN_HOUR,
  DEFAULT_WORKING_END_HOUR,
  DEFAULT_WORKING_START_HOUR,
  DEFAULT_WORKING_TIMEZONE,
  computeFeedAverageViews,
  formatDualEatTime,
  formatEthiopianLocalClock,
  formatStandard12hTime,
  getZonedClockParts,
  type EthiopianDayPeriod,
} from '../src/utils/publishingLogic.js';
import { normalizeDraftDedupBody } from '../src/utils/workspaceSync.js';
import {
  computePublishFingerprint,
  normalizeClaimId,
} from './publishGuard.js';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildAgiAdminSystemInstruction,
} from './prompts.js';
import { runStructuredStage } from './providerRouter.js';
import {
  findFastDeterministicDuplicate,
  getCurrentWeekMemories,
  type StoryMemoryRecord,
} from './storyMemory.js';

export type AgiSleepPhase =
  | 'active'
  | 'wind_down'
  | 'closing_grace'
  | 'deep_sleep'
  | 'pre_dawn_prep';

export interface AgiSleepScheduleState {
  phase: AgiSleepPhase;
  allowChannelPost: boolean;
  allowLlmCalls: boolean;
  allowPrepOnly: boolean;
  isWindDownNotice: boolean;
  isClosingWarning: boolean;
  isMidnightClosed: boolean;
  requiresMorningGreetingFirst: boolean;
  nextWakeAtMs: number;
  nextFirstPostAtMs: number;
  hardCloseAtMs: number;
  workingHoursCount: number;
  noticeMessage: string;
}

export interface AgiTemporalContext {
  nowMs: number;
  timezone: string;
  utcIso: string;
  dateKey: string;
  weekday: string;
  monthName: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minutesSinceMidnight: number;
  formattedTime: string;
  formatted12hTime: string;
  ethiopianTime: string;
  ethiopianPeriod: EthiopianDayPeriod;
  dualTimeLabel: string;
  formattedDateTime: string;
  workingStartHour: number;
  workingEndHour: number;
  firstPublishHour: number;
  isWithinWorkingHours: boolean;
  currentDaypart: AgiDaypart;
  nextOpeningAtMs: number;
  windowEndAtMs: number;
  sleep: AgiSleepScheduleState;
}

export interface AgiCandidateItem {
  itemId: string;
  itemKind: 'post' | 'draft';
  rawId: string;
  sourcePostId?: string;
  sourceHandle: string;
  sourceName: string;
  postedAtMs: number;
  ageMinutes: number;
  viewsCount: number;
  amharicText: string;
  sourceText: string;
  editorialVerdict?: string;
  storyThreadId?: string;
  hasMedia: boolean;
}

export interface AgiPlannedDecision {
  itemId: string;
  itemKind: 'post' | 'draft';
  action: AgiDecisionAction;
  urgency: AgiUrgency;
  preferredDaypart: AgiDaypart;
  scheduledForMs: number | null;
  queueOrder: number;
  targetMemoryId?: string | null;
  targetTelegramMessageId?: number | null;
  replyToMessageId?: number | null;
  editedPostText?: string | null;
  reasoning: string;
}

export interface AgiDirectorResult {
  ok: boolean;
  adminTitle: string;
  temporal: AgiTemporalContext;
  publishedTodayCount: number;
  situationAnalysis: string;
  temporalAssessment: string;
  decisions: AgiPlannedDecision[];
  newReflection?: AgiReflectionNote | null;
  usedFallback: boolean;
  aiWarning?: GeminiPoolStatus;
}

function createAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getZonedDateParts(
  utcMs: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
  monthName: string;
} {
  return getZonedClockParts(utcMs, timezone);
}

/**
 * Converts a wall-clock date/time in the given IANA timezone into an exact UTC epoch ms.
 */
export function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): number {
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const zoned = getZonedDateParts(guessUtc, timezone);
  const zonedAsUtc = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, 0, 0);
  const offsetMs = zonedAsUtc - guessUtc;
  return guessUtc - offsetMs;
}

export function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function classifyDaypartForHour(
  hour: number,
  minute: number,
  workingStartHour: number,
  workingEndHour: number
): AgiDaypart {
  if (hour < workingStartHour || hour >= workingEndHour) {
    return 'off_hours';
  }
  if (hour < 11 || (hour === 11 && minute < 30)) {
    return 'morning';
  }
  if (hour < 14 || (hour === 14 && minute < 30)) {
    return 'lunch';
  }
  if (hour < 18) {
    return 'afternoon';
  }
  return 'tonight';
}

/**
 * Ethiopian human sleep/wake schedule (Africa/Addis_Ababa EAT; Ethiopian clock = EAT - 6h):
 * - 07:00 – 22:59 EAT (1:00 ጠዋት – 4:59 ምሽት): active publishing (Good Morning first at 07:00 EAT)
 * - 23:00 – 23:49 EAT (5:00 – 5:49 ምሽት): wind_down — 1-hour sleep notice, finalize today's news
 * - 23:50 – 23:59 EAT (5:50 – 5:59 ምሽት): closing_grace — 10-min warning, finish wrap-up only
 * - 00:00 – 00:09 EAT (6:00 – 6:09 ሌሊት): closing_grace — HARD NO-POST, finish closing settle until 00:10
 * - 00:10 – 05:59 EAT (6:10 – 11:59 ሌሊት): deep_sleep — CLOSED, hold queue, ZERO LLM calls
 * - 06:00 – 06:59 EAT (12:00 – 12:59 ጠዋት): pre_dawn_prep — wake before sunrise, deduplicate & order queue, NO channel posts until 07:00 EAT
 * Total active/prep working window: 06:00 -> 24:00 EAT = 18 hours.
 */
export function getSleepWakePhase(
  nowMs = Date.now(),
  options?: {
    timezone?: string;
    workingStartHour?: number;
    workingEndHour?: number;
    firstPublishHour?: number;
    morningGreetingSentDateKey?: string | null;
  }
): AgiSleepScheduleState {
  const timezone =
    typeof options?.timezone === 'string' && options.timezone.trim()
      ? options.timezone.trim()
      : DEFAULT_WORKING_TIMEZONE;
  const wakeHour = DEFAULT_WORKING_START_HOUR; // 06:00 EAT (12:00 ጠዋት)
  const workingStartHour =
    typeof options?.workingStartHour === 'number' &&
    Number.isFinite(options.workingStartHour) &&
    options.workingStartHour >= 0 &&
    options.workingStartHour <= 23
      ? Math.floor(options.workingStartHour)
      : DEFAULT_WORKING_START_HOUR;
  const rawFirstPost = options?.firstPublishHour ?? DEFAULT_FIRST_PUBLISH_HOUR;
  const firstPublishHour = Math.max(
    workingStartHour,
    typeof rawFirstPost === 'number' && Number.isFinite(rawFirstPost) && rawFirstPost >= 0 && rawFirstPost <= 23
      ? Math.floor(rawFirstPost)
      : DEFAULT_FIRST_PUBLISH_HOUR
  );
  const { year, month, day, hour, minute } = getZonedDateParts(nowMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const minsOfDay = hour * 60 + minute;

  const windDownStartMins = DEFAULT_SLEEP_WIND_DOWN_HOUR * 60; // 23:00 (5:00 ምሽት)
  const closingWarnMins = DEFAULT_SLEEP_WIND_DOWN_HOUR * 60 + DEFAULT_SLEEP_CLOSING_WARN_MINUTE; // 23:50 (5:50 ምሽት)
  const hardCloseMins = DEFAULT_SLEEP_HARD_CLOSE_MINUTE; // 00:10 (6:10 ሌሊት)
  const wakeMins = wakeHour * 60; // 06:00 (12:00 ጠዋት)
  const firstPostMins = firstPublishHour * 60; // 07:00 (1:00 ጠዋት)

  const nextDay = addCalendarDays(year, month, day, 1);
  const nextWakeAtMs =
    minsOfDay < wakeMins
      ? zonedWallClockToUtcMs(year, month, day, wakeHour, 0, timezone)
      : zonedWallClockToUtcMs(nextDay.year, nextDay.month, nextDay.day, wakeHour, 0, timezone);
  const nextFirstPostAtMs =
    minsOfDay < firstPostMins
      ? zonedWallClockToUtcMs(year, month, day, firstPublishHour, 0, timezone)
      : zonedWallClockToUtcMs(
          nextDay.year,
          nextDay.month,
          nextDay.day,
          firstPublishHour,
          0,
          timezone
        );
  const hardCloseAtMs =
    minsOfDay < hardCloseMins
      ? zonedWallClockToUtcMs(year, month, day, 0, DEFAULT_SLEEP_HARD_CLOSE_MINUTE, timezone)
      : zonedWallClockToUtcMs(
          nextDay.year,
          nextDay.month,
          nextDay.day,
          0,
          DEFAULT_SLEEP_HARD_CLOSE_MINUTE,
          timezone
        );

  const greetingSentToday = Boolean(
    options?.morningGreetingSentDateKey && options.morningGreetingSentDateKey === dateKey
  );
  const workingHoursCount = 24 - wakeHour; // 18 hours

  if (minsOfDay >= hardCloseMins && minsOfDay < wakeMins) {
    return {
      phase: 'deep_sleep',
      allowChannelPost: false,
      allowLlmCalls: false,
      allowPrepOnly: false,
      isWindDownNotice: false,
      isClosingWarning: false,
      isMidnightClosed: true,
      requiresMorningGreetingFirst: false,
      nextWakeAtMs,
      nextFirstPostAtMs,
      hardCloseAtMs,
      workingHoursCount,
      noticeMessage:
        'SLEEP CLOSED (6:10 ሌሊት – 12:00 ጠዋት / 00:10–06:00 EAT): people are sleeping. Queue held untouched; zero channel posts and zero LLM calls until wake-up at 12:00 ጠዋት (06:00 EAT).',
    };
  }

  if (minsOfDay >= wakeMins && minsOfDay < firstPostMins) {
    return {
      phase: 'pre_dawn_prep',
      allowChannelPost: false,
      allowLlmCalls: true,
      allowPrepOnly: true,
      isWindDownNotice: false,
      isClosingWarning: false,
      isMidnightClosed: true,
      requiresMorningGreetingFirst: !greetingSentToday,
      nextWakeAtMs,
      nextFirstPostAtMs,
      hardCloseAtMs,
      workingHoursCount,
      noticeMessage:
        'PRE-DAWN PREP HOUR (12:00 – 1:00 ጠዋት / 06:00–07:00 EAT): deduplicate and reorder overnight posts for the new day. DO NOT post to the channel yet — wait strictly until 1:00 ጠዋት (07:00 EAT), starting with the Good Morning greeting first.',
    };
  }

  if (minsOfDay >= 0 && minsOfDay < hardCloseMins) {
    return {
      phase: 'closing_grace',
      allowChannelPost: false,
      allowLlmCalls: true,
      allowPrepOnly: false,
      isWindDownNotice: false,
      isClosingWarning: true,
      isMidnightClosed: true,
      requiresMorningGreetingFirst: false,
      nextWakeAtMs,
      nextFirstPostAtMs,
      hardCloseAtMs,
      workingHoursCount,
      noticeMessage:
        'MIDNIGHT HARD STOP (6:00 – 6:10 ሌሊት / 00:00–00:10 EAT): NO channel posts allowed. Finish closing bookkeeping and hold remaining queue until 1:00 ጠዋት (07:00 EAT). Full LLM shutoff at 6:10 ሌሊት (00:10 EAT).',
    };
  }

  if (minsOfDay >= closingWarnMins) {
    return {
      phase: 'closing_grace',
      allowChannelPost: true,
      allowLlmCalls: true,
      allowPrepOnly: false,
      isWindDownNotice: false,
      isClosingWarning: true,
      isMidnightClosed: false,
      requiresMorningGreetingFirst: false,
      nextWakeAtMs,
      nextFirstPostAtMs,
      hardCloseAtMs,
      workingHoursCount,
      noticeMessage:
        'CLOSING WARNING (5:50 ምሽት / 23:50 EAT — 10 min until midnight): sleep time is reaching! Stop opening new queue slots, finalize wrap-up cleanly, hard no-post at 6:00 ሌሊት (00:00 EAT), and close completely at 6:10 ሌሊት (00:10 EAT).',
    };
  }

  if (minsOfDay >= windDownStartMins) {
    return {
      phase: 'wind_down',
      allowChannelPost: true,
      allowLlmCalls: true,
      allowPrepOnly: false,
      isWindDownNotice: true,
      isClosingWarning: false,
      isMidnightClosed: false,
      requiresMorningGreetingFirst: false,
      nextWakeAtMs,
      nextFirstPostAtMs,
      hardCloseAtMs,
      workingHoursCount,
      noticeMessage:
        'WIND-DOWN NOTICE (5:00 ምሽት / 23:00 EAT — 1 hour until sleep): sleep time is coming at midnight (6:00 ሌሊት / 00:00 EAT). Finalize today\'s remaining important news cleanly over this last hour; do not schedule past midnight.',
    };
  }

  return {
    phase: 'active',
    allowChannelPost: true,
    allowLlmCalls: true,
    allowPrepOnly: false,
    isWindDownNotice: false,
    isClosingWarning: false,
    isMidnightClosed: false,
    requiresMorningGreetingFirst: !greetingSentToday,
    nextWakeAtMs,
    nextFirstPostAtMs,
    hardCloseAtMs,
    workingHoursCount,
    noticeMessage: !greetingSentToday
      ? 'ACTIVE DAY (1:00 ጠዋት – 5:00 ምሽት / 07:00–23:00 EAT): today\'s Good Morning greeting is prioritized first at 1:00 ጠዋት (07:00 EAT), then continue with the prepared queue.'
      : 'ACTIVE DAY (1:00 ጠዋት – 5:00 ምሽት / 07:00–23:00 EAT): normal 18-hour operating schedule active.',
  };
}

export function getTemporalContext(
  nowMs = Date.now(),
  options?: {
    workingStartHour?: number;
    workingEndHour?: number;
    firstPublishHour?: number;
    timezone?: string;
    morningGreetingSentDateKey?: string | null;
  }
): AgiTemporalContext {
  const workingStartHour =
    typeof options?.workingStartHour === 'number' &&
    Number.isFinite(options.workingStartHour) &&
    options.workingStartHour >= 0 &&
    options.workingStartHour <= 23
      ? Math.floor(options.workingStartHour)
      : DEFAULT_WORKING_START_HOUR;
  const rawEnd = options?.workingEndHour ?? DEFAULT_WORKING_END_HOUR;
  const workingEndHour =
    typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd > workingStartHour && rawEnd <= 24
      ? Math.floor(rawEnd)
      : DEFAULT_WORKING_END_HOUR;
  const firstPublishHour = Math.max(
    workingStartHour,
    typeof options?.firstPublishHour === 'number' &&
      Number.isFinite(options.firstPublishHour) &&
      options.firstPublishHour >= 0 &&
      options.firstPublishHour <= 23
      ? Math.floor(options.firstPublishHour)
      : DEFAULT_FIRST_PUBLISH_HOUR
  );
  const timezone =
    typeof options?.timezone === 'string' && options.timezone.trim()
      ? options.timezone.trim()
      : DEFAULT_WORKING_TIMEZONE;

  const { year, month, day, hour, minute, weekday, monthName } = getZonedDateParts(nowMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const formattedTime = `${pad2(hour)}:${pad2(minute)}`;
  const dual = formatDualEatTime(nowMs, timezone);
  const sleep = getSleepWakePhase(nowMs, {
    timezone,
    workingStartHour,
    workingEndHour,
    firstPublishHour,
    morningGreetingSentDateKey: options?.morningGreetingSentDateKey,
  });
  const isWithinWorkingHours =
    hour >= firstPublishHour && hour < workingEndHour && sleep.allowChannelPost;
  const currentDaypart = isWithinWorkingHours
    ? classifyDaypartForHour(hour, minute, firstPublishHour, workingEndHour)
    : 'off_hours';

  const windowEndAtMs = zonedWallClockToUtcMs(
    year,
    month,
    day,
    workingEndHour,
    0,
    timezone
  );

  let nextOpeningAtMs = nowMs;
  if (!isWithinWorkingHours) {
    if (hour < firstPublishHour) {
      nextOpeningAtMs = zonedWallClockToUtcMs(
        year,
        month,
        day,
        firstPublishHour,
        0,
        timezone
      );
    } else {
      const nextDay = addCalendarDays(year, month, day, 1);
      nextOpeningAtMs = zonedWallClockToUtcMs(
        nextDay.year,
        nextDay.month,
        nextDay.day,
        firstPublishHour,
        0,
        timezone
      );
    }
  }

  return {
    nowMs,
    timezone,
    utcIso: new Date(nowMs).toISOString(),
    dateKey,
    weekday,
    monthName,
    year,
    month,
    day,
    hour,
    minute,
    minutesSinceMidnight: hour * 60 + minute,
    formattedTime,
    formatted12hTime: dual.standard12h,
    ethiopianTime: dual.ethiopianLocal,
    ethiopianPeriod: dual.ethiopianPeriod,
    dualTimeLabel: dual.dualLabel,
    formattedDateTime: dual.fullDateTimeLabel,
    workingStartHour,
    workingEndHour,
    firstPublishHour,
    isWithinWorkingHours,
    currentDaypart,
    nextOpeningAtMs,
    windowEndAtMs,
    sleep,
  };
}

export function formatTimeInTimezone(
  utcMs: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): string {
  const { year, month, day } = getZonedDateParts(utcMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dual = formatDualEatTime(utcMs, timezone);
  return `${year}-${pad2(month)}-${pad2(day)} ${dual.dualLabel}`;
}

const BREAKING_PATTERNS = [
  /🚨/u,
  /\bbreaking\b/i,
  /\bhere\s+we\s+go\b/i,
  /\bofficial\b/i,
  /\bexclusive\b/i,
  /ሰበር/,
  /ይፋ\s*ሆኗል/,
  /በይፋ\s*ተፈርሟል|በይፋ\s*አስታውቋል/,
  /\bstarting\s*xi\b|\bteam\s*news\b|\blineup\b/i,
  /\bfull[\s-]?time\b|\bmatch\s*report\b/i,
  /ቀይ\s*ካርድ|\bsacked\b|\bmedical\s+(?:completed|booked|underway)\b/i,
];

const HIGH_PRIORITY_PATTERNS = [
  /fabrizio\s*romano|david\s*ornstein|the\s*athletic|sky\s*sports?/i,
  /ፋብሪዝዮ\s*ሮማኖ|ዴቪድ\s*ኦርንስታይን|ኦርኔስቴን|ዘ\s*አትሌቲክ|ስካይ\s*ስፖርት/,
  /\| 🎖/,
  /አረጋግጦታል/,
];

const LUNCH_AFFINITY_PATTERNS = [
  /tactical|analysis|breakdown|glazer|ineos|ratcliffe|ownership|board|director|finance/i,
  /ተባባሪ\s*ባለቤት|ግሌዘር|ስፖርት\s*ዳይሬክተር|ትንታኔ|ገበያ/,
];

const TONIGHT_AFFINITY_PATTERNS = [
  /🐐|😭|🔥/u,
  /🗣️|🎙/u,
  /ካራገር|ጋሪ\s*ኔቪል|ሮይ\s*ኪን|carragher|neville|keane|rooney|ronaldo|fernandes/i,
  /ባሎን\s*ዶር|ballon\s*d'?or|anniversary|record|milestone/i,
  /\bwin\b|\bdefeat\b|\bcomeback\b|ድል|ሽንፈት|ካምባክ/,
];

export const MAX_CANDIDATE_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_CANDIDATE_POOL_SIZE = 200;

export function isFreshForTodayPublishing(
  postedAtMs: number,
  nowMs: number,
  timezone = DEFAULT_WORKING_TIMEZONE
): {
  fresh: boolean;
  reason?: 'older_than_24h' | 'previous_day';
  ageHours: number;
  postDateKey: string;
  todayDateKey: string;
} {
  const safePosted = Number.isFinite(postedAtMs) && postedAtMs > 0 ? postedAtMs : nowMs;
  const ageMs = nowMs - safePosted;
  const ageHours = Math.max(0, Math.round((ageMs / 3_600_000) * 10) / 10);
  const postClock = getZonedClockParts(safePosted, timezone);
  const todayClock = getZonedClockParts(nowMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const postDateKey = `${postClock.year}-${pad2(postClock.month)}-${pad2(postClock.day)}`;
  const todayDateKey = `${todayClock.year}-${pad2(todayClock.month)}-${pad2(todayClock.day)}`;

  if (ageMs >= MAX_CANDIDATE_AGE_MS) {
    return {
      fresh: false,
      reason: 'older_than_24h',
      ageHours,
      postDateKey,
      todayDateKey,
    };
  }
  if (postDateKey < todayDateKey) {
    return {
      fresh: false,
      reason: 'previous_day',
      ageHours,
      postDateKey,
      todayDateKey,
    };
  }
  return {
    fresh: true,
    ageHours,
    postDateKey,
    todayDateKey,
  };
}

const EXPIRY_PREMATCH_PATTERNS = [
  /predicted\s*(?:lineup|xi)|expected\s*xi|kickoff\s*(?:is|in)\s*(?:tonight|today|soon)/i,
  /starting\s*xi|matchday\s*squad|line[\s-]?up|squad\s+(?:for|vs|against|announced)/i,
  /የሚገመተው\s*አሰላለፍ|ዛሬ\s*ምሽት\s*የሚደረገው\s*ጨዋታ/,
  /ስብስብ|አሰላለፍ|ለሚደረገው\s*ጨዋታ/,
];

export function classifyStoryUrgencyAndDaypart(params: {
  amharicText: string;
  sourceText: string;
  editorialVerdict?: string;
  viewsCount: number;
  averageViews: number;
  ageMinutes: number;
  postedAtMs?: number;
  temporal: AgiTemporalContext;
}): {
  urgency: AgiUrgency;
  preferredDaypart: AgiDaypart;
  staleExpired: boolean;
} {
  const combined = `${params.sourceText}\n${params.amharicText}`;
  const isVeryFresh = params.ageMinutes <= 180;
  const isBreakingText = BREAKING_PATTERNS.some((re) => re.test(combined));
  const isStalePrematch =
    params.ageMinutes > 12 * 60 && EXPIRY_PREMATCH_PATTERNS.some((re) => re.test(combined));
  const isNotToday =
    typeof params.postedAtMs === 'number' &&
    params.postedAtMs > 0 &&
    !isFreshForTodayPublishing(params.postedAtMs, params.temporal.nowMs, params.temporal.timezone)
      .fresh;

  // Hard today / last-24-hours freshness gate (no yesterday posts, no 2-day-old lineups!)
  if (isNotToday || isStalePrematch || params.ageMinutes >= 24 * 60) {
    return {
      urgency: 'low',
      preferredDaypart: 'off_hours',
      staleExpired: true,
    };
  }

  if (isBreakingText && params.ageMinutes <= 360) {
    return {
      urgency: 'breaking',
      preferredDaypart: params.temporal.isWithinWorkingHours ? 'now' : 'next_opening',
      staleExpired: false,
    };
  }

  const isHighTier =
    HIGH_PRIORITY_PATTERNS.some((re) => re.test(combined)) ||
    params.editorialVerdict === 'confirm_with_new_detail' ||
    (params.averageViews > 0 && params.viewsCount >= params.averageViews && isVeryFresh);

  const lunchMatch = LUNCH_AFFINITY_PATTERNS.some((re) => re.test(combined));
  const tonightMatch = TONIGHT_AFFINITY_PATTERNS.some((re) => re.test(combined));

  let preferredDaypart: AgiDaypart;
  if (!params.temporal.isWithinWorkingHours) {
    preferredDaypart = 'next_opening';
  } else if (lunchMatch && params.temporal.hour < 14) {
    preferredDaypart = 'lunch';
  } else if (tonightMatch) {
    preferredDaypart = params.temporal.hour >= 18 ? 'tonight' : 'tonight';
  } else if (params.temporal.currentDaypart === 'morning') {
    preferredDaypart = isHighTier ? 'morning' : 'lunch';
  } else if (params.temporal.currentDaypart === 'lunch') {
    preferredDaypart = isHighTier ? 'lunch' : 'afternoon';
  } else if (params.temporal.currentDaypart === 'afternoon') {
    preferredDaypart = isHighTier ? 'afternoon' : 'tonight';
  } else {
    preferredDaypart = 'tonight';
  }

  return {
    urgency: isHighTier ? 'high' : 'normal',
    preferredDaypart,
    staleExpired: false,
  };
}

/**
 * Computes the anchor UTC ms for a preferred daypart relative to current EAT temporal context,
 * strictly enforcing working hours [workingStartHour, workingEndHour).
 */
export function resolveDaypartAnchorMs(
  preferredDaypart: AgiDaypart,
  temporal: AgiTemporalContext,
  minSlotMs: number
): number {
  const { year, month, day, workingStartHour, workingEndHour, timezone } = temporal;

  const daypartTargets: Record<AgiDaypart, { hour: number; minute: number }> = {
    now: { hour: temporal.hour, minute: temporal.minute },
    morning: { hour: Math.max(workingStartHour, 8), minute: 0 },
    lunch: { hour: Math.max(workingStartHour, 12), minute: 0 },
    afternoon: { hour: Math.max(workingStartHour, 15), minute: 30 },
    tonight: { hour: Math.max(workingStartHour, 19), minute: 30 },
    next_opening: { hour: workingStartHour, minute: 15 },
    off_hours: { hour: workingStartHour, minute: 15 },
  };

  const target = daypartTargets[preferredDaypart] ?? { hour: workingStartHour, minute: 15 };
  let candidateMs = zonedWallClockToUtcMs(
    year,
    month,
    day,
    Math.min(target.hour, workingEndHour - 1),
    target.minute,
    timezone
  );

  candidateMs = Math.max(candidateMs, minSlotMs);
  return clampIntoWorkingWindow(candidateMs, temporal);
}

/**
 * Ensures any scheduled timestamp falls strictly inside [firstPublishHour, workingEndHour)
 * (07:00 EAT / 1:00 ጠዋት – 00:00 EAT / 6:00 ሌሊት by default), rolling cleanly to the next
 * morning opening slot (right after the Good Morning greeting) if past midnight/close.
 */
export function clampIntoWorkingWindow(
  utcMs: number,
  temporal: Pick<AgiTemporalContext, 'workingStartHour' | 'workingEndHour' | 'timezone'> & {
    firstPublishHour?: number;
  }
): number {
  const openHour = Math.max(
    temporal.workingStartHour,
    temporal.firstPublishHour ?? DEFAULT_FIRST_PUBLISH_HOUR
  );
  const { year, month, day, hour } = getZonedDateParts(utcMs, temporal.timezone);
  if (hour < openHour) {
    return zonedWallClockToUtcMs(year, month, day, openHour, 10, temporal.timezone);
  }
  if (hour >= temporal.workingEndHour) {
    const nextDay = addCalendarDays(year, month, day, 1);
    return zonedWallClockToUtcMs(
      nextDay.year,
      nextDay.month,
      nextDay.day,
      openHour,
      10,
      temporal.timezone
    );
  }
  return utcMs;
}

export function countPublishedTodayInTimezone(params: {
  drafts: DraftPost[];
  memories: StoryMemoryRecord[];
  temporal: AgiTemporalContext;
}): {
  count: number;
  recentSummaries: string[];
  latestPublishedAtMs: number | null;
} {
  const seenKeys = new Set<string>();
  const items: Array<{ at: number; text: string }> = [];

  for (const draft of params.drafts) {
    if (draft.status === 'published' && draft.publishedAt) {
      const parts = getZonedDateParts(draft.publishedAt, params.temporal.timezone);
      const dk = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      if (dk === params.temporal.dateKey) {
        const key = normalizeDraftDedupBody(draft.amharicText || draft.sourceText).slice(0, 80);
        if (key && seenKeys.has(key)) continue;
        if (key) seenKeys.add(key);
        items.push({
          at: draft.publishedAt,
          text: (draft.amharicText || draft.sourceText).split('\n')[0].slice(0, 120),
        });
      }
    }
  }

  for (const mem of params.memories) {
    if (!mem.publishedToChannel) continue;
    const parts = getZonedDateParts(mem.createdAt, params.temporal.timezone);
    const dk = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    if (dk === params.temporal.dateKey) {
      const key = normalizeDraftDedupBody(mem.amharicText || mem.originalText).slice(0, 80);
      if (key && seenKeys.has(key)) continue;
      if (key) seenKeys.add(key);
      items.push({
        at: mem.createdAt,
        text: (mem.summary || mem.amharicText).slice(0, 120),
      });
    }
  }

  items.sort((a, b) => b.at - a.at);
  return {
    count: items.length,
    recentSummaries: items.slice(0, 10).map((it) => `[${formatTimeInTimezone(it.at, params.temporal.timezone)}] ${it.text}`),
    latestPublishedAtMs: items[0]?.at ?? null,
  };
}

export function buildCandidatePool(params: {
  posts: NewsPost[];
  drafts: DraftPost[];
  nowMs: number;
  publishedIds?: Set<string>;
  publishedFingerprints?: Set<string>;
  timezone?: string;
  maxCandidates?: number;
}): AgiCandidateItem[] {
  const candidates: AgiCandidateItem[] = [];
  const draftSourceIds = new Set<string>();
  const draftBodyKeys = new Set<string>();
  const pubIds = params.publishedIds;
  const pubFps = params.publishedFingerprints;
  const timezone = params.timezone || DEFAULT_WORKING_TIMEZONE;
  const maxCandidates = Math.max(1, params.maxCandidates ?? MAX_CANDIDATE_POOL_SIZE);
  const postById = new Map(params.posts.map((p) => [p.id, p]));

  const isAlreadyPublishedEntry = (
    ids: Array<string | null | undefined>,
    text: string,
    mediaItems?: NewsPost['mediaItems']
  ): boolean => {
    if (pubIds && pubIds.size > 0) {
      for (const rawId of ids) {
        const clean = rawId ? rawId.trim().replace(/^(?:post|draft):/i, '').toLowerCase() : '';
        if (clean && pubIds.has(clean)) return true;
        const canon = normalizeClaimId(rawId);
        if (canon && pubIds.has(canon)) return true;
      }
    }
    if (pubFps && pubFps.size > 0) {
      const fp = computePublishFingerprint(text, mediaItems);
      if (fp && pubFps.has(fp)) return true;
    }
    return false;
  };

  for (const draft of params.drafts) {
    if (draft.sourcePostId) draftSourceIds.add(draft.sourcePostId);
    const bodyKey = normalizeDraftDedupBody(draft.amharicText || draft.sourceText || '');
    if (bodyKey.length >= 24) draftBodyKeys.add(bodyKey);

    if (draft.status === 'published') continue;
    // Already committed to a future slot: the scheduler will deliver it. Re-
    // verifying it every cycle starves fresh posts from the small per-pass
    // verification budget, so only surface it again once its slot is due.
    if (
      draft.status === 'scheduled' &&
      typeof draft.scheduledFor === 'number' &&
      draft.scheduledFor > params.nowMs
    ) {
      continue;
    }
    const body = draft.amharicText.trim() || draft.sourceText.trim();
    if (!body) continue;
    if (isAlreadyPublishedEntry([draft.id, draft.sourcePostId], body, draft.mediaItems)) {
      continue;
    }

    const linkedSource = draft.sourcePostId ? postById.get(draft.sourcePostId) : undefined;
    const postedAtMs = linkedSource?.postedAtMs || draft.updatedAt || params.nowMs;
    if (!isFreshForTodayPublishing(postedAtMs, params.nowMs, timezone).fresh) {
      continue;
    }

    candidates.push({
      itemId: `draft:${draft.id}`,
      itemKind: 'draft',
      rawId: draft.id,
      sourcePostId: draft.sourcePostId,
      sourceHandle: draft.sourceHandle || '@united_editor',
      sourceName: draft.sourceName || 'Draft',
      postedAtMs,
      ageMinutes: Math.max(0, Math.round((params.nowMs - postedAtMs) / 60_000)),
      viewsCount: draft.sourceViewsCount ?? 0,
      amharicText: draft.amharicText.trim(),
      sourceText: draft.sourceText.trim(),
      editorialVerdict: draft.editorialVerdict,
      storyThreadId: draft.storyThreadId,
      hasMedia: draft.mediaItems.length > 0,
    });
  }

  for (const post of params.posts) {
    if (post.publishedToChannelAt || post.rawPulled) continue;
    const amharic = post.amharicText.trim();
    if (!amharic) continue;
    if (draftSourceIds.has(post.id)) continue;
    const bodyKey = normalizeDraftDedupBody(amharic || post.originalText || '');
    if (bodyKey.length >= 24 && draftBodyKeys.has(bodyKey)) continue;
    if (isAlreadyPublishedEntry([post.id], amharic || post.originalText, post.mediaItems)) {
      continue;
    }

    const postedAtMs = post.postedAtMs || params.nowMs;
    if (!isFreshForTodayPublishing(postedAtMs, params.nowMs, timezone).fresh) {
      continue;
    }

    candidates.push({
      itemId: `post:${post.id}`,
      itemKind: 'post',
      rawId: post.id,
      sourcePostId: post.id,
      sourceHandle: post.sourceHandle || '@source',
      sourceName: post.sourceName || 'Channel',
      postedAtMs,
      ageMinutes: Math.max(0, Math.round((params.nowMs - postedAtMs) / 60_000)),
      viewsCount: post.viewsCount ?? 0,
      amharicText: amharic,
      sourceText: post.originalText.trim(),
      editorialVerdict: post.editorialVerdict,
      storyThreadId: post.storyThreadId,
      hasMedia: (post.mediaItems?.length ?? 0) > 0,
    });
  }

  // Always keep latest 200 fresh today posts sorted newest-first on top
  return candidates
    .sort((a, b) => b.postedAtMs - a.postedAtMs || a.itemId.localeCompare(b.itemId))
    .slice(0, maxCandidates);
}

export function checkCandidateAgainst7DayMemory(params: {
  candidate: AgiCandidateItem;
  weekMemories: StoryMemoryRecord[];
  publishedDrafts: DraftPost[];
  seenBodiesInBatch: Set<string>;
}): { duplicate: boolean; reason: string } {
  const bodyKey = normalizeDraftDedupBody(
    params.candidate.amharicText || params.candidate.sourceText
  );
  if (bodyKey.length >= 24 && params.seenBodiesInBatch.has(bodyKey)) {
    return {
      duplicate: true,
      reason: 'Duplicate of a higher-priority dispatch already selected in this cycle.',
    };
  }

  for (const pub of params.publishedDrafts) {
    if (params.candidate.sourcePostId && pub.sourcePostId === params.candidate.sourcePostId) {
      return {
        duplicate: true,
        reason: 'Already published to Telegram from Drafts.',
      };
    }
    const pubKey = normalizeDraftDedupBody(pub.amharicText || pub.sourceText);
    if (bodyKey.length >= 24 && pubKey === bodyKey) {
      return {
        duplicate: true,
        reason: 'Exact same Amharic dispatch already published to Telegram.',
      };
    }
  }

  const publishedMemories = params.weekMemories.filter((m) => m.publishedToChannel !== false);
  const fastDup = findFastDeterministicDuplicate({
    originalText: params.candidate.sourceText || params.candidate.amharicText,
    amharicText: params.candidate.amharicText,
    channelHandle: params.candidate.sourceHandle,
    postId: params.candidate.sourcePostId,
    excludeIds: [params.candidate.rawId, params.candidate.sourcePostId].filter(
      (id): id is string => Boolean(id)
    ),
    weekMemories: publishedMemories,
  });

  if (fastDup) {
    return {
      duplicate: true,
      reason: `7-day memory block: ${fastDup.reason}`,
    };
  }

  return { duplicate: false, reason: '' };
}

export function planAgiDecisionsDeterministically(params: {
  candidates: AgiCandidateItem[];
  publishedDrafts: DraftPost[];
  weekMemories: StoryMemoryRecord[];
  temporal: AgiTemporalContext;
  lastPublishedAt: number | null;
  defaultGapMinutes: number;
  averageViews: number;
  autonomousPostEnabled: boolean;
}): {
  decisions: AgiPlannedDecision[];
  situationAnalysis: string;
  temporalAssessment: string;
} {
  const { temporal } = params;
  const gapMinutes = Math.max(3, Math.min(480, Math.round(params.defaultGapMinutes || 15)));
  const gapMs = gapMinutes * 60_000;
  const minBreakingGapMs = 10 * 60_000;

  const seenBodies = new Set<string>();
  const rejected: AgiPlannedDecision[] = [];
  const scored: Array<{
    candidate: AgiCandidateItem;
    urgency: AgiUrgency;
    preferredDaypart: AgiDaypart;
    priorityScore: number;
  }> = [];

  for (const cand of params.candidates) {
    const dupCheck = checkCandidateAgainst7DayMemory({
      candidate: cand,
      weekMemories: params.weekMemories,
      publishedDrafts: params.publishedDrafts,
      seenBodiesInBatch: seenBodies,
    });
    if (dupCheck.duplicate) {
      rejected.push({
        itemId: cand.itemId,
        itemKind: cand.itemKind,
        action: 'skip_reject',
        urgency: 'low',
        preferredDaypart: 'off_hours',
        scheduledForMs: null,
        queueOrder: 0,
        reasoning: dupCheck.reason,
      });
      continue;
    }

    const bodyKey = normalizeDraftDedupBody(cand.amharicText || cand.sourceText);
    if (bodyKey.length >= 24) seenBodies.add(bodyKey);

    const triaged = classifyStoryUrgencyAndDaypart({
      amharicText: cand.amharicText,
      sourceText: cand.sourceText,
      editorialVerdict: cand.editorialVerdict,
      viewsCount: cand.viewsCount,
      averageViews: params.averageViews,
      ageMinutes: cand.ageMinutes,
      postedAtMs: cand.postedAtMs,
      temporal,
    });

    if (triaged.staleExpired) {
      rejected.push({
        itemId: cand.itemId,
        itemKind: cand.itemKind,
        action: 'skip_reject',
        urgency: 'low',
        preferredDaypart: 'off_hours',
        scheduledForMs: null,
        queueOrder: 0,
        reasoning: `Yesterday's or expired story (${Math.round(cand.ageMinutes / 60)}h old) — only today's news within the last 24 hours is eligible; kept in 7-day memory to prevent repeats.`,
      });
      continue;
    }

    const urgencyRank =
      triaged.urgency === 'breaking'
        ? 400
        : triaged.urgency === 'high'
          ? 250
          : triaged.urgency === 'normal'
            ? 120
            : 40;
    const viewsBoost =
      params.averageViews > 0
        ? Math.min(60, Math.round((cand.viewsCount / Math.max(1, params.averageViews)) * 30))
        : Math.min(30, Math.round(cand.viewsCount / 50));
    const freshnessBoost = Math.max(0, 40 - Math.floor(cand.ageMinutes / 30));
    const breakingFirstBoost = triaged.urgency === 'breaking' ? 100 : 0;

    scored.push({
      candidate: cand,
      urgency: triaged.urgency,
      preferredDaypart: triaged.preferredDaypart,
      priorityScore: urgencyRank + viewsBoost + freshnessBoost + breakingFirstBoost,
    });
  }

  const daypartRank = (dp: AgiDaypart): number => {
    switch (dp) {
      case 'now':
        return 0;
      case 'morning':
        return 1;
      case 'lunch':
        return 2;
      case 'afternoon':
        return 3;
      case 'tonight':
        return 4;
      case 'next_opening':
        return 5;
      case 'off_hours':
      default:
        return 6;
    }
  };

  scored.sort(
    (a, b) =>
      b.priorityScore - a.priorityScore ||
      b.candidate.postedAtMs - a.candidate.postedAtMs
  );

  const lastPub = params.lastPublishedAt ?? 0;
  const minutesSinceLast = lastPub > 0 ? Math.max(0, Math.round((temporal.nowMs - lastPub) / 60_000)) : null;
  let postNowItem: (typeof scored)[number] | null = null;

  if (temporal.isWithinWorkingHours) {
    for (const item of scored) {
      const canPostNow =
        (item.urgency === 'breaking' && (lastPub === 0 || temporal.nowMs - lastPub >= minBreakingGapMs)) ||
        (item.urgency === 'high' && (lastPub === 0 || temporal.nowMs - lastPub >= gapMs));
      if (canPostNow) {
        postNowItem = item;
        break;
      }
    }
  }

  const remainingForSchedule = scored
    .filter((item) => item !== postNowItem)
    .sort(
      (a, b) =>
        daypartRank(a.preferredDaypart) - daypartRank(b.preferredDaypart) ||
        b.priorityScore - a.priorityScore ||
        b.candidate.postedAtMs - a.candidate.postedAtMs
    );

  let nextSlotCursor = temporal.isWithinWorkingHours
    ? Math.max(
        temporal.nowMs + 5 * 60_000,
        lastPub > 0 ? lastPub + gapMs : temporal.nowMs + 10 * 60_000
      )
    : temporal.nextOpeningAtMs;

  const activeDecisions: AgiPlannedDecision[] = [];

  if (postNowItem) {
    nextSlotCursor = Math.max(nextSlotCursor, temporal.nowMs + gapMs);
    activeDecisions.push({
      itemId: postNowItem.candidate.itemId,
      itemKind: postNowItem.candidate.itemKind,
      action: 'post_now',
      urgency: postNowItem.urgency,
      preferredDaypart: 'now',
      scheduledForMs: null,
      queueOrder: 0,
      reasoning:
        postNowItem.urgency === 'breaking'
          ? `Breaking football update (${postNowItem.candidate.ageMinutes}m old) inside working hours (${temporal.dualTimeLabel}) — sending immediately.`
          : `High-priority story ready at ${temporal.dualTimeLabel} with clear cadence gap (${minutesSinceLast ?? 'no recent'}m since last post) — sending live now.`,
    });
  }

  let queueRank = 0;

  for (const item of remainingForSchedule) {
    const { candidate, urgency, preferredDaypart } = item;
    queueRank += 1;
    const startDual = `${formatStandard12hTime(temporal.workingStartHour, 0)} EAT (${formatEthiopianLocalClock(temporal.workingStartHour, 0).formatted})`;

    if (!temporal.isWithinWorkingHours) {
      const slotMs = clampIntoWorkingWindow(nextSlotCursor, temporal);
      const slotDual = formatDualEatTime(slotMs, temporal.timezone);
      nextSlotCursor = slotMs + gapMs;
      const holdReason =
        temporal.sleep.phase === 'pre_dawn_prep'
          ? `Pre-dawn prep hour (${temporal.dualTimeLabel}). Deduped & ordered #${queueRank} for ${slotDual.dualLabel} — waits strictly for 1:00 ጠዋት (07:00 EAT) Good Morning greeting first.`
          : `Sleep/closed hours (${temporal.dualTimeLabel}, posts strictly ${startDual}–12:00 AM EAT / 6:00 ሌሊት). Holding #${queueRank} cleanly for ${slotDual.dualLabel}.`;
      activeDecisions.push({
        itemId: candidate.itemId,
        itemKind: candidate.itemKind,
        action: 'hold_for_window',
        urgency,
        preferredDaypart: 'next_opening',
        scheduledForMs: slotMs,
        queueOrder: queueRank,
        reasoning: holdReason,
      });
      continue;
    }

    const daypartAnchor = resolveDaypartAnchorMs(preferredDaypart, temporal, nextSlotCursor);
    const slotMs = clampIntoWorkingWindow(Math.max(nextSlotCursor, daypartAnchor), temporal);
    const slotDual = formatDualEatTime(slotMs, temporal.timezone);
    nextSlotCursor = slotMs + (urgency === 'high' ? Math.round(gapMs * 0.75) : gapMs);

    activeDecisions.push({
      itemId: candidate.itemId,
      itemKind: candidate.itemKind,
      action: 'schedule_slot',
      urgency,
      preferredDaypart,
      scheduledForMs: slotMs,
      queueOrder: queueRank,
      reasoning: `Placed #${queueRank} in ${preferredDaypart} slot at ${slotDual.dualLabel} preserving coherent ${gapMinutes}m channel pacing.`,
    });
  }

  const startDualLabel = `${formatStandard12hTime(temporal.firstPublishHour, 0)} EAT / ${formatEthiopianLocalClock(temporal.firstPublishHour, 0).formatted}`;
  const todayStatus = temporal.isWithinWorkingHours
    ? temporal.sleep.phase === 'wind_down'
      ? `Wind-down notice (${temporal.dualTimeLabel} — finalize today's news before 6:00 ሌሊት / 00:00 EAT)`
      : temporal.sleep.phase === 'closing_grace'
        ? `Closing warning (${temporal.dualTimeLabel} — stop new posts by 6:00 ሌሊት / 00:00 EAT, close at 6:10 ሌሊት / 00:10 EAT)`
        : `Active ${temporal.currentDaypart} window (${startDualLabel} – 12:00 AM / 6:00 ሌሊት)`
    : temporal.sleep.phase === 'pre_dawn_prep'
      ? `Pre-dawn prep hour (${temporal.dualTimeLabel}; deduplicating & ordering for ${startDualLabel} Good Morning opening)`
      : `Sleep closed (${temporal.dualTimeLabel}; zero posts until ${startDualLabel})`;

  return {
    decisions: [...activeDecisions, ...rejected],
    situationAnalysis: `${AGI_ADMIN_TITLE} reviewed ${params.candidates.length} candidate(s) (${activeDecisions.length} active, ${rejected.length} suppressed) with ${params.autonomousPostEnabled ? 'Autonomous Live ON' : 'Safe Schedule Mode'} · Phase: ${temporal.sleep.phase}.`,
    temporalAssessment: `${temporal.formattedDateTime} · ${todayStatus}${minutesSinceLast !== null ? ` · Last sent ${minutesSinceLast}m ago` : ' · Channel ready for dispatch'}.`,
  };
}

const VALID_REFLECTION_CATEGORIES = new Set<AgiReflectionCategory>([
  'thread_coherence',
  'merge_edit',
  'source_pattern',
  'timing_cadence',
  'voice_quality',
  'dedup_memory',
]);

const MAX_AGI_REFLECTIONS = 40;

export function sanitizeAgiReflectionNote(
  raw: unknown,
  nowMs = Date.now()
): AgiReflectionNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const lesson = typeof obj.lesson === 'string' ? obj.lesson.replace(/\s+/g, ' ').trim() : '';
  if (lesson.length < 16) return null;
  const category =
    typeof obj.category === 'string' &&
    VALID_REFLECTION_CATEGORIES.has(obj.category as AgiReflectionCategory)
      ? (obj.category as AgiReflectionCategory)
      : 'thread_coherence';
  const evidence =
    typeof obj.evidence === 'string' ? obj.evidence.replace(/\s+/g, ' ').trim().slice(0, 180) : '';
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `ref-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    category,
    lesson: lesson.slice(0, 220),
    evidence,
    createdAt:
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : nowMs,
  };
}

export function upsertAgiReflectionNotes(
  existing: ReadonlyArray<AgiReflectionNote>,
  incoming: AgiReflectionNote | null | undefined,
  maxItems = MAX_AGI_REFLECTIONS
): AgiReflectionNote[] {
  if (!incoming) return [...existing].slice(0, maxItems);
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const incomingKey = norm(incoming.lesson);
  const filtered = existing.filter((note) => norm(note.lesson) !== incomingKey);
  return [incoming, ...filtered].slice(0, maxItems);
}

interface DirectorRawAiResult {
  situationAnalysis?: string;
  temporalAssessment?: string;
  decisions?: Array<{
    itemId?: string;
    action?: string;
    urgency?: string;
    preferredDaypart?: string;
    scheduledOffsetMinutes?: number;
    queueOrder?: number;
    targetMemoryId?: string | null;
    targetTelegramMessageId?: number | null;
    replyToMessageId?: number | null;
    editedPostText?: string | null;
    reasoning?: string;
  }>;
  newReflection?: {
    category?: string;
    lesson?: string;
    evidence?: string;
  } | null;
}

interface DirectorMergedResult {
  situationAnalysis: string;
  temporalAssessment: string;
  decisions: AgiPlannedDecision[];
  newReflection?: AgiReflectionNote | null;
}

/**
 * Shared validation/merge for AI director output — used by both the Gemini path
 * and the NVIDIA path so neither can inject invalid actions, hallucinated Telegram
 * message IDs, or burst scheduling.
 */
export function mergeDirectorAiResult(params: {
  raw: DirectorRawAiResult;
  deterministicPlan: DirectorMergedResult;
  temporal: AgiTemporalContext;
  nowMs: number;
  weekMemories?: ReadonlyArray<StoryMemoryRecord>;
  targetChannel?: string;
}): DirectorMergedResult {
  const { raw: parsed, deterministicPlan, temporal, nowMs } = params;
  const validActions = new Set<AgiDecisionAction>([
    'post_now',
    'reply_continue',
    'edit_existing',
    'schedule_slot',
    'hold_for_window',
    'skip_reject',
  ]);
  const validUrgencies = new Set<AgiUrgency>(['breaking', 'high', 'normal', 'low']);
  const validDayparts = new Set<AgiDaypart>([
    'now',
    'morning',
    'lunch',
    'afternoon',
    'tonight',
    'next_opening',
    'off_hours',
  ]);

  // Grounded lookup of real published Telegram message IDs so the LLM can NEVER invent an ID.
  const publishedMsgByMemoryId = new Map<string, number>();
  const validPublishedMsgIds = new Set<number>();
  for (const mem of params.weekMemories ?? []) {
    const msgId = mem.originalPostRef?.publishedTelegramMessageId;
    if (
      mem.publishedToChannel !== false &&
      typeof msgId === 'number' &&
      Number.isInteger(msgId) &&
      msgId > 0
    ) {
      publishedMsgByMemoryId.set(mem.id, msgId);
      validPublishedMsgIds.add(msgId);
    }
  }

  const aiById = new Map<string, NonNullable<DirectorRawAiResult['decisions']>[number]>();
  for (const d of parsed.decisions ?? []) {
    if (d && typeof d.itemId === 'string' && d.itemId.trim()) {
      aiById.set(d.itemId.trim(), d);
    }
  }

  let postNowUsed = false;
  let replyContinueImmediateUsed = false;
  let lastScheduledSlotMs = nowMs;
  const minSlotGapMs = 20 * 60_000;

  const mergedDecisions: AgiPlannedDecision[] = [];
  for (const det of deterministicPlan.decisions) {
    const aiPick = aiById.get(det.itemId);
    if (det.action === 'skip_reject') {
      // Allow ONLY a grounded `edit_existing` upgrade if AI spotted richer verified info
      // on a duplicate of an already-published message (never allow re-posting!).
      if (
        aiPick?.action === 'edit_existing' &&
        !det.reasoning.toLowerCase().includes('stale') &&
        !det.reasoning.toLowerCase().includes('already published id')
      ) {
        const requestedMemId =
          typeof aiPick.targetMemoryId === 'string' ? aiPick.targetMemoryId.trim() : '';
        const requestedMsgId =
          typeof aiPick.targetTelegramMessageId === 'number' &&
          Number.isInteger(aiPick.targetTelegramMessageId)
            ? aiPick.targetTelegramMessageId
            : null;
        const resolvedMsgId =
          (requestedMsgId && validPublishedMsgIds.has(requestedMsgId) ? requestedMsgId : null) ??
          (requestedMemId ? publishedMsgByMemoryId.get(requestedMemId) ?? null : null);
        const rawEditText =
          typeof aiPick.editedPostText === 'string' ? aiPick.editedPostText.trim() : '';
        if (resolvedMsgId && rawEditText.length >= 20) {
          mergedDecisions.push({
            itemId: det.itemId,
            itemKind: det.itemKind,
            action: 'edit_existing',
            urgency:
              typeof aiPick.urgency === 'string' && validUrgencies.has(aiPick.urgency as AgiUrgency)
                ? (aiPick.urgency as AgiUrgency)
                : 'high',
            preferredDaypart: 'now',
            scheduledForMs: null,
            queueOrder: 0,
            targetMemoryId: requestedMemId || null,
            targetTelegramMessageId: resolvedMsgId,
            editedPostText: applyBottomWatermark(
              rawEditText,
              params.targetChannel || '@united_editor'
            ),
            reasoning:
              typeof aiPick.reasoning === 'string' && aiPick.reasoning.trim()
                ? aiPick.reasoning.trim()
                : 'Upgrading published post in place with richer verified details.',
          });
          continue;
        }
      }
      mergedDecisions.push(det);
      continue;
    }

    if (!aiPick) {
      mergedDecisions.push(det);
      continue;
    }

    let action: AgiDecisionAction =
      typeof aiPick.action === 'string' && validActions.has(aiPick.action as AgiDecisionAction)
        ? (aiPick.action as AgiDecisionAction)
        : det.action;

    const urgency: AgiUrgency =
      typeof aiPick.urgency === 'string' && validUrgencies.has(aiPick.urgency as AgiUrgency)
        ? (aiPick.urgency as AgiUrgency)
        : det.urgency;

    const preferredDaypart: AgiDaypart =
      typeof aiPick.preferredDaypart === 'string' &&
      validDayparts.has(aiPick.preferredDaypart as AgiDaypart)
        ? (aiPick.preferredDaypart as AgiDaypart)
        : det.preferredDaypart;

    let targetMemoryId: string | null = null;
    let targetTelegramMessageId: number | null = null;
    let replyToMessageId: number | null = null;
    let editedPostText: string | null = null;
    let deferredReplyContinue = false;

    if (action === 'edit_existing') {
      const reqMemId =
        typeof aiPick.targetMemoryId === 'string' ? aiPick.targetMemoryId.trim() : '';
      const reqMsgId =
        typeof aiPick.targetTelegramMessageId === 'number' &&
        Number.isInteger(aiPick.targetTelegramMessageId)
          ? aiPick.targetTelegramMessageId
          : null;
      const groundedMsgId =
        (reqMsgId && validPublishedMsgIds.has(reqMsgId) ? reqMsgId : null) ??
        (reqMemId ? publishedMsgByMemoryId.get(reqMemId) ?? null : null);
      const rawEditText =
        typeof aiPick.editedPostText === 'string' ? aiPick.editedPostText.trim() : '';

      if (groundedMsgId && rawEditText.length >= 20) {
        targetMemoryId = reqMemId || null;
        targetTelegramMessageId = groundedMsgId;
        editedPostText = applyBottomWatermark(
          rawEditText,
          params.targetChannel || '@united_editor'
        );
      } else {
        // Hallucinated/missing target ID or empty edit body -> fall back safely
        action = 'skip_reject';
      }
    } else if (action === 'reply_continue') {
      const reqMemId =
        typeof aiPick.targetMemoryId === 'string' ? aiPick.targetMemoryId.trim() : '';
      const reqReplyId =
        typeof aiPick.replyToMessageId === 'number' && Number.isInteger(aiPick.replyToMessageId)
          ? aiPick.replyToMessageId
          : null;
      const groundedReplyId =
        (reqReplyId && validPublishedMsgIds.has(reqReplyId) ? reqReplyId : null) ??
        (reqMemId ? publishedMsgByMemoryId.get(reqMemId) ?? null : null);

      if (groundedReplyId) {
        targetMemoryId = reqMemId || null;
        replyToMessageId = groundedReplyId;
        const requestedDeferredOffset =
          typeof aiPick.scheduledOffsetMinutes === 'number' &&
          Number.isFinite(aiPick.scheduledOffsetMinutes) &&
          aiPick.scheduledOffsetMinutes >= 5;
        if (!temporal.isWithinWorkingHours) {
          action = 'hold_for_window';
          deferredReplyContinue = true;
        } else if (requestedDeferredOffset || replyContinueImmediateUsed) {
          deferredReplyContinue = true;
        } else {
          replyContinueImmediateUsed = true;
        }
      } else {
        // Missing/hallucinated reply ID -> degrade cleanly to normal queued/post flow
        action = temporal.isWithinWorkingHours ? 'schedule_slot' : 'hold_for_window';
      }
    }

    if (action === 'post_now') {
      if (!temporal.isWithinWorkingHours || postNowUsed) {
        action = temporal.isWithinWorkingHours ? 'schedule_slot' : 'hold_for_window';
      } else {
        postNowUsed = true;
      }
    }

    let scheduledForMs: number | null = null;
    if (action === 'schedule_slot' || action === 'hold_for_window' || deferredReplyContinue) {
      const offsetMin =
        typeof aiPick.scheduledOffsetMinutes === 'number' &&
        Number.isFinite(aiPick.scheduledOffsetMinutes) &&
        aiPick.scheduledOffsetMinutes >= 5
          ? Math.min(48 * 60, Math.round(aiPick.scheduledOffsetMinutes))
          : null;
      const rawTargetMs =
        offsetMin !== null
          ? nowMs + offsetMin * 60_000
          : deferredReplyContinue && temporal.isWithinWorkingHours
            ? nowMs + 5 * 60_000
            : (det.scheduledForMs ?? temporal.nextOpeningAtMs);
      const minConsecutiveGapMs = deferredReplyContinue && temporal.isWithinWorkingHours ? 5 * 60_000 : minSlotGapMs;
      const clampedMs = clampIntoWorkingWindow(
        Math.max(rawTargetMs, lastScheduledSlotMs + minConsecutiveGapMs),
        temporal
      );
      scheduledForMs = clampedMs;
      lastScheduledSlotMs = clampedMs;
    }

    mergedDecisions.push({
      itemId: det.itemId,
      itemKind: det.itemKind,
      action,
      urgency,
      preferredDaypart:
        action === 'post_now' ||
        action === 'edit_existing' ||
        (action === 'reply_continue' && !deferredReplyContinue)
          ? 'now'
          : preferredDaypart,
      scheduledForMs,
      queueOrder:
        action === 'schedule_slot' || action === 'hold_for_window' || deferredReplyContinue
          ? typeof aiPick.queueOrder === 'number' && aiPick.queueOrder > 0
            ? Math.floor(aiPick.queueOrder)
            : det.queueOrder
          : action === 'reply_continue'
            ? typeof aiPick.queueOrder === 'number' && aiPick.queueOrder > 0
              ? Math.floor(aiPick.queueOrder)
              : 1
            : 0,
      ...(targetMemoryId ? { targetMemoryId } : {}),
      ...(targetTelegramMessageId ? { targetTelegramMessageId } : {}),
      ...(replyToMessageId ? { replyToMessageId } : {}),
      ...(editedPostText ? { editedPostText } : {}),
      reasoning:
        typeof aiPick.reasoning === 'string' && aiPick.reasoning.trim()
          ? aiPick.reasoning.trim()
          : det.reasoning,
    });
  }

  const queuedSorted = mergedDecisions
    .filter(
      (d) =>
        d.action === 'schedule_slot' ||
        d.action === 'hold_for_window' ||
        (d.action === 'reply_continue' && d.scheduledForMs !== null)
    )
    .sort((a, b) => (a.scheduledForMs ?? 0) - (b.scheduledForMs ?? 0));
  queuedSorted.forEach((d, idx) => {
    d.queueOrder = idx + 1;
  });

  const newReflection = sanitizeAgiReflectionNote(parsed.newReflection, nowMs);

  return {
    situationAnalysis:
      (typeof parsed.situationAnalysis === 'string' && parsed.situationAnalysis.trim()) ||
      deterministicPlan.situationAnalysis,
    temporalAssessment:
      (typeof parsed.temporalAssessment === 'string' && parsed.temporalAssessment.trim()) ||
      deterministicPlan.temporalAssessment,
    decisions: mergedDecisions,
    ...(newReflection ? { newReflection } : {}),
  };
}

export async function runAgiAutonomousDirector(params: {
  pool: GeminiKeyPool;
  targetChannel: string;
  posts: NewsPost[];
  drafts: DraftPost[];
  storyMemories: StoryMemoryRecord[];
  lastPublishedAt: number | null;
  defaultGapMinutes: number;
  workingStartHour?: number;
  workingEndHour?: number;
  workingTimezone?: string;
  autonomousPostEnabled: boolean;
  botConfigured: boolean;
  botIsAdmin: boolean;
  mtprotoConnected: boolean;
  nowMs?: number;
  preVerifiedCandidates?: AgiCandidateItem[];
  publishedIds?: Set<string>;
  publishedFingerprints?: Set<string>;
  recentReflections?: ReadonlyArray<AgiReflectionNote>;
}): Promise<AgiDirectorResult> {
  const nowMs = params.nowMs ?? Date.now();
  const temporal = getTemporalContext(nowMs, {
    workingStartHour: params.workingStartHour,
    workingEndHour: params.workingEndHour,
    timezone: params.workingTimezone,
  });
  const weekMemories = getCurrentWeekMemories(params.storyMemories, nowMs);
  const publishedDrafts = params.drafts.filter((d) => d.status === 'published');
  const todayStats = countPublishedTodayInTimezone({
    drafts: params.drafts,
    memories: weekMemories,
    temporal,
  });
  const candidates =
    params.preVerifiedCandidates ??
    buildCandidatePool({
      posts: params.posts,
      drafts: params.drafts,
      nowMs,
      publishedIds: params.publishedIds,
      publishedFingerprints: params.publishedFingerprints,
      timezone: temporal.timezone,
      maxCandidates: MAX_CANDIDATE_POOL_SIZE,
    });
  const averageViews = computeFeedAverageViews(params.posts);
  const effectiveLastPublished = Math.max(
    params.lastPublishedAt ?? 0,
    todayStats.latestPublishedAtMs ?? 0
  ) || null;

  if (candidates.length === 0) {
    const startDualLabel = `${formatStandard12hTime(temporal.workingStartHour, 0)} EAT / ${formatEthiopianLocalClock(temporal.workingStartHour, 0).formatted}`;
    const daypartSummary = temporal.isWithinWorkingHours
      ? `${temporal.currentDaypart} window (${startDualLabel} – 12:00 AM / 6:00 ሌሊት)`
      : `quiet off-hours (next window at ${startDualLabel})`;
    return {
      ok: true,
      adminTitle: AGI_ADMIN_TITLE,
      temporal,
      publishedTodayCount: todayStats.count,
      situationAnalysis: `${AGI_ADMIN_TITLE} checked feed & drafts — queue is clear with no pending stories.`,
      temporalAssessment: `${temporal.formattedDateTime} · ${daypartSummary} · ${todayStats.count} posted today.`,
      decisions: [],
      usedFallback: true,
      aiWarning: params.pool.getStatus(),
    };
  }

  const deterministicPlan = planAgiDecisionsDeterministically({
    candidates,
    publishedDrafts,
    weekMemories,
    temporal,
    lastPublishedAt: effectiveLastPublished,
    defaultGapMinutes: params.defaultGapMinutes,
    averageViews,
    autonomousPostEnabled: params.autonomousPostEnabled,
  });

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: true,
      adminTitle: AGI_ADMIN_TITLE,
      temporal,
      publishedTodayCount: todayStats.count,
      ...deterministicPlan,
      usedFallback: true,
      aiWarning: params.pool.getStatus(),
    };
  }

  const systemInstruction = buildAgiAdminSystemInstruction(params.targetChannel);
  const minutesSinceLast =
    effectiveLastPublished !== null
      ? Math.max(0, Math.round((nowMs - effectiveLastPublished) / 60_000))
      : null;

  // Pre-filter definite 7-day deterministic duplicates so Gemini focuses cleanly on real editorial ordering
  const detDecisionMap = new Map(deterministicPlan.decisions.map((d) => [d.itemId, d]));
  const eligibleCandidates = candidates.filter(
    (c) => detDecisionMap.get(c.itemId)?.action !== 'skip_reject'
  );

  if (eligibleCandidates.length === 0) {
    return {
      ok: true,
      adminTitle: AGI_ADMIN_TITLE,
      temporal,
      publishedTodayCount: todayStats.count,
      ...deterministicPlan,
      usedFallback: true,
      aiWarning: params.pool.getStatus(),
    };
  }

  const memoryDigest = weekMemories.slice(0, 60).map((m) => {
    const ageHours = Math.max(0, Math.round((nowMs - m.createdAt) / 3_600_000));
    const msgId = m.originalPostRef?.publishedTelegramMessageId;
    const msgTag =
      m.publishedToChannel !== false && typeof msgId === 'number' && msgId > 0
        ? `msgId:${msgId}`
        : 'msgId:none';
    return `- [${m.id}] (${ageHours}h ago | ${formatDualEatTime(m.createdAt, temporal.timezone).dualLabel} | ${m.publishedToChannel !== false ? 'PUBLISHED' : 'IN_FEED'} | ${msgTag} | ${m.sourceKind} | thread:${m.storyThreadId}) ${m.summary}`;
  });

  const reflectionDigest = (params.recentReflections ?? [])
    .slice(0, 20)
    .map((r) => `- [${r.category}] ${r.lesson}`);

  const candidateDigest = eligibleCandidates.slice(0, 20).map((c) => {
    const postedDual = formatDualEatTime(c.postedAtMs, temporal.timezone);
    return {
      itemId: c.itemId,
      itemKind: c.itemKind,
      sourceHandle: c.sourceHandle,
      postedAtEat: `${formatTimeInTimezone(c.postedAtMs, temporal.timezone)} (${postedDual.standard24h} EAT)`,
      postedAtEthiopian: postedDual.ethiopianLocal,
      ageMinutes: c.ageMinutes,
      viewsCount: c.viewsCount,
      editorialVerdict: c.editorialVerdict ?? 'approve_new',
      hasMedia: c.hasMedia,
      amharicPreview: c.amharicText.slice(0, 420),
      sourcePreview: c.sourceText.slice(0, 260),
    };
  });

  const startDual = `${formatStandard12hTime(temporal.workingStartHour, 0)} EAT (${formatEthiopianLocalClock(temporal.workingStartHour, 0).formatted} Ethiopian)`;
  const endDual =
    temporal.workingEndHour === 24
      ? '12:00 AM Midnight EAT (6:00 ሌሊት Ethiopian)'
      : `${formatStandard12hTime(temporal.workingEndHour, 0)} EAT (${formatEthiopianLocalClock(temporal.workingEndHour, 0).formatted} Ethiopian)`;
  const nextOpeningDual = formatDualEatTime(temporal.nextOpeningAtMs, temporal.timezone);

  const userPrompt = [
    `AUTONOMOUS CHANNEL DIRECTOR BRIEFING — ADMIN: ${AGI_ADMIN_TITLE}`,
    `1. ENVIRONMENT:`,
    `- Destination channel: ${params.targetChannel || '@united_editor'}`,
    `- Telegram Bot API configured: ${params.botConfigured} | Bot channel admin verified: ${params.botIsAdmin}`,
    `- MTProto account live: ${params.mtprotoConnected}`,
    `- Autonomous Live Mode: ${params.autonomousPostEnabled}`,
    `- Working hours (7 days/week): ${startDual} to ${endDual} [${temporal.timezone}]`,
    `- Preferred gap cadence: ${params.defaultGapMinutes} minutes | Feed average views: ${averageViews}`,
    ``,
    `2. TEMPORAL GROUNDING — DUAL CLOCKS (THINK ON BOTH EXPLICITLY):`,
    `- Current Standard Clock (EAT, Africa/Addis_Ababa UTC+3): ${temporal.formatted12hTime} EAT (${temporal.formattedTime} 24h) on ${temporal.weekday}, ${temporal.monthName} ${temporal.day}, ${temporal.year} [${temporal.dateKey}]`,
    `- Current Ethiopian Local 12h Clock: ${temporal.ethiopianTime} (Daypart: ${temporal.ethiopianPeriod}; 6-hour sunrise offset where 6:00 AM EAT = 12:00 ጠዋት, 12:45 PM EAT = 6:45 ቀን, 6:00 PM EAT = 12:00 ምሽት, 12:00 AM EAT = 6:00 ሌሊት)`,
    `- Explicit Dual Clock Reference: ${temporal.formattedDateTime}`,
    `- Current UTC ISO: ${temporal.utcIso} | Unix Epoch (ms): ${nowMs}`,
    `- Active Working Window Right Now: ${temporal.isWithinWorkingHours} (Editorial Daypart: ${temporal.currentDaypart})`,
    `- Sleep / Wake Phase: ${temporal.sleep.phase} | Allow Channel Post: ${temporal.sleep.allowChannelPost} | Allow Prep Only: ${temporal.sleep.allowPrepOnly} | Working Hours Total: ${temporal.sleep.workingHoursCount}h (06:00–24:00 EAT / 12:00 ጠዋት–6:00 ሌሊት)`,
    `- SLEEP/WAKE NOTICE: ${temporal.sleep.noticeMessage}`,
    `- Next Opening Window: ${nextOpeningDual.fullDateTimeLabel} [epoch ${temporal.nextOpeningAtMs}]`,
    `- Note on Amharic post time references: When reading Ethiopian time inside Amharic news (e.g. "በ2 ሰዓት ሌሊት" = 8:00 PM EAT, "በ11 ሰዓት ጠዋት" = 5:00 AM EAT, "6:45 ቀን" = 12:45 PM EAT), convert using this exact 6-hour Ethiopian clock relation before deciding staleness or daypart fit.`,
    ``,
    `3. PUBLISHED TODAY (${todayStats.count} dispatches on ${temporal.dateKey}):`,
    todayStats.recentSummaries.length > 0
      ? todayStats.recentSummaries.join('\n')
      : '- Nothing published today yet.',
    `- Minutes since last channel publish: ${minutesSinceLast !== null ? minutesSinceLast : 'N/A (no recent publish recorded)'}`,
    ``,
    `4. ROLLING 7-DAY NEWS MEMORY (${weekMemories.length} entries — DEDUP, EDIT UPGRADES & THREAD REPLIES):`,
    memoryDigest.length > 0 ? memoryDigest.join('\n') : '- Empty weekly memory.',
    ``,
    `4B. SELF-IMPROVEMENT MEMORY (Reusable Lessons From Your Past Cycles):`,
    reflectionDigest.length > 0
      ? reflectionDigest.join('\n')
      : '- No prior reflections yet — emit one reusable newReflection only if this cycle teaches a clear generalizable pattern.',
    ``,
    `5. CANDIDATE READY POLISHED POSTS (${eligibleCandidates.length}):`,
    JSON.stringify(candidateDigest, null, 2),
    ``,
    `Make self-aware autonomous editorial decisions for EVERY candidate above. HARD SINGLE-POST-ID RULE: Never repost an already-published post ID or pure duplicate. BEFORE skipping an overlap, check if it carries strictly BETTER verified info (fee, contract length, full quote, attribution) than a PUBLISHED memory with a numeric \`msgId:*\` — if so, use \`edit_existing\` with that exact \`targetTelegramMessageId\`, \`targetMemoryId\`, and complete upgraded \`editedPostText\` (with exact bottom double watermark, zero [EDIT] tags). For multi-part speeches/interviews (e.g., Rooney, head coach, Bruno), leftover continuations, or follow-up media belonging to a PUBLISHED memory with a numeric \`msgId:*\`, cluster them consecutively and use \`reply_continue\` with that exact \`replyToMessageId\` and \`targetMemoryId\`. NEVER hallucinate any \`msgId\`. Explicitly reason using BOTH standard EAT time AND Ethiopian local clock time (e.g., "${temporal.formatted12hTime} EAT / ${temporal.ethiopianTime}"). Keep at most 1 \`post_now\` item. Optionally return ONE crisp reusable \`newReflection\` ({ category, lesson, evidence }) or \`null\`.`,
  ].join('\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      situationAnalysis: {
        type: Type.STRING,
        description: 'Brief 1-sentence executive summary of channel state, today supply, and priority.',
      },
      temporalAssessment: {
        type: Type.STRING,
        description: 'Explicit assessment citing BOTH standard EAT date/time and Ethiopian local clock time (ጠዋት/ቀን/ምሽት/ሌሊት), daypart, working window, and post ages.',
      },
      decisions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            itemId: { type: Type.STRING },
            action: {
              type: Type.STRING,
              description:
                'One of: post_now, reply_continue, edit_existing, schedule_slot, hold_for_window, skip_reject',
            },
            urgency: {
              type: Type.STRING,
              description: 'One of: breaking, high, normal, low',
            },
            preferredDaypart: {
              type: Type.STRING,
              description: 'One of: now, morning, lunch, afternoon, tonight, next_opening, off_hours',
            },
            scheduledOffsetMinutes: {
              type: Type.NUMBER,
              description: 'Minutes from nowMs to schedule the post (0 for post_now, edit_existing, immediate reply_continue, or skip_reject).',
            },
            queueOrder: {
              type: Type.NUMBER,
              description: 'Logical order rank starting at 1 for scheduled/held/clustered posts (0 otherwise).',
            },
            targetMemoryId: {
              type: Type.STRING,
              nullable: true,
              description: 'Exact memory ID from digest when action is edit_existing or reply_continue; null otherwise.',
            },
            targetTelegramMessageId: {
              type: Type.NUMBER,
              nullable: true,
              description: 'Exact numeric msgId from a PUBLISHED memory when action is edit_existing; null otherwise.',
            },
            replyToMessageId: {
              type: Type.NUMBER,
              nullable: true,
              description: 'Exact numeric msgId from a PUBLISHED memory when action is reply_continue; null otherwise.',
            },
            editedPostText: {
              type: Type.STRING,
              nullable: true,
              description: 'Complete upgraded Amharic post text (with double bottom watermark, zero [EDIT] tags) when action is edit_existing; null otherwise.',
            },
            reasoning: {
              type: Type.STRING,
              description: 'Concise 1-sentence justification citing post age, daypart fit, thread/memory connection, and why this action beats duplicating.',
            },
          },
          required: [
            'itemId',
            'action',
            'urgency',
            'preferredDaypart',
            'scheduledOffsetMinutes',
            'queueOrder',
            'reasoning',
          ],
        },
      },
      newReflection: {
        type: Type.OBJECT,
        nullable: true,
        description: 'At most 1 crisp, reusable, generalizable editorial lesson learned this cycle, or null if routine.',
        properties: {
          category: {
            type: Type.STRING,
            description: 'One of: thread_coherence, merge_edit, source_pattern, timing_cadence, voice_quality, dedup_memory',
          },
          lesson: { type: Type.STRING },
          evidence: { type: Type.STRING },
        },
        required: ['category', 'lesson'],
      },
    },
    required: ['situationAnalysis', 'temporalAssessment', 'decisions'],
  };

  const result = await runStructuredStage<DirectorMergedResult, DirectorRawAiResult>({
    stage: 'agi_director',
    pool: params.pool,
    systemInstruction,
    contents: userPrompt,
    thinkingLevel: 'HIGH',
    normalize: (raw) =>
      mergeDirectorAiResult({
        raw,
        deterministicPlan,
        temporal,
        nowMs,
        weekMemories,
        targetChannel: params.targetChannel,
      }),
    geminiOperation: async (apiKey, _idx, reportUsage) => {
      const ai = createAiClient(apiKey);
    let response;
    try {
      response = await ai.models.generateContent({
        model: params.pool.getModel(),
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    } catch (err) {
      if (!isThinkingUnsupportedError(err)) {
        throw err;
      }
      response = await ai.models.generateContent({
        model: params.pool.getModel(),
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    }

    reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as DirectorRawAiResult;
    return mergeDirectorAiResult({
      raw: parsed,
      deterministicPlan,
      temporal,
      nowMs,
      weekMemories,
      targetChannel: params.targetChannel,
    });
    },
  });

  if (!result.ok || !result.value) {
    return {
      ok: true,
      adminTitle: AGI_ADMIN_TITLE,
      temporal,
      publishedTodayCount: todayStats.count,
      ...deterministicPlan,
      usedFallback: true,
      aiWarning: result.status,
    };
  }

  return {
    ok: true,
    adminTitle: AGI_ADMIN_TITLE,
    temporal,
    publishedTodayCount: todayStats.count,
    situationAnalysis: result.value.situationAnalysis,
    temporalAssessment: result.value.temporalAssessment,
    decisions: result.value.decisions,
    ...(result.value.newReflection ? { newReflection: result.value.newReflection } : {}),
    usedFallback: false,
    aiWarning: result.status,
  };
}

export function toAgiDecisionRecord(params: {
  decision: AgiPlannedDecision;
  previewText: string;
  executed: boolean;
  decidedAt: number;
}): AgiDecisionRecord {
  return {
    id: `agi-${params.decidedAt}-${params.decision.itemId}`,
    itemId: params.decision.itemId,
    itemKind: params.decision.itemKind,
    action: params.decision.action,
    urgency: params.decision.urgency,
    preferredDaypart: params.decision.preferredDaypart,
    scheduledForMs: params.decision.scheduledForMs,
    ...(params.decision.queueOrder > 0 ? { queueOrder: params.decision.queueOrder } : {}),
    ...(params.decision.targetMemoryId ? { targetMemoryId: params.decision.targetMemoryId } : {}),
    ...(params.decision.targetTelegramMessageId
      ? { targetTelegramMessageId: params.decision.targetTelegramMessageId }
      : {}),
    ...(params.decision.replyToMessageId
      ? { replyToMessageId: params.decision.replyToMessageId }
      : {}),
    ...(params.decision.editedPostText ? { editedPostText: params.decision.editedPostText } : {}),
    previewText: params.previewText.replace(/\s+/g, ' ').trim().slice(0, 140),
    reasoning: params.decision.reasoning,
    executed: params.executed,
    decidedAt: params.decidedAt,
  };
}
