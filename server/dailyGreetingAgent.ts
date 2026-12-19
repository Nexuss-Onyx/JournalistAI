import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { DraftPost } from '../src/types.js';
import {
  DEFAULT_WORKING_TIMEZONE,
  getZonedClockParts,
} from '../src/utils/publishingLogic.js';
import { normalizeDraftDedupBody } from '../src/utils/workspaceSync.js';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildGoodMorningNightSystemInstruction,
  detectUnexpectedScriptChars,
  normalizeWatermarkHandle,
  type UnexpectedScriptWarning,
} from './prompts.js';
import type { StoryMemoryRecord } from './storyMemory.js';

export type DailyGreetingKind = 'morning' | 'night';

export interface DailyPromoLink {
  label: string;
  url: string;
}

export const DAILY_PROMO_LINKS: ReadonlyArray<DailyPromoLink> = [
  { label: 'ግሩፓችን', url: '@Man_united_ethio_fans_group' },
  { label: 'የፎቶ ቻናላችን', url: 'https://t.me/+hktBjWsqFv5lNjU0' },
  { label: 'የጎል ቻናላችን', url: 'https://t.me/+LgcQJWI36JZhZmY0' },
  { label: 'የዩትዩብ ገጻችን', url: 'https://www.youtube.com/live/ALv4pOFnpZc?si=WU_q4ehfHC2KeYaR' },
  { label: 'የቲክቶክ ገጻችን', url: 'https://vt.tiktok.com/ZSpNX1uyg/' },
];

export interface DailyPublishedStoryDigest {
  headline: string;
  body: string;
}

export interface DailyGreetingGenerationResult {
  ok: boolean;
  kind: DailyGreetingKind;
  text: string;
  storyCount: number;
  skipped?: 'ai_unavailable' | 'empty_output';
  scriptWarning?: UnexpectedScriptWarning;
  aiWarning?: GeminiPoolStatus;
  error?: string;
}

const FORBIDDEN_TIME_PHRASE_PATTERNS: ReadonlyArray<RegExp> = [
  /በከሰ[ዓአ]ቱ(?:\s*ዜና(?:ችን)?)?/gu,
  /በጠዋቱ(?:\s*ዜና(?:ችን)?)?/gu,
  /በምሽቱ(?:\s*(?:ዜና|ዘገባ)(?:ችን)?)?/gu,
  /ዛሬ\s*(?:ጠዋት|ከሰ[ዓአ]ት|ምሽት|ሌሊት)/gu,
  /ከሰ[ዓአ]ት\s*በኋላ/gu,
  /በ\s*\d{1,2}(?::\d{2})?\s*ሰ[ዓአ]ት/gu,
  /\b(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:AM|PM|EAT|UTC)?\b/giu,
  /\b(?:EAT|UTC)\b/gu,
];

const MOCKING_CLUB_EMOJIS = /[🤣😂😅🤡💀]/gu;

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

function toDateKey(utcMs: number, timezone: string): string {
  const parts = getZonedClockParts(utcMs, timezone);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * Checks whether generated greeting/recap text accidentally leaked timestamps
 * or generic time-of-day phrases such as `በከሰአቱ ዜናችን`.
 */
export function hasForbiddenTimePhrase(text: string): boolean {
  if (!text) return false;
  return FORBIDDEN_TIME_PHRASE_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

/**
 * Deterministically strips any leaked generic time/location phrases (while preserving
 * all URLs, handles, and readable Amharic prose) and bans mocking emojis aimed at our club.
 */
export function stripTimeLocationPhrases(text: string): string {
  if (!text) return '';
  let out = text;

  // Protect promo URLs/handles from regex alteration
  const placeholders: string[] = [];
  out = out.replace(/https?:\/\/\S+|@[A-Za-z0-9_]+/g, (match) => {
    const idx = placeholders.push(match) - 1;
    return `__LINK_TOKEN_${idx}__`;
  });

  for (const re of FORBIDDEN_TIME_PHRASE_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, '');
  }
  out = out.replace(MOCKING_CLUB_EMOJIS, '');
  out = out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[•▫️▪️\-—]\s*[,፣፤፦]\s*/gm, '• ')
    .replace(/\s+([,፣።!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  out = out.replace(/__LINK_TOKEN_(\d+)__/g, (_m, i) => placeholders[Number(i)] ?? '');
  return out;
}

/**
 * Guarantees all 5 exact community promo links appear cleanly once above the double watermark,
 * without hardcoding the greeting opener, summary, or promo invitation line.
 */
export function ensurePromoLinksFooter(
  rawText: string,
  watermarkHandle = '@united_editor'
): string {
  const handle = normalizeWatermarkHandle(watermarkHandle);
  const cleaned = stripTimeLocationPhrases(rawText);
  if (!cleaned) return '';

  // Remove any trailing stacked watermark before checking/appending missing links
  const escapedHandle = handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const withoutWatermark = cleaned
    .replace(new RegExp(`(?:\\n\\s*${escapedHandle}\\s*)+$`, 'i'), '')
    .trim();

  const missingLinks = DAILY_PROMO_LINKS.filter((link) => !withoutWatermark.includes(link.url));
  const withLinks =
    missingLinks.length === 0
      ? withoutWatermark
      : [
          withoutWatermark,
          missingLinks.map((link) => `• ${link.label} — ${link.url}`).join('\n'),
        ].join('\n\n');

  return applyBottomWatermark(withLinks, handle);
}

/**
 * Collects today's deduplicated published stories (from published drafts and storyMemories)
 * for the Good Night coherent bullet-point recap. Strips timestamps and watermarks cleanly.
 */
export function collectTodaysPublishedStories(params: {
  drafts: DraftPost[];
  storyMemories: StoryMemoryRecord[];
  dateKey: string;
  timezone?: string;
  maxStories?: number;
}): DailyPublishedStoryDigest[] {
  const timezone = params.timezone || DEFAULT_WORKING_TIMEZONE;
  const maxStories = Math.max(1, Math.min(40, params.maxStories ?? 25));
  const seen = new Set<string>();
  const digests: DailyPublishedStoryDigest[] = [];

  const pushStory = (rawAmharic: string, rawEnglish = '') => {
    const clean = (rawAmharic || '')
      .replace(/\n\s*@[A-Za-z0-9_]+\s*/g, '\n')
      .replace(/#[A-Za-z0-9_\u1200-\u137F]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean.length < 18) return;
    // Skip previous greeting posts themselves from nightly recap
    if (
      DAILY_PROMO_LINKS.some((link) => clean.includes(link.url))
    ) {
      return;
    }
    const dedupKey = normalizeDraftDedupBody(clean).slice(0, 72);
    if (!dedupKey || seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const firstSentence = clean.split(/(?<=[።!?])\s+/)[0]?.trim() || clean.slice(0, 140);
    digests.push({
      headline: firstSentence.slice(0, 160),
      body: (clean || rawEnglish).slice(0, 360),
    });
  };

  for (const draft of params.drafts) {
    if (draft.status !== 'published' || !draft.publishedAt) continue;
    if (toDateKey(draft.publishedAt, timezone) !== params.dateKey) continue;
    pushStory(draft.amharicText || draft.sourceText, draft.sourceText);
  }

  for (const mem of params.storyMemories) {
    if (!mem.publishedToChannel) continue;
    const at = mem.postedAtMs ?? mem.createdAt;
    if (!at || toDateKey(at, timezone) !== params.dateKey) continue;
    pushStory(mem.amharicText || mem.summary || '', mem.summary || '');
  }

  return digests.slice(0, maxStories);
}

/**
 * Dynamically generates a fresh, non-hardcoded Good Morning or Good Night post in natural
 * Ethiopian Amharic via Gemini. Never emits a canned hardcoded fallback when AI is unavailable.
 */
export async function generateDailyGreetingPost(params: {
  kind: DailyGreetingKind;
  pool: GeminiKeyPool;
  dateKey: string;
  targetChannel: string;
  todaysStories?: DailyPublishedStoryDigest[];
  recentGreetings?: string[];
}): Promise<DailyGreetingGenerationResult> {
  const storyCount = params.todaysStories?.length ?? 0;

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: false,
      kind: params.kind,
      text: '',
      storyCount,
      skipped: 'ai_unavailable',
      aiWarning: params.pool.getStatus(),
    };
  }

  const handle = normalizeWatermarkHandle(params.targetChannel || '@united_editor');
  const systemInstruction = buildGoodMorningNightSystemInstruction(handle);
  const recentBlock =
    params.recentGreetings && params.recentGreetings.length > 0
      ? params.recentGreetings
          .slice(-4)
          .map((g, i) => `Previous #${i + 1}:\n${g.slice(0, 260)}`)
          .join('\n\n')
      : 'None yet.';

  const storiesBlock =
    params.kind === 'night'
      ? storyCount > 0
        ? params.todaysStories!
            .map((s, idx) => `${idx + 1}. ${s.body}`)
            .join('\n')
        : 'No published stories were recorded today — write a brief, honest, warm sign-off without inventing any news.'
      : '';

  const userPrompt = [
    `TASK: Write a fresh, natural, human Amharic ${params.kind === 'morning' ? 'GOOD MORNING' : 'GOOD NIGHT'} post for our Ethiopian Manchester United fan family.`,
    `Destination channel watermark (stack twice at the very bottom): ${handle}`,
    ``,
    `RECENT GREETINGS (DO NOT REPEAT their opener, wording, or invite line — create fresh variety!):`,
    recentBlock,
    ``,
    params.kind === 'night'
      ? `TODAY'S PUBLISHED STORIES TO WEAVE INTO ONE COHERENT, EFFORTLESS, TIME-FREE BULLET-POINT SUMMARY (${storyCount} items):\n${storiesBlock}`
      : `MORNING NOTE: Wish the Man United family a great, energized, peaceful day ahead in fresh everyday Amharic. Keep it warm, genuine, and concise (do NOT summarize old news).`,
    ``,
    `EXACT PROMO LINKS (include ALL 5 verbatim with a friendly family invite header right above them):`,
    ...DAILY_PROMO_LINKS.map((l) => `- ${l.label}: ${l.url}`),
    ``,
    `CRITICAL REMINDERS:`,
    `- ZERO timestamps and ZERO time-of-day phrases (NO በከሰአቱ, በከሰአቱ ዜናችን, በጠዋቱ, በምሽቱ, ዛሬ ጠዋት, 07:00, PM, EAT, etc.) anywhere in the post.`,
    `- Modern natural Amharic (NO Bible-style -ን endings, NO እነሆ, NO mocking emojis aimed at Man United).`,
    `- End with two stacked lines of ${handle}.`,
    `- Return JSON: { "postText": "..." }.`,
  ].join('\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      postText: {
        type: Type.STRING,
        description: 'Complete ready-to-publish Amharic Good Morning or Good Night Telegram post.',
      },
    },
    required: ['postText'],
  };

  const result = await params.pool.executeWithFallback(async (apiKey, _idx, reportUsage) => {
    const ai = createAiClient(apiKey);
    let response;
    try {
      response = await ai.models.generateContent({
        model: params.pool.getModel(),
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    } catch (err) {
      if (!isThinkingUnsupportedError(err)) throw err;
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
    const parsed = JSON.parse((response.text ?? '{}').trim()) as { postText?: string };
    const raw = typeof parsed.postText === 'string' ? parsed.postText.trim() : '';
    if (!raw) {
      throw new Error('Daily greeting agent returned empty postText.');
    }
    return raw;
  });

  if (!result.ok || !result.value) {
    return {
      ok: false,
      kind: params.kind,
      text: '',
      storyCount,
      skipped: 'ai_unavailable',
      aiWarning: result.status,
      error: result.error,
    };
  }

  const finalText = ensurePromoLinksFooter(result.value, handle);
  if (!finalText) {
    return {
      ok: false,
      kind: params.kind,
      text: '',
      storyCount,
      skipped: 'empty_output',
      aiWarning: result.status,
    };
  }

  const scriptWarning = detectUnexpectedScriptChars(finalText);
  return {
    ok: true,
    kind: params.kind,
    text: finalText,
    storyCount,
    ...(scriptWarning.hasWarning ? { scriptWarning } : {}),
    aiWarning: result.status,
  };
}
