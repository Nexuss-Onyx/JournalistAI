import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { normalizeCustomEmojiText } from './src/utils/emojiNormalizer.js';
import {
  decodeHtmlEntities,
  filterIncomingPostsSinceAdded,
  normalizeChannelHandles,
  normalizeIncomingPollCursor,
  parseTelegramChannelHtml,
  type IncomingPostCursor,
} from './src/utils/telegramPollParser.js';
import { formatChannelTitle as formatDisplayFromUsername } from './src/utils/feedLogic.js';
import {
  OWNER_INVITATION_CODE,
  parseTelegramUsernameInput,
} from './src/utils/profileLogic.js';
import type {
  AgiDecisionRecord,
  AgiReflectionNote,
  AgiWorkspaceState,
  DraftPost,
  MediaItem,
  NewsPost,
  PulledTelegramPost,
  QueuedRawPost,
  ReinforcementRule,
  TelegramUserProfile,
} from './src/types.js';
import {
  createEmptyWorkspaceState,
  mergeWorkspaceStates,
  normalizeDraftDedupBody,
  sanitizeAdminsForRole,
  sanitizeDraftQueue,
  type SharedWorkspaceState,
} from './src/utils/workspaceSync.js';
import {
  enqueueRawPosts,
  queuedRawPostToPulled,
  removeQueuedRawPost,
  sanitizeRawQueue,
} from './src/utils/rawQueueLogic.js';
import {
  AGI_ADMIN_TITLE,
  computeFeedAverageViews,
  computeLogicalDraftSchedule,
  createDefaultPublisherConfig,
  getDueScheduledDrafts,
  getEffectiveWorkingHours,
  normalizeTargetChannelInput,
} from './src/utils/publishingLogic.js';
import {
  applyBottomWatermark,
  buildAdjustmentSystemInstruction,
  buildStage2AmharicSystemInstruction,
  buildTranslationSystemInstruction,
  computeLengthGuidance,
  createBoundedTranslationCache,
  isPureAdOrEmptyPost,
  normalizeTextCacheKey,
  normalizeWatermarkHandle,
  sanitizeProcessedAmharic,
  setReinforcementBlockProvider,
  stripUnrelatedBottomAds,
} from './server/prompts.js';
import {
  buildCandidatePool,
  getSleepWakePhase,
  getTemporalContext,
  isFreshForTodayPublishing,
  MAX_CANDIDATE_POOL_SIZE,
  runAgiAutonomousDirector,
  sanitizeAgiReflectionNote,
  toAgiDecisionRecord,
  upsertAgiReflectionNotes,
} from './server/agiAdminAgent.js';
import {
  collectTodaysPublishedStories,
  generateDailyGreetingPost,
  type DailyGreetingKind,
} from './server/dailyGreetingAgent.js';
import {
  GEMINI_TEXT_MODEL,
  GeminiKeyPool,
  isThinkingUnsupportedError,
  parseGeminiApiKeys,
  type GeminiPauseReason,
  type GeminiPoolStatus,
} from './server/geminiKeyPool.js';
import {
  editTelegramChannelMessage,
  getTelegramBotProfile,
  publishToTelegramChannel,
  verifyBotChannelAccess,
  verifyTelegramGroupAdmin,
  type TelegramBotProfile,
} from './server/telegramPublisher.js';
import {
  initializeReinforcementStore,
  parseTelegramReinforceUpdate,
  renderReinforcementPromptBlock,
  runReinforceAgent,
  upsertReinforcementRules,
} from './server/reinforcement.js';
import {
  isAmbiguousTelegramFailure,
  PublishGuard,
} from './server/publishGuard.js';
import { runPublisherAgent } from './server/agentTools.js';
import { runFinalJournalistAgent } from './server/journalistAgent.js';
import {
  applyDeterministicCoherenceFixes,
  runCoherenceAuditAgent,
} from './server/coherenceAgent.js';
import { runBatchEditorial } from './server/batchEditorialAgent.js';
import {
  runConsistencyVerdictAgent,
  type PolisherMode,
} from './server/consistencyAgent.js';
import {
  runPreAgiCandidateVerification,
  runPreAgiVerificationLoop,
} from './server/preAgiVerdictAgent.js';
import {
  buildOriginalPostPointer,
  getCurrentWeekMemories,
  normalizeChannelKey,
  normalizeMemorySourceKind,
  normalizeSourceList,
  normalizeStoryKey,
  recordStoryMemory,
  removeMemoryByPostId,
  searchStoryMemories,
  type StoryMemoryRecord,
} from './server/storyMemory.js';
import {
  processPulledPostsWithBudget,
  type TranslationMemoryMetadata,
} from './server/feedProcessor.js';
import { processUpcomingPostsPipeline } from './server/editorialPipeline.js';
import {
  cancelTelegramAuthFlow,
  disconnectIdleMtprotoClient,
  downloadMtprotoMessageMedia,
  downloadMtprotoProfilePhoto,
  fetchMtprotoOriginalMessages,
  fetchMtprotoUserProfile,
  getActiveSessionString,
  getMtprotoClient,
  getMtprotoStatus,
  getMtprotoStatusSnapshot,
  getMtprotoStatusWithOwner,
  getTelegramCredentialsPresence,
  isSessionStringInvalidated,
  logoutTelegramSession,
  notifyTelegramChannelUpdate,
  pollTelegramQrAuth,
  rehydrateRuntimeSessionFromBackup,
  releaseServerlessMtprotoClient,
  resendTelegramCode,
  startTelegramPhoneAuth,
  startTelegramQrAuth,
  subscribeTelegramUpdates,
  syncSessionStateFromRemoteIfNeeded,
  verifyTelegram2FA,
  verifyTelegramCode,
  wipeTelegramSession,
} from './server/telegramClient.js';
import {
  TELEGRAM_BACKUP_COOKIE_NAME,
  decryptSessionBackupToken,
  encryptSessionBackupToken,
  extractCookieValue,
  sharedSessionStore,
} from './server/sessionStore.js';
import {
  CLIENT_SESSION_COOKIE_NAME,
  DEFAULT_COMPOSER_DRAFT,
  diskStorage as wasmerStorage,
  type ClientSessionRecord,
} from './server/diskStorage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT || '3000', 10);

const geminiKeyPool = new GeminiKeyPool(parseGeminiApiKeys(process.env.GEMINI_API_KEY));
let lastPoolPauseControlAt = 0;

function syncAiPauseToWorkspace(status: GeminiPoolStatus): void {
  const nextPaused = Boolean(status.paused);
  const current = sharedWorkspaceState.aiOperationsPaused;
  if (
    current &&
    current.paused === nextPaused &&
    current.reason === (status.pauseReason ?? null) &&
    current.pausedAt === (status.pausedAt ?? null)
  ) {
    return;
  }
  const now = Date.now();
  lastPoolPauseControlAt = now;
  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    aiOperationsPaused: {
      paused: nextPaused,
      reason: status.pauseReason ?? null,
      pausedAt: status.pausedAt ?? null,
      message: status.message ?? null,
    },
    updatedAt: Math.max(sharedWorkspaceState.updatedAt, now),
  };
  persistWorkspaceState();
}

function getSyncedGeminiPool(): GeminiKeyPool {
  geminiKeyPool.syncKeys(parseGeminiApiKeys(process.env.GEMINI_API_KEY));
  return geminiKeyPool;
}

function createAiClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface CachedTranslationEntry {
  amharicText: string;
  englishText: string;
  isEnglishSource: boolean;
  memory?: TranslationMemoryMetadata;
  rejected?: boolean;
  rejectReason?: string;
}

export interface EditorialTranslationResult {
  amharicText: string | null;
  englishText?: string;
  isEnglishSource?: boolean;
  memory?: TranslationMemoryMetadata;
  rejected?: boolean;
  rejectReason?: string;
  error?: string;
  statusCode?: number | null;
  paused?: boolean;
  rateLimited?: boolean;
}

const processedPostCache = createBoundedTranslationCache<CachedTranslationEntry>(500);
const inFlightTranslations = new Map<string, Promise<EditorialTranslationResult>>();

async function translatePostWithEditorialSkill(
  rawSource: string,
  options?: { skipCoherenceAudit?: boolean; hasMedia?: boolean }
): Promise<EditorialTranslationResult> {
  const skipCoherenceAudit = Boolean(options?.skipCoherenceAudit);
  const hasMedia = Boolean(options?.hasMedia);
  const trimmed = normalizeCustomEmojiText(rawSource).trim();
  if (!trimmed) {
    return { amharicText: '', englishText: '', isEnglishSource: true };
  }

  if (isPureAdOrEmptyPost(trimmed, hasMedia ? 1 : 0)) {
    return {
      amharicText: null,
      rejected: true,
      rejectReason: 'Pure advertisement or empty non-news post ignored.',
    };
  }

  const cleanedSource = stripUnrelatedBottomAds(trimmed);
  if (!cleanedSource) {
    return {
      amharicText: null,
      rejected: true,
      rejectReason: 'Pure advertisement or non-news post ignored.',
    };
  }

  // If post has attached media and a non-ad emoji/symbol-only caption (e.g. "🔥" or "👀"),
  // keep the normalized emoji caption intact so media posts are never rejected as empty text.
  if (hasMedia && isPureAdOrEmptyPost(cleanedSource, 0)) {
    return {
      amharicText: cleanedSource,
      englishText: cleanedSource,
      isEnglishSource: true,
    };
  }

  if (!skipCoherenceAudit) {
    const cached = processedPostCache.get(trimmed);
    if (cached) {
      if (cached.rejected) {
        return {
          amharicText: null,
          rejected: true,
          rejectReason: cached.rejectReason || 'Pure advertisement or non-news post ignored.',
        };
      }
      return {
        amharicText: cached.amharicText,
        englishText: cached.englishText,
        isEnglishSource: cached.isEnglishSource,
        memory: cached.memory,
      };
    }
  }

  const pool = getSyncedGeminiPool();
  if (!pool.hasKeys()) {
    return {
      amharicText: null,
      statusCode: 503,
      error:
        'GEMINI_API_KEY is not configured in Secrets yet. Add your key in Settings > Secrets to process posts.',
    };
  }
  if (pool.isPaused()) {
    const status = pool.getStatus();
    return {
      amharicText: null,
      statusCode: status.pauseReason === 'rate_limit' ? 429 : 503,
      paused: true,
      rateLimited: status.pauseReason === 'rate_limit',
      error:
        status.message ||
        'Operations are paused. Resume to continue translating posts.',
    };
  }

  const baseKey = normalizeTextCacheKey(trimmed);
  const cacheKey = skipCoherenceAudit ? `${baseKey}::stage2` : baseKey;
  const existingTask = inFlightTranslations.get(cacheKey);
  if (existingTask) {
    return existingTask;
  }

  const lengthInfo = computeLengthGuidance(cleanedSource);
  const turn1Prompt = [
    'STAGE 1 — Filter, Strip Unrelated Bottom Ads, & Translate Line-by-Line into Clean Native Football English:',
    'Carefully inspect the source post before translating:',
    '1) REJECT (`rejected: true`) if the entire post is a pure advertisement, crypto-casino/betting promo (e.g. Rainbet, Rubet, 1xBet, Melbet), referral spam, channel promotion, or meaningless UI/0-content post.',
    '2) If it is real sports/football news, strip ONLY unrelated bottom sponsor/betting/casino footers or UI artifacts (`Show more`, `Show less`, `photo`, `post media`) while preserving legitimate news attribution/handles and opening emojis/labels.',
    '3) Detect `isEnglishSource`: true ONLY if the meaningful news body is already purely in English; false if Russian, Arabic, Persian/Farsi, Spanish, French, Italian, German, Portuguese, or mixed-language.',
    '4) Translate completely and line by line into crisp, idiomatic, native football English (`englishText`). Resolve ALL idioms and ALL person, journalist, player, coach, and club names accurately into standard English FIRST (e.g., Самуэль Лакхерст -> Samuel Luckhurst, Сэм Лакхерст -> Sam Luckhurst, Кэтрин Уолш -> Kathryn Walsh, Джейсон Уилкокс -> Jason Wilcox, Джон Чепмен -> John Chapman, Джейми Каррагер -> Jamie Carragher, Маурисио Почеттино -> Mauricio Pochettino). Keep every line break and keep direct quotes in exact 1st/2nd person inside "...".',
    '5) Internal Memory Summary (for downstream weekly deduplication & linking only—NEVER put into the translated text): produce a crisp, uniquely expressible, non-vague 2–3 sentence `memorySummary` detailing exact WHO said/did WHAT, exact numbers/fees/scores/dates, WHICH journalist/outlet reported it (`reportedBy`), atomic facts (`memoryClaims`), distinctive markers (`uniqueMarkers`), normalized English `memoryEntities`, `sourceKind` (`breaking`, `transfer`, `coach_quote`, `pundit_quote`, `club_news`, `match_report`, `stat_milestone`, `opinion`, `other`), and a concise hyphenated `storyKey`.',
    `Faithfulness & line discipline: ${lengthInfo.guidance}`,
    `\nSource post:\n${cleanedSource}`,
  ].join('\n\n');

  const task = (async (): Promise<EditorialTranslationResult> => {
    const result = await pool.executeWithFallback(async (apiKey, _keyIndex, reportUsage) => {
      const ai = createAiClientForKey(apiKey);
      const stage1SystemInstruction = buildTranslationSystemInstruction();
      const stage2SystemInstruction = buildStage2AmharicSystemInstruction();

      const turn1Schema = {
        type: Type.OBJECT,
        properties: {
          reasoningNotes: {
            type: Type.STRING,
            description:
              'Brief internal check: whether post is pure ad spam, source language, and exact English spellings for every person/journalist/club.',
          },
          rejected: {
            type: Type.BOOLEAN,
            description:
              'True ONLY if the post is purely an advertisement, betting/casino promo, spam, or empty non-news content.',
          },
          rejectReason: {
            type: Type.STRING,
            description: 'Brief reason if rejected, otherwise empty string.',
          },
          isEnglishSource: {
            type: Type.BOOLEAN,
            description: 'True if the original news body was already written in English.',
          },
          englishText: {
            type: Type.STRING,
            description:
              'Clean, complete, line-by-line native football English translation with accurate English person/club spellings, natural idioms, and stripped bottom ads.',
          },
          memorySummary: {
            type: Type.STRING,
            description:
              'Uniquely expressible, non-vague 2-3 sentence factual English summary of the post (exact who, what specific event/claim/quote, which journalist/outlet, key figures/dates) for rolling weekly memory.',
          },
          memoryEntities: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Normalized English names of players, coaches, clubs, journalists, outlets, and competitions.',
          },
          memoryClaims: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Short atomic factual claims or quote topics inside the post.',
          },
          uniqueMarkers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Distinctive concrete anchors (fees, scores, contract years, dates, stat figures, or signature quote snippets) that uniquely identify this post.',
          },
          reportedBy: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Primary journalist(s) or outlet(s) credited (e.g. ["Fabrizio Romano"], ["David Ornstein"]). Empty if none.',
          },
          sourceKind: {
            type: Type.STRING,
            description: 'One of: breaking, transfer, coach_quote, pundit_quote, club_news, match_report, stat_milestone, opinion, other.',
          },
          storyKey: {
            type: Type.STRING,
            description: 'Short lowercase hyphenated topic slug (e.g. man-utd-bryan-mbeumo-transfer).',
          },
        },
        required: [
          'reasoningNotes',
          'rejected',
          'rejectReason',
          'isEnglishSource',
          'englishText',
          'memorySummary',
          'memoryEntities',
          'memoryClaims',
          'uniqueMarkers',
          'reportedBy',
          'sourceKind',
          'storyKey',
        ],
      };

      let useThinkingConfig = true;
      let turn1Response;
      try {
        turn1Response = await ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: turn1Prompt,
          config: {
            systemInstruction: stage1SystemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            responseMimeType: 'application/json',
            responseSchema: turn1Schema,
          },
        });
      } catch (err) {
        if (!isThinkingUnsupportedError(err)) {
          throw err;
        }
        useThinkingConfig = false;
        turn1Response = await ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: turn1Prompt,
          config: {
            systemInstruction: stage1SystemInstruction,
            responseMimeType: 'application/json',
            responseSchema: turn1Schema,
          },
        });
      }

      reportUsage({ tokens: turn1Response.usageMetadata?.totalTokenCount ?? 0 });

      const turn1 = JSON.parse((turn1Response.text ?? '{}').trim()) as {
        rejected?: boolean;
        rejectReason?: string;
        isEnglishSource?: boolean;
        englishText?: string;
        memorySummary?: string;
        memoryEntities?: unknown;
        memoryClaims?: unknown;
        uniqueMarkers?: unknown;
        reportedBy?: unknown;
        sourceKind?: string;
        storyKey?: string;
      };

      const cleanedEnglish = stripUnrelatedBottomAds(turn1.englishText ?? '');
      if (turn1.rejected || !cleanedEnglish) {
        return {
          amharicText: '',
          englishText: '',
          isEnglishSource: Boolean(turn1.isEnglishSource),
          rejected: true,
          rejectReason:
            turn1.rejectReason?.trim() || 'Pure advertisement or non-news post ignored.',
        } satisfies CachedTranslationEntry;
      }

      const extractedMemory: TranslationMemoryMetadata = {
        summary:
          (typeof turn1.memorySummary === 'string' && turn1.memorySummary.trim()) ||
          cleanedEnglish.slice(0, 280),
        entities: Array.isArray(turn1.memoryEntities)
          ? turn1.memoryEntities.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).slice(0, 18)
          : [],
        claims: Array.isArray(turn1.memoryClaims)
          ? turn1.memoryClaims.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 10)
          : [],
        uniqueMarkers: Array.isArray(turn1.uniqueMarkers)
          ? turn1.uniqueMarkers.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).slice(0, 10)
          : [],
        reportedBy: normalizeSourceList(turn1.reportedBy),
        sourceKind: normalizeMemorySourceKind(turn1.sourceKind),
        storyKey: normalizeStoryKey(turn1.storyKey, cleanedEnglish),
      };

      const stage2LengthInfo = computeLengthGuidance(cleanedEnglish);
      const turn2Prompt = [
        'STAGE 2 — Translate ONLY this Verified Clean English into Very Natural Everyday Spoken Ethiopian Amharic:',
        `English text to translate:\n${cleanedEnglish}`,
        'CRITICAL RULES (READ CAREFULLY BEFORE WRITING):',
        '1) Translate ONLY from the English text above—do NOT use stiff textbook phrasing or robotic word-for-word calques. Express EVERY line, detail, joke, and nuance naturally the way real Ethiopian football fans and sports journalists actually talk every day, bridging the English-to-Amharic gap completely while preserving exact meaning and line breaks.',
        '2) CASUAL SINGULAR (`he` / `she`) — NO FORMAL HONORIFICS: For a single person (player, coach, fan, journalist) or single club, use simple casual singular verbs (`ቢያደርገውም` / `ብታደርገውም`, `ጽፏል`, `አለ`, `ቀለደ`, `አጋራ`) — NEVER stiff polite plural honorifics like `ቢያደርጉትም`, `ሲሉ ጽፈውበታል`, `ሆነዋል`, or `ተናግረዋል` unless there are genuinely multiple people (`they`).',
        '3) DIRECT QUOTES STAY DIRECT: Keep quoted speech inside «...» or "..." strictly in 1st/2nd person (`እኔ / እኛ`), never 3rd-person indirect reporting.',
        '4) CHECK CONCRETE VERBS & SPELLING (ZERO BROKEN WORDS):',
        '   - Concrete meanings must match reality: "mowing the lawn" = `ሳሩን ማጨድ` (`ሳሩን በፍጥነት እያጨድን ነው`), NEVER `ሜዳውን እየቀለጥን`!',
        '   - Complete words with zero dropped letters: `ፀጉሩን እንደሚላጭ` or `ፀጉሩን መቆረጥ`, NEVER broken `እንደሚላ`!',
        '   - Pure Ethiopic script only (ZERO Georgian `ჯ`, Bengali `ে`, Greek `γ`, Arabic `ح`, Cyrillic, or stray trailing characters).',
        '   - `head coach` / `manager` = `አሰልጣኝ` / `ዋና አሰልጣኝ` (NEVER `አሰልቺ` or `ሰልጣኝ`), `relegation` = `መውረድ`, `summer` = `በጋ`, `winter` = `ክረምት`.',
        '   - Spaced names: `ሳሙኤል ላክኸርስት`, `ሳም ላክኸርስት`, `ካትሪን ዎልሽ`, `ጄሰን ዊልኮክስ`, `ጆን ቻፕማን`, `ጄሚ ካራገር`, `ማውሪሲዮ ፖቼቲኖ`.',
        '   - ZERO parenthetical translator notes, ZERO bottom ads, and ZERO calques (`Champions League` -> `ቻምፕየንስ ሊግ`, `Premier League` -> `ፕሪምየር ሊግ`).',
        `Line preservation: ${stage2LengthInfo.guidance}`,
      ].join('\n\n');

      const turn2Schema = {
        type: Type.OBJECT,
        properties: {
          selfReviewNotes: {
            type: Type.STRING,
            description:
              'Brief self-audit verifying casual everyday Ethiopian Amharic flow, simple he/she singular verbs (no formal ቢያደርጉትም), exact English meaning, complete words, spaced names, 1st/2nd-person quotes, and pure Ethiopic script.',
          },
          amharicText: {
            type: Type.STRING,
            description:
              'Final natural everyday conversational Ethiopian Amharic translation of the English text, preserving exact meaning, line breaks, casual he/she singular verbs, pure Ethiopic script, and zero broken words or calques.',
          },
        },
        required: ['selfReviewNotes', 'amharicText'],
      };

      let turn2Response;
      try {
        turn2Response = await ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: turn2Prompt,
          config: {
            systemInstruction: stage2SystemInstruction,
            ...(useThinkingConfig ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } } : {}),
            responseMimeType: 'application/json',
            responseSchema: turn2Schema,
          },
        });
      } catch (err) {
        if (!useThinkingConfig || !isThinkingUnsupportedError(err)) {
          reportUsage({ extraRequests: 1 });
          throw err;
        }
        turn2Response = await ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: turn2Prompt,
          config: {
            systemInstruction: stage2SystemInstruction,
            responseMimeType: 'application/json',
            responseSchema: turn2Schema,
          },
        });
      }

      reportUsage({
        extraRequests: 1,
        tokens: turn2Response.usageMetadata?.totalTokenCount ?? 0,
      });

      const turn2 = JSON.parse((turn2Response.text ?? '{}').trim()) as {
        amharicText?: string;
      };
      const cleanedAmharic = turn2.amharicText
        ? applyDeterministicCoherenceFixes(turn2.amharicText)
        : '';
      if (!cleanedAmharic) {
        throw new Error('Translation response was empty.');
      }

      return {
        amharicText: cleanedAmharic,
        englishText: cleanedEnglish,
        isEnglishSource: Boolean(turn1.isEnglishSource),
        memory: extractedMemory,
        rejected: false,
      } satisfies CachedTranslationEntry;
    });

    if (result.ok && result.value) {
      if (result.value.rejected) {
        processedPostCache.set(trimmed, result.value);
        return {
          amharicText: null,
          rejected: true,
          rejectReason: result.value.rejectReason,
        };
      }

      if (skipCoherenceAudit) {
        return {
          amharicText: result.value.amharicText,
          englishText: result.value.englishText,
          isEnglishSource: result.value.isEnglishSource,
          memory: result.value.memory,
        };
      }

      // Stage 3: Isolated Amharic Grammar, Coherence & Naturalness Auditor
      const coherencePass = await runCoherenceAuditAgent({
        pool,
        amharicText: result.value.amharicText,
        sourceText: cleanedSource,
        englishText: result.value.englishText,
        preserveFormatting: false,
      });

      if (coherencePass.aiWarning?.paused) {
        syncAiPauseToWorkspace(coherencePass.aiWarning);
      }

      const finalEntry: CachedTranslationEntry = {
        ...result.value,
        amharicText:
          coherencePass.ok && coherencePass.auditedAmharic
            ? coherencePass.auditedAmharic
            : result.value.amharicText,
      };

      processedPostCache.set(trimmed, finalEntry);
      return {
        amharicText: finalEntry.amharicText,
        englishText: finalEntry.englishText,
        isEnglishSource: finalEntry.isEnglishSource,
        memory: finalEntry.memory,
      };
    }

    if (result.paused) {
      syncAiPauseToWorkspace(result.status);
    }

    return {
      amharicText: null,
      error: result.error || 'Translation failed.',
      statusCode: result.statusCode ?? 502,
      paused: Boolean(result.paused),
      rateLimited: Boolean(result.rateLimited),
    };
  })();

  inFlightTranslations.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightTranslations.delete(cacheKey);
  }
}

async function processPulledPostsForFeed(
  rawPosts: PulledTelegramPost[],
  options?: { batchBudgetMs?: number }
): Promise<PulledTelegramPost[]> {
  return processPulledPostsWithBudget(
    rawPosts,
    (text) => translatePostWithEditorialSkill(text),
    {
      maxPosts: 25,
      maxTranslateCount: 10,
      concurrency: 1,
      perPostTimeoutMs: process.env.VERCEL ? 25_000 : 45_000,
      batchBudgetMs: options?.batchBudgetMs ?? (process.env.VERCEL ? 25_000 : 80_000),
      shouldAbortBatch: () => getSyncedGeminiPool().isPaused(),
    }
  );
}

// Runtime Telegram link state (tracks lastSyncedAt alongside live MTProto status)
let lastSyncedAt: string | null = null;

type WatchedChannelState = { refs: number; lastSignature: string | null };
const watchedChannels = new Map<string, WatchedChannelState>();
let watcherTimer: ReturnType<typeof setInterval> | null = null;
let watcherBusy = false;

function buildPostsSignature(
  posts: Array<{ id: string; text: string; mediaItems?: Array<{ url: string }> }>
): string {
  return posts
    .slice(0, 5)
    .map(
      (p) =>
        `${p.id}:${p.text}:${(p.mediaItems ?? []).map((m) => m.url).join(',')}`
    )
    .join('|');
}

function recordChannelSignature(channel: string, signature: string) {
  const existing = watchedChannels.get(channel);
  if (existing) {
    existing.lastSignature = signature;
  }
}

async function runWatcherTick() {
  if (watcherBusy || watchedChannels.size === 0 || getSyncedGeminiPool().isPaused()) return;
  watcherBusy = true;
  try {
    const channels = Array.from(watchedChannels.keys());
    const changed: string[] = [];

    for (const ch of channels) {
      const state = watchedChannels.get(ch);
      if (!state) continue;

      try {
        const mtResult = await fetchMtprotoOriginalMessages(ch, 5).catch(() => null);
        let sig: string | null = null;

        if (mtResult) {
          sig = buildPostsSignature(mtResult.posts);
        } else {
          const upstream = await fetch(`https://t.me/s/${ch}`, {
            redirect: 'manual',
            signal: AbortSignal.timeout(4500),
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Accept: 'text/html',
              'Cache-Control': 'no-cache',
              Pragma: 'no-cache',
            },
          }).catch(() => null);
          if (upstream && upstream.ok) {
            const html = await upstream.text();
            if (/tgme_channel_info|tgme_widget_message/i.test(html)) {
              const parsed = parseTelegramChannelHtml(html, ch);
              sig = buildPostsSignature(parsed.posts);
            }
          }
        }

        if (sig !== null) {
          if (state.lastSignature !== null && state.lastSignature !== sig) {
            changed.push(ch);
          }
          state.lastSignature = sig;
        }
      } catch {
        // Ignore transient per-channel watcher errors
      }
    }

    if (changed.length > 0) {
      for (const ch of changed) {
        channelPollCache.delete(ch);
      }
      notifyTelegramChannelUpdate(changed);
    }
  } finally {
    watcherBusy = false;
  }
}

function ensureWatcherRunning() {
  if (watchedChannels.size > 0 && !watcherTimer) {
    watcherTimer = setInterval(() => {
      void runWatcherTick();
    }, 12_000);
    setTimeout(() => {
      void runWatcherTick();
    }, 1_500);
  } else if (watchedChannels.size === 0 && watcherTimer) {
    clearInterval(watcherTimer);
    watcherTimer = null;
  }
}

const app = express();
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    status: 'healthy',
    timestamp: Date.now(),
    storage: wasmerStorage.getStatus(),
  });
});

app.get('/api/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    service: 'JournalistAI',
    uptime: process.uptime(),
    timestamp: Date.now(),
    storage: wasmerStorage.getStatus(),
  });
});

app.get('/api/telegram/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await syncSharedStateFromRemote(req, res);
    const status = await getMtprotoStatus();
    res.json({
      ...status,
      lastSyncedAt,
    });
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

app.get('/api/telegram/owner', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const { status, owner } = await getMtprotoStatusWithOwner();
  res.json({
    connected: Boolean(status.connected && owner),
    owner: owner
      ? {
          ...owner,
          role: 'owner',
          addedAt: Date.now(),
        }
      : null,
  });
});

app.post('/api/telegram/user', async (req, res) => {
  const rawInput = typeof req.body?.input === 'string' ? req.body.input : '';
  const parsed = parseTelegramUsernameInput(rawInput);
  if (!parsed.ok) {
    res.status(400).json({ valid: false, error: parsed.error });
    return;
  }

  try {
    await syncSharedStateFromRemote(req, res);
    const mtUser = await fetchMtprotoUserProfile(parsed.cleanUsername).catch(() => null);
    if (mtUser) {
      res.json({
        valid: true,
        ...mtUser,
        fetchedFromTelegram: true,
      });
      return;
    }

    const upstream = await fetch(`https://t.me/${parsed.cleanUsername}`, {
      signal: AbortSignal.timeout(2500),
      headers: { 'User-Agent': 'Mozilla/5.0' },
    }).catch(() => null);

    if (upstream && upstream.ok) {
      const html = await upstream.text();
      const ogTitle = html.match(
        /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i
      )?.[1];
      const ogDesc = html.match(
        /<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i
      )?.[1];
      const ogImage = html.match(
        /<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i
      )?.[1];

      const cleanTitle =
        ogTitle && !/telegram:\s*(contact|join)/i.test(ogTitle)
          ? decodeHtmlEntities(ogTitle).replace(/[✓✔☑]/g, '').trim()
          : '';

      res.json({
        valid: true,
        id: parsed.id,
        name: cleanTitle || parsed.formattedName,
        username: parsed.username,
        bio: ogDesc ? decodeHtmlEntities(ogDesc).trim() : '',
        avatarUrl:
          ogImage && ogImage.startsWith('https://')
            ? `/api/telegram/avatar?url=${encodeURIComponent(ogImage)}`
            : null,
        lastSeen: 'last seen recently',
        verified: /[✓✔☑]|verified-icon/i.test(html),
        fetchedFromTelegram: Boolean(cleanTitle),
      });
      return;
    }
  } catch {
    // Fall back cleanly when Telegram lookup is unavailable
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }

  res.json({
    valid: true,
    id: parsed.id,
    name: parsed.formattedName,
    username: parsed.username,
    bio: '',
    avatarUrl: null,
    lastSeen: 'last seen recently',
    verified: false,
    fetchedFromTelegram: false,
  });
});

const DEFAULT_TARGET_CHANNEL = (
  process.env.TELEGRAM_TARGET_CHANNEL || '@united_editor'
).trim();

const registeredInvites = new Map<string, TelegramUserProfile>();
let invitesInitialized = false;
let sharedWorkspaceState: SharedWorkspaceState = sharedSessionStore.loadSync().workspace;
sharedWorkspaceState.posts = sharedWorkspaceState.posts.filter((p) => !p.publishedToChannelAt);
sharedWorkspaceState.drafts = sanitizeDraftQueue(sharedWorkspaceState.drafts, {
  deletedDraftIds: sharedWorkspaceState.deletedDraftIds,
});
sharedWorkspaceState.rawQueue = sanitizeRawQueue(sharedWorkspaceState.rawQueue ?? [], {
  deletedPostIds: sharedWorkspaceState.deletedPostIds,
  existingPostIds: sharedWorkspaceState.posts.map((p) => p.id),
});
if (!sharedWorkspaceState.publisherConfig.targetChannel) {
  sharedWorkspaceState.publisherConfig = createDefaultPublisherConfig(DEFAULT_TARGET_CHANNEL);
}
if (sharedWorkspaceState.admins.length > 0) {
  syncRegisteredInvitesFromAdmins(sharedWorkspaceState.admins);
}

let storyMemories: StoryMemoryRecord[] = getCurrentWeekMemories(
  sharedSessionStore.loadSync().storyMemories ?? []
);

const publishGuard = new PublishGuard({
  onPersist: (claims) => wasmerStorage.savePublishClaims(claims),
});
publishGuard.hydrateFromClaims(wasmerStorage.loadPublishClaims());
publishGuard.seedPublishedRecords({
  targetChannel: sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL,
  drafts: sharedWorkspaceState.drafts,
  memories: storyMemories,
});

const initializedReinforcement = initializeReinforcementStore(
  wasmerStorage.loadReinforcementRules()
);
let reinforcementRules: ReinforcementRule[] = initializedReinforcement.rules;

function persistReinforcementRules(): void {
  void wasmerStorage.saveReinforcementRules(reinforcementRules).catch((err) => {
    console.warn('[Reinforce] Failed to persist reinforcement rules:', err);
  });
}

if (initializedReinforcement.needsSave) {
  persistReinforcementRules();
}

let agiReflections: AgiReflectionNote[] = wasmerStorage
  .loadAgiReflections()
  .map((raw) => sanitizeAgiReflectionNote(raw))
  .filter((note): note is AgiReflectionNote => note !== null)
  .slice(0, 40);

function persistAgiReflections(): void {
  void wasmerStorage.saveAgiReflections(agiReflections).catch((err) => {
    console.warn('[AGI Reflections] Failed to persist reflections:', err);
  });
}

// Register runtime provider so every AI stage obeys active `/reinforce` rules
// without introducing circular imports between prompts.ts and reinforcement.ts.
setReinforcementBlockProvider((stage) =>
  renderReinforcementPromptBlock(reinforcementRules, stage)
);

let reinforceMutex: Promise<void> = Promise.resolve();
function withReinforceLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = reinforceMutex;
  let release!: () => void;
  reinforceMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(release);
}

let memoryVerdictMutex: Promise<void> = Promise.resolve();

function withMemoryVerdictLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = memoryVerdictMutex;
  let release!: () => void;
  memoryVerdictMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev
    .catch(() => {})
    .then(fn)
    .finally(() => release());
}

function persistWorkspaceState() {
  void sharedSessionStore.updateWorkspace(sharedWorkspaceState);
}

function removePublishedPostsFromServerWorkspace(rawIds: Array<string | null | undefined>) {
  const removeIds = Array.from(
    new Set(rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  );
  if (removeIds.length === 0) return;
  const removeSet = new Set(removeIds);
  const nextDeleted = Array.from(
    new Set([...(sharedWorkspaceState.deletedPostIds ?? []), ...removeIds])
  ).slice(-300);
  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    posts: sharedWorkspaceState.posts.filter((p) => !removeSet.has(p.id)),
    rawQueue: (sharedWorkspaceState.rawQueue ?? []).filter((q) => !removeSet.has(q.id)),
    deletedPostIds: nextDeleted,
  };
}

function pulledPostToServerNewsPost(accepted: PulledTelegramPost): NewsPost {
  const amharicBody = (accepted.processedText ?? accepted.text ?? '').trim();
  const originalBody = (accepted.originalText ?? accepted.text ?? '').trim();
  return {
    id: accepted.id,
    channelId: accepted.channelId,
    sourceName: accepted.channelName,
    sourceHandle: accepted.channelHandle,
    verified: accepted.verified,
    forwardedFrom: accepted.forwardedFrom,
    timestamp: accepted.timestamp || 'now',
    amharicText: amharicBody,
    englishText: accepted.englishText,
    isEnglishSource: accepted.isEnglishSource,
    originalText: originalBody,
    mediaItems: accepted.mediaItems,
    upCount: 0,
    downCount: 0,
    vote: null,
    bookmarked: false,
    viewsCount: 0,
    viewed: false,
    comments: [],
    adjusted: false,
    telegramMessageId: accepted.messageId,
    rawPulled: false,
    postedAtMs: accepted.postedAtMs,
    editorialVerdict: accepted.editorialVerdict,
    polisherMode: accepted.polisherMode,
    polisherDirective: accepted.polisherDirective,
    storyThreadId: accepted.storyThreadId,
    memoryId: accepted.memoryId,
  };
}

function persistStoryMemories() {
  storyMemories = getCurrentWeekMemories(storyMemories);
  void sharedSessionStore.updateStoryMemories(storyMemories);
}

function isSecureRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

function setOwnerSessionBackupCookie(
  req: express.Request,
  res: express.Response,
  sessionStr: string | null | undefined
) {
  const token = sessionStr ? encryptSessionBackupToken(sessionStr) : '';
  if (!token) return;
  const attrs = [
    `${TELEGRAM_BACKUP_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    isSecureRequest(req) ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=2592000',
  ];
  if (isSecureRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function clearOwnerSessionBackupCookie(req: express.Request, res: express.Response) {
  const attrs = [
    `${TELEGRAM_BACKUP_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    isSecureRequest(req) ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function setClientSessionCookie(
  req: express.Request,
  res: express.Response,
  sessionId: string
) {
  const attrs = [
    `${CLIENT_SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    isSecureRequest(req) ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=2592000',
  ];
  if (isSecureRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function clearClientSessionCookie(req: express.Request, res: express.Response) {
  const attrs = [
    `${CLIENT_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    isSecureRequest(req) ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) {
    attrs.push('Secure');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function getClientSessionIdFromReq(req: express.Request): string {
  return (extractCookieValue(req.headers.cookie, CLIENT_SESSION_COOKIE_NAME) || '').trim();
}

async function resolveClientSessionForReq(
  req: express.Request
): Promise<ClientSessionRecord | null> {
  const cached = (req as express.Request & { resolvedClientSession?: ClientSessionRecord | null })
    .resolvedClientSession;
  if (cached !== undefined) {
    return cached;
  }
  const sid = getClientSessionIdFromReq(req);
  if (!sid) {
    (req as express.Request & { resolvedClientSession?: ClientSessionRecord | null }).resolvedClientSession = null;
    return null;
  }
  const session = await wasmerStorage.getClientSession(sid);
  (req as express.Request & { resolvedClientSession?: ClientSessionRecord | null }).resolvedClientSession = session;
  return session;
}

async function syncSharedStateFromRemote(
  req?: express.Request,
  res?: express.Response
): Promise<void> {
  await syncSessionStateFromRemoteIfNeeded();
  const storeWs = sharedSessionStore.getState().workspace;
  if (storeWs.updatedAt > sharedWorkspaceState.updatedAt) {
    sharedWorkspaceState = mergeWorkspaceStates(sharedWorkspaceState, storeWs, {
      allowAdminsReplace: storeWs.admins.length > 0,
      preferIncomingCollections: true,
    });
    if (sharedWorkspaceState.admins.length > 0) {
      syncRegisteredInvitesFromAdmins(sharedWorkspaceState.admins);
    }
    const remotePause = sharedWorkspaceState.aiOperationsPaused;
    if (
      remotePause &&
      (remotePause.pausedAt ?? 0) >= lastPoolPauseControlAt
    ) {
      if (remotePause.paused && !geminiKeyPool.isPaused()) {
        geminiKeyPool.pauseOperations(
          (remotePause.reason as GeminiPauseReason) || 'manual',
          remotePause.message || undefined
        );
      } else if (!remotePause.paused && geminiKeyPool.isPaused()) {
        geminiKeyPool.resumeOperations({ resetCooldowns: true });
      }
    }
  }
  const storeMemories = sharedSessionStore.getState().storyMemories ?? [];
  if (storeMemories.length > 0 && (storyMemories.length === 0 || storeWs.updatedAt >= sharedWorkspaceState.updatedAt)) {
    storyMemories = getCurrentWeekMemories([...storyMemories, ...storeMemories]);
  }
  if (req) {
    await resolveClientSessionForReq(req);
  }
  if (req && res) {
    const rawToken = extractCookieValue(req.headers.cookie, TELEGRAM_BACKUP_COOKIE_NAME);
    if (rawToken) {
      const decrypted = decryptSessionBackupToken(rawToken);
      if (decrypted) {
        if (isSessionStringInvalidated(decrypted)) {
          clearOwnerSessionBackupCookie(req, res);
        } else {
          rehydrateRuntimeSessionFromBackup(decrypted);
        }
      }
    }
  }
}

let runtimeBotTokenOverride: string | null = null;
let cachedBotProfile: { token: string; profile: TelegramBotProfile; cachedAt: number } | null = null;
let schedulerBusy = false;
let lastSchedulerCheckAt = 0;
let lastAutoChannelVerifyAt = 0;

function getEffectiveBotToken(): string {
  return (
    runtimeBotTokenOverride ||
    process.env.TELEGRAM_BOT_TOKEN ||
    process.env.TELEGRAM_BOT_API_TOKEN ||
    process.env.BOT_TOKEN ||
    ''
  ).trim();
}

async function autoVerifyTargetChannelIfNeeded(): Promise<void> {
  const token = getEffectiveBotToken();
  const targetChannel = (
    sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL
  ).trim();
  if (!token || !targetChannel) return;
  if (
    sharedWorkspaceState.publisherConfig.channelVerified &&
    sharedWorkspaceState.publisherConfig.botIsAdmin &&
    sharedWorkspaceState.publisherConfig.targetChannel
  ) {
    return;
  }
  const now = Date.now();
  if (now - lastAutoChannelVerifyAt < 30_000) return;
  lastAutoChannelVerifyAt = now;

  try {
    const verified = await verifyBotChannelAccess(token, targetChannel);
    const nextConfig = {
      ...sharedWorkspaceState.publisherConfig,
      targetChannel: verified.chatId || targetChannel,
      channelTitle: verified.title || targetChannel,
      channelVerified: Boolean(verified.ok),
      botIsAdmin: Boolean(verified.botIsAdmin),
    };
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      publisherConfig: nextConfig,
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
  } catch {
    // Ignore transient Telegram verification failures
  }
}

async function resolveCachedBotProfile(): Promise<{
  configured: boolean;
  source: 'env' | 'runtime' | 'none';
  bot: TelegramBotProfile | null;
  error?: string;
}> {
  const token = getEffectiveBotToken();
  const source = runtimeBotTokenOverride
    ? 'runtime'
    : token
      ? 'env'
      : 'none';
  if (!token) {
    return {
      configured: false,
      source: 'none',
      bot: null,
      error: 'TELEGRAM_BOT_TOKEN is not configured.',
    };
  }
  if (
    cachedBotProfile &&
    cachedBotProfile.token === token &&
    Date.now() - cachedBotProfile.cachedAt < 5 * 60_000
  ) {
    return { configured: true, source, bot: cachedBotProfile.profile };
  }
  const profileRes = await getTelegramBotProfile(token);
  if (profileRes.ok && profileRes.bot) {
    cachedBotProfile = { token, profile: profileRes.bot, cachedAt: Date.now() };
    return { configured: true, source, bot: profileRes.bot };
  }
  return {
    configured: true,
    source,
    bot: null,
    error: profileRes.error || 'Could not reach Telegram Bot API.',
  };
}

async function processDueScheduledDraftsOnServer(): Promise<number> {
  if (schedulerBusy || agiCycleBusy) return 0;
  const now = Date.now();
  if (now - lastSchedulerCheckAt < 5_000) return 0;
  lastSchedulerCheckAt = now;

  const botToken = getEffectiveBotToken();
  const targetChannel = sharedWorkspaceState.publisherConfig.targetChannel.trim();
  if (!botToken || !targetChannel) return 0;

  // Hard Ethiopian sleep gate: ZERO channel posts from 00:00 EAT (6:00 ሌሊት) until 07:00 EAT (1:00 ጠዋት).
  const workingHours = getEffectiveWorkingHours(sharedWorkspaceState.publisherConfig);
  const sleepState = getSleepWakePhase(now, {
    timezone: workingHours.timezone,
    workingStartHour: workingHours.startHour,
    workingEndHour: workingHours.endHour,
  });
  if (!sleepState.allowChannelPost) {
    return 0;
  }

  const dueDrafts = getDueScheduledDrafts(sharedWorkspaceState.drafts, now);
  if (dueDrafts.length === 0) return 0;

  schedulerBusy = true;
  let publishedCount = 0;
  try {
    // Publish strictly the next logical item in queue order per tick
    const nextDraft = dueDrafts[0];
    const bodyText = nextDraft.amharicText.trim() || nextDraft.sourceText.trim();
    if (!bodyText) return 0;

    // Hard single-post-ID & fingerprint guard before polishing/sending
    const preGuardCheck = publishGuard.isAlreadyPublished(
      {
        targetChannel,
        postIds: [nextDraft.id, nextDraft.sourcePostId],
        text: bodyText,
        mediaItems: nextDraft.mediaItems,
      },
      now
    );
    if (preGuardCheck.blocked) {
      if (preGuardCheck.reason === 'already_published') {
        const dropIds = [nextDraft.sourcePostId].filter((id): id is string => Boolean(id && id.trim()));
        removePublishedPostsFromServerWorkspace(dropIds);
        sharedWorkspaceState = {
          ...sharedWorkspaceState,
          drafts: sharedWorkspaceState.drafts.filter((d) => d.id !== nextDraft.id),
          deletedDraftIds: Array.from(
            new Set([...(sharedWorkspaceState.deletedDraftIds ?? []), nextDraft.id])
          ).slice(-300),
          updatedAt: Date.now(),
        };
        persistWorkspaceState();
      }
      return 0;
    }

    const linkedSourcePost = nextDraft.sourcePostId
      ? sharedWorkspaceState.posts.find((p) => p.id === nextDraft.sourcePostId)
      : undefined;
    const workingHours = getEffectiveWorkingHours(sharedWorkspaceState.publisherConfig);
    const originPostedAtMs = linkedSourcePost?.postedAtMs ?? nextDraft.updatedAt ?? now;
    const freshness = isFreshForTodayPublishing(originPostedAtMs, now, workingHours.timezone);
    if (!freshness.fresh) {
      // Never publish yesterday's or >24h-old scheduled drafts (e.g. 2-day-old lineup).
      // Drop them from the queue while keeping 7-day memory intact to prevent repeats.
      const dropIds = [nextDraft.sourcePostId].filter((id): id is string => Boolean(id && id.trim()));
      removePublishedPostsFromServerWorkspace(dropIds);
      sharedWorkspaceState = {
        ...sharedWorkspaceState,
        drafts: sharedWorkspaceState.drafts.filter((d) => d.id !== nextDraft.id),
        deletedDraftIds: Array.from(
          new Set([...(sharedWorkspaceState.deletedDraftIds ?? []), nextDraft.id])
        ).slice(-300),
        updatedAt: Date.now(),
      };
      persistWorkspaceState();
      return 0;
    }

    const pool = getSyncedGeminiPool();
    const verification = await withMemoryVerdictLock(async () =>
      runPreAgiCandidateVerification({
        pool,
        memories: storyMemories,
        publishedDrafts: sharedWorkspaceState.drafts.filter((d) => d.status === 'published'),
        sourcePost: linkedSourcePost,
        sourceDraft: nextDraft,
        nowMs: now,
        candidate: {
          itemId: `draft:${nextDraft.id}`,
          itemKind: 'draft',
          rawId: nextDraft.id,
          sourcePostId: nextDraft.sourcePostId,
          sourceHandle: nextDraft.sourceHandle || '@united_editor',
          sourceName: nextDraft.sourceName || 'Draft',
          postedAtMs: linkedSourcePost?.postedAtMs ?? nextDraft.updatedAt ?? now,
          ageMinutes: Math.max(
            0,
            Math.round((now - (linkedSourcePost?.postedAtMs ?? nextDraft.updatedAt ?? now)) / 60_000)
          ),
          viewsCount: nextDraft.sourceViewsCount ?? 0,
          amharicText: bodyText,
          sourceText: nextDraft.sourceText || bodyText,
          editorialVerdict: nextDraft.editorialVerdict,
          storyThreadId: nextDraft.storyThreadId,
          hasMedia: nextDraft.mediaItems.length > 0,
        },
      })
    );

    if (!verification.accepted) {
      const ignoredAt = Date.now();
      const removedPostIds = [nextDraft.sourcePostId].filter(
        (id): id is string => Boolean(id && id.trim())
      );
      sharedWorkspaceState = {
        ...sharedWorkspaceState,
        posts:
          removedPostIds.length > 0
            ? sharedWorkspaceState.posts.filter((p) => !removedPostIds.includes(p.id))
            : sharedWorkspaceState.posts,
        drafts: sharedWorkspaceState.drafts.filter((d) => d.id !== nextDraft.id),
        deletedDraftIds: Array.from(
          new Set([...(sharedWorkspaceState.deletedDraftIds ?? []), nextDraft.id])
        ).slice(-300),
        deletedPostIds:
          removedPostIds.length > 0
            ? Array.from(
                new Set([...(sharedWorkspaceState.deletedPostIds ?? []), ...removedPostIds])
              ).slice(-300)
            : sharedWorkspaceState.deletedPostIds,
        updatedAt: ignoredAt,
      };
      persistWorkspaceState();
      return 0;
    }

    const effectiveMode =
      nextDraft.polisherMode && nextDraft.polisherMode !== 'standard'
        ? (nextDraft.polisherMode as PolisherMode)
        : verification.polisherMode;
    const effectiveDirective =
      (nextDraft.polisherDirective || '').trim() || verification.polisherDirective;

    const polished = await runFinalJournalistAgent({
      pool,
      amharicText: bodyText,
      sourceText: nextDraft.sourceText,
      watermarkHandle: targetChannel,
      polisherMode: effectiveMode,
      polisherDirective: effectiveDirective,
    });
    const finalText =
      polished.ok && polished.polishedText ? polished.polishedText : bodyText;

    const claim = publishGuard.acquire({
      targetChannel,
      postIds: [nextDraft.id, nextDraft.sourcePostId],
      text: finalText,
      mediaItems: nextDraft.mediaItems,
    });
    if (!claim.allowed) {
      if (claim.reason === 'already_published') {
        const dropIds = [nextDraft.sourcePostId].filter((id): id is string => Boolean(id && id.trim()));
        removePublishedPostsFromServerWorkspace(dropIds);
        sharedWorkspaceState = {
          ...sharedWorkspaceState,
          drafts: sharedWorkspaceState.drafts.filter((d) => d.id !== nextDraft.id),
          deletedDraftIds: Array.from(
            new Set([...(sharedWorkspaceState.deletedDraftIds ?? []), nextDraft.id])
          ).slice(-300),
          updatedAt: Date.now(),
        };
        persistWorkspaceState();
      }
      return 0;
    }

    let result: Awaited<ReturnType<typeof publishToTelegramChannel>>;
    try {
      result = await publishToTelegramChannel({
        botToken,
        targetChannel,
        text: finalText,
        mediaItems: nextDraft.mediaItems,
        replyToMessageId: nextDraft.replyToMessageId ?? null,
        downloadMtprotoMediaFn: downloadMtprotoMessageMedia,
      });
    } catch (err) {
      publishGuard.markFailed(claim.keys, { uncertain: true });
      throw err;
    }

    if (!result.ok) {
      publishGuard.markFailed(claim.keys, {
        uncertain: isAmbiguousTelegramFailure(result.error),
      });
    }

    if (result.ok) {
      const sentAt = Date.now();
      publishGuard.markSent(claim.keys, result.messageId ?? null, sentAt);
      // Also record the raw pre-polish body fingerprint so re-polishing cannot duplicate
      publishGuard.seedPublishedRecords({
        targetChannel: result.chatId ?? targetChannel,
        drafts: [
          {
            ...nextDraft,
            amharicText: bodyText,
            status: 'published',
            publishedAt: sentAt,
            telegramMessageId: result.messageId ?? null,
          },
        ],
      });
      await withMemoryVerdictLock(async () => {
        const baseMem = verification.enrichedMemory;
        storyMemories = recordStoryMemory(storyMemories, {
          ...baseMem,
          amharicText: finalText,
          publishedToChannel: true,
          originalPostRef: buildOriginalPostPointer({
            ...(baseMem.originalPostRef ?? {
              postId: nextDraft.sourcePostId ?? nextDraft.id,
              channelHandle: normalizeChannelKey(nextDraft.sourceHandle || targetChannel),
              postedAtMs: linkedSourcePost?.postedAtMs ?? nextDraft.updatedAt ?? sentAt,
            }),
            publishedAtMs: sentAt,
            publishedTelegramMessageId: result.messageId ?? null,
          }),
        });
        persistStoryMemories();
      });

      const removedPostIds = [nextDraft.sourcePostId].filter(
        (id): id is string => Boolean(id && id.trim())
      );
      const removedSet = new Set(removedPostIds);
      const nextDeletedIds =
        removedPostIds.length > 0
          ? Array.from(
              new Set([...(sharedWorkspaceState.deletedPostIds ?? []), ...removedPostIds])
            ).slice(-300)
          : sharedWorkspaceState.deletedPostIds;

      sharedWorkspaceState = {
        ...sharedWorkspaceState,
        posts:
          removedSet.size > 0
            ? sharedWorkspaceState.posts.filter((p) => !removedSet.has(p.id))
            : sharedWorkspaceState.posts,
        rawQueue:
          removedSet.size > 0
            ? (sharedWorkspaceState.rawQueue ?? []).filter((q) => !removedSet.has(q.id))
            : sharedWorkspaceState.rawQueue,
        deletedPostIds: nextDeletedIds,
        drafts: sharedWorkspaceState.drafts.map((d) =>
          d.id === nextDraft.id
            ? {
                ...d,
                amharicText: finalText,
                status: 'published',
                publishedAt: sentAt,
                scheduledFor: null,
                queueOrder: undefined,
                pacingReason: undefined,
                telegramMessageId: result.messageId ?? null,
              }
            : d
        ),
        publisherConfig: {
          ...sharedWorkspaceState.publisherConfig,
          lastPublishedAt: sentAt,
        },
        updatedAt: sentAt,
      };
      persistWorkspaceState();
      publishedCount = 1;
    }
  } finally {
    schedulerBusy = false;
  }
  return publishedCount;
}

let agiCycleBusy = false;

async function runAutonomousAgiCycleOnServer(options?: {
  executeLive?: boolean;
  reason?: string;
  nowMs?: number;
}) {
  if (agiCycleBusy) {
    return {
      ok: true,
      ran: false,
      skipped: 'busy',
      agiState: sharedWorkspaceState.agiState ?? null,
    };
  }
  agiCycleBusy = true;
  try {
    const nowMs = options?.nowMs ?? Date.now();
    const pool = getSyncedGeminiPool();
    const botToken = getEffectiveBotToken();
    const targetChannel = (
      sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL
    ).trim();
    const workingHours = getEffectiveWorkingHours(sharedWorkspaceState.publisherConfig);
    const mtprotoConnected = Boolean(getMtprotoStatusSnapshot().connected);

    // Hard Ethiopian human sleep/wake schedule gate:
    // - 00:10–05:59 EAT (6:10–11:59 ሌሊት): CLOSED deep sleep — zero LLM calls, queue held untouched.
    // - 06:00–06:59 EAT (12:00–12:59 ጠዋት): pre-dawn prep — LLM dedup/reorder allowed, zero channel posts.
    // - 00:00–00:09 EAT (6:00–6:09 ሌሊት): midnight hard no-post stop — settle only, zero channel posts.
    const prevAgiState = sharedWorkspaceState.agiState;
    const sleepState = getSleepWakePhase(nowMs, {
      timezone: workingHours.timezone,
      workingStartHour: workingHours.startHour,
      workingEndHour: workingHours.endHour,
      morningGreetingSentDateKey: prevAgiState?.morningGreetingSentDateKey ?? null,
    });
    if (!sleepState.allowLlmCalls) {
      if (sharedWorkspaceState.agiState) {
        sharedWorkspaceState = {
          ...sharedWorkspaceState,
          agiState: {
            ...sharedWorkspaceState.agiState,
            lastTemporalNote: sleepState.noticeMessage,
          },
          updatedAt: nowMs,
        };
        persistWorkspaceState();
      }
      return {
        ok: true,
        ran: false,
        skipped: 'sleep_closed',
        sleepPhase: sleepState.phase,
        agiState: sharedWorkspaceState.agiState ?? null,
      };
    }

    const effectiveExecuteLive = options?.executeLive !== false && sleepState.allowChannelPost;

    // Daily Good Morning (FIRST post at 07:00 EAT / 1:00 ጠዋት) & Good Night (23:50–23:59 EAT / 5:50–5:59 ምሽት)
    // Dynamic AI-generated copy with exact 5 promo links; ZERO hardcoded greeting fallback.
    let morningGreetingSentDateKey = prevAgiState?.morningGreetingSentDateKey ?? null;
    let nightGreetingSentDateKey = prevAgiState?.nightGreetingSentDateKey ?? null;
    let recentGreetings = [...(prevAgiState?.recentGreetings ?? [])].slice(-6);
    if (
      effectiveExecuteLive &&
      Boolean(sharedWorkspaceState.publisherConfig.autonomousPostEnabled) &&
      Boolean(botToken) &&
      Boolean(targetChannel) &&
      !pool.isPaused() &&
      pool.hasKeys()
    ) {
      const clockNow = getTemporalContext(nowMs, {
        workingStartHour: workingHours.startHour,
        workingEndHour: workingHours.endHour,
        timezone: workingHours.timezone,
        morningGreetingSentDateKey,
      });
      const todayKey = clockNow.dateKey;
      const shouldSendMorning =
        sleepState.phase === 'active' &&
        clockNow.hour >= 7 &&
        clockNow.hour < 12 &&
        morningGreetingSentDateKey !== todayKey;
      const shouldSendNight =
        sleepState.phase === 'closing_grace' &&
        sleepState.allowChannelPost &&
        nightGreetingSentDateKey !== todayKey;
      const greetingKind: DailyGreetingKind | null = shouldSendMorning
        ? 'morning'
        : shouldSendNight
          ? 'night'
          : null;

      if (greetingKind) {
        const canonicalId = `daily-greeting:${greetingKind}:${todayKey}`;
        const preCheck = publishGuard.isAlreadyPublished(
          { targetChannel, postIds: [canonicalId], text: canonicalId },
          nowMs
        );
        if (!preCheck.blocked) {
          const todaysStories =
            greetingKind === 'night'
              ? collectTodaysPublishedStories({
                  drafts: sharedWorkspaceState.drafts,
                  storyMemories,
                  dateKey: todayKey,
                  timezone: workingHours.timezone,
                })
              : [];
          const greeting = await generateDailyGreetingPost({
            kind: greetingKind,
            pool,
            dateKey: todayKey,
            targetChannel,
            todaysStories,
            recentGreetings,
          });
          if (greeting.ok && greeting.text) {
            const claim = publishGuard.acquire({
              targetChannel,
              postIds: [canonicalId],
              text: greeting.text,
            });
            if (claim.allowed) {
              try {
                const pub = await publishToTelegramChannel({
                  botToken,
                  targetChannel,
                  text: greeting.text,
                  mediaItems: [],
                });
                if (pub.ok) {
                  publishGuard.markSent(claim.keys, pub.messageId ?? null, nowMs);
                  if (greetingKind === 'morning') {
                    morningGreetingSentDateKey = todayKey;
                  } else {
                    nightGreetingSentDateKey = todayKey;
                  }
                  recentGreetings = [...recentGreetings, greeting.text.slice(0, 320)].slice(-6);
                  sharedWorkspaceState = {
                    ...sharedWorkspaceState,
                    publisherConfig: {
                      ...sharedWorkspaceState.publisherConfig,
                      lastPublishedAt: nowMs,
                    },
                    agiState: {
                      ...(sharedWorkspaceState.agiState ?? {
                        adminTitle: AGI_ADMIN_TITLE,
                        lastCycleAt: nowMs,
                        lastCycleSummary: null,
                        lastTemporalNote: null,
                        publishedTodayCount: 0,
                        nextScheduledAt: null,
                        recentDecisions: [],
                      }),
                      morningGreetingSentDateKey,
                      nightGreetingSentDateKey,
                      recentGreetings,
                    },
                    updatedAt: nowMs,
                  };
                  persistWorkspaceState();
                } else {
                  publishGuard.markFailed(claim.keys, {
                    uncertain: isAmbiguousTelegramFailure(pub.error),
                  });
                }
              } catch {
                publishGuard.markFailed(claim.keys, { uncertain: true });
              }
            }
          }
        } else if (preCheck.reason === 'already_published') {
          if (greetingKind === 'morning') morningGreetingSentDateKey = todayKey;
          else nightGreetingSentDateKey = todayKey;
        }
      }
    }

    const { publishedIds, publishedFingerprints } = publishGuard.getPublishedSetsForChannel(
      targetChannel,
      nowMs
    );

    const rawCandidates = buildCandidatePool({
      posts: sharedWorkspaceState.posts,
      drafts: sharedWorkspaceState.drafts,
      nowMs,
      publishedIds,
      publishedFingerprints,
      timezone: workingHours.timezone,
      maxCandidates: MAX_CANDIDATE_POOL_SIZE,
    });

    // Dedicated Pre-AGI Loop Verification Agent runs strictly BEFORE the AGI Director's verdict
    const preAgiLoop = await withMemoryVerdictLock(async () => {
      const result = await runPreAgiVerificationLoop({
        pool,
        candidates: rawCandidates,
        storyMemories,
        posts: sharedWorkspaceState.posts,
        drafts: sharedWorkspaceState.drafts,
        nowMs,
        timezone: workingHours.timezone,
        maxCandidates: MAX_CANDIDATE_POOL_SIZE,
      });
      storyMemories = result.updatedMemories;
      persistStoryMemories();
      return result;
    });

    if (preAgiLoop.aiWarning?.paused) {
      syncAiPauseToWorkspace(preAgiLoop.aiWarning);
    }

    const director = await runAgiAutonomousDirector({
      pool,
      targetChannel,
      posts: sharedWorkspaceState.posts,
      drafts: sharedWorkspaceState.drafts,
      storyMemories,
      lastPublishedAt: sharedWorkspaceState.publisherConfig.lastPublishedAt,
      defaultGapMinutes: sharedWorkspaceState.publisherConfig.defaultGapMinutes || 120,
      workingStartHour: workingHours.startHour,
      workingEndHour: workingHours.endHour,
      workingTimezone: workingHours.timezone,
      autonomousPostEnabled: Boolean(sharedWorkspaceState.publisherConfig.autonomousPostEnabled),
      botConfigured: Boolean(botToken),
      botIsAdmin: Boolean(sharedWorkspaceState.publisherConfig.botIsAdmin),
      mtprotoConnected,
      nowMs,
      preVerifiedCandidates: preAgiLoop.approvedCandidates,
      publishedIds,
      publishedFingerprints,
      recentReflections: agiReflections,
    });

    if (director.newReflection) {
      agiReflections = upsertAgiReflectionNotes(agiReflections, director.newReflection);
      persistAgiReflections();
    }

    if (director.aiWarning?.paused) {
      syncAiPauseToWorkspace(director.aiWarning);
    }

    const postById = new Map(sharedWorkspaceState.posts.map((p) => [p.id, p]));
    const draftById = new Map(sharedWorkspaceState.drafts.map((d) => [d.id, d]));

    let nextDrafts: DraftPost[] = [...sharedWorkspaceState.drafts];
    const removedPostIds: string[] = [];
    const removedDraftIds: string[] = [];
    const decisionRecords: AgiDecisionRecord[] = [];
    let publishedNowCount = 0;
    let lastPublishedAtNext = sharedWorkspaceState.publisherConfig.lastPublishedAt;

    // Immediately drop & tombstone items rejected by the Pre-AGI Loop Verification Agent
    for (const rejected of preAgiLoop.rejectedItems) {
      const cand = rejected.candidate;
      if (cand.itemKind === 'post') {
        removedPostIds.push(cand.rawId);
      } else {
        removedDraftIds.push(cand.rawId);
        if (cand.sourcePostId) {
          removedPostIds.push(cand.sourcePostId);
        }
      }
      decisionRecords.push(
        toAgiDecisionRecord({
          decision: {
            itemId: cand.itemId,
            itemKind: cand.itemKind,
            action: 'skip_reject',
            urgency: 'low',
            preferredDaypart: 'off_hours',
            scheduledForMs: null,
            queueOrder: 0,
            reasoning: `[Pre-AGI Verdict: ${rejected.verdict}] ${rejected.reason}`,
          },
          previewText: cand.amharicText || cand.sourceText,
          executed: true,
          decidedAt: nowMs,
        })
      );
    }

    const watermarkTarget = targetChannel || DEFAULT_TARGET_CHANNEL;
    const expectedWatermark = normalizeWatermarkHandle(watermarkTarget);

    const upsertDraftEntry = (draftItem: DraftPost) => {
      const idx = nextDrafts.findIndex(
        (d) =>
          d.id === draftItem.id ||
          (draftItem.sourcePostId && d.sourcePostId === draftItem.sourcePostId)
      );
      if (idx >= 0) {
        nextDrafts[idx] = { ...nextDrafts[idx], ...draftItem, id: nextDrafts[idx].id };
      } else {
        nextDrafts.unshift(draftItem);
      }
    };

    for (const decision of director.decisions) {
      const rawId = decision.itemId.replace(/^(?:post|draft):/, '');
      const sourcePost = decision.itemKind === 'post' ? postById.get(rawId) : undefined;
      const existingDraft = decision.itemKind === 'draft' ? draftById.get(rawId) : undefined;
      if (!sourcePost && !existingDraft) continue;

      const preVerification = preAgiLoop.verificationsByItemId.get(decision.itemId);
      const bodyText = (
        sourcePost?.amharicText ||
        existingDraft?.amharicText ||
        sourcePost?.originalText ||
        existingDraft?.sourceText ||
        ''
      ).trim();
      const sourceText = (sourcePost?.originalText || existingDraft?.sourceText || bodyText).trim();
      const mediaItems = sourcePost?.mediaItems ?? existingDraft?.mediaItems ?? [];
      const sourceHandle =
        sourcePost?.sourceHandle || existingDraft?.sourceHandle || watermarkTarget;
      const sourceName = sourcePost?.sourceName || existingDraft?.sourceName || 'Channel';
      const sourcePostId = sourcePost?.id || existingDraft?.sourcePostId;
      const sourceViewsCount = sourcePost?.viewsCount ?? existingDraft?.sourceViewsCount;
      const storyThreadId =
        preVerification?.storyThreadId || sourcePost?.storyThreadId || existingDraft?.storyThreadId;
      const editorialVerdict =
        preVerification?.verdict || sourcePost?.editorialVerdict || existingDraft?.editorialVerdict;

      if (!bodyText) continue;

      if (decision.action === 'skip_reject') {
        if (sourcePost) {
          removedPostIds.push(sourcePost.id);
        }
        if (existingDraft) {
          removedDraftIds.push(existingDraft.id);
          if (existingDraft.sourcePostId) {
            removedPostIds.push(existingDraft.sourcePostId);
          }
        }
        decisionRecords.push(
          toAgiDecisionRecord({
            decision,
            previewText: bodyText,
            executed: true,
            decidedAt: nowMs,
          })
        );
        continue;
      }

      // HARD FRESHNESS GUARD: Only today's news within the last 24 hours may be posted or scheduled.
      const originPostedAtMs = sourcePost?.postedAtMs ?? existingDraft?.updatedAt ?? nowMs;
      const itemFreshness = isFreshForTodayPublishing(
        originPostedAtMs,
        nowMs,
        workingHours.timezone
      );
      if (!itemFreshness.fresh) {
        if (sourcePost) removedPostIds.push(sourcePost.id);
        if (existingDraft) {
          removedDraftIds.push(existingDraft.id);
          if (existingDraft.sourcePostId) removedPostIds.push(existingDraft.sourcePostId);
        }
        decisionRecords.push(
          toAgiDecisionRecord({
            decision: {
              ...decision,
              action: 'skip_reject',
              scheduledForMs: null,
              queueOrder: 0,
              reasoning: `[Hard Freshness Guard] Blocked ${decision.action}: ${itemFreshness.postDateKey} (${itemFreshness.ageHours}h old) is outside today (${itemFreshness.todayDateKey}) / 24h window. Kept in 7-day memory only.`,
            },
            previewText: bodyText,
            executed: true,
            decidedAt: nowMs,
          })
        );
        continue;
      }

      // Self-aware in-place upgrade: edit an already-published Telegram post when a duplicate
      // carries strictly better verified details (runs BEFORE duplicate skip guard, never double-posts).
      if (
        decision.action === 'edit_existing' &&
        decision.targetTelegramMessageId &&
        decision.editedPostText
      ) {
        const canEditLive =
          effectiveExecuteLive &&
          Boolean(sharedWorkspaceState.publisherConfig.autonomousPostEnabled) &&
          Boolean(botToken) &&
          Boolean(targetChannel) &&
          sleepState.allowChannelPost;

        let editExecuted = false;
        let editNote = decision.reasoning;
        if (canEditLive) {
          const editTargetText = decision.editedPostText.includes(expectedWatermark)
            ? decision.editedPostText
            : applyBottomWatermark(decision.editedPostText, watermarkTarget);
          const publishedDraftMatch = sharedWorkspaceState.drafts.find(
            (d) => d.telegramMessageId === decision.targetTelegramMessageId
          );
          const editRes = await editTelegramChannelMessage({
            botToken,
            chatId: targetChannel,
            messageId: decision.targetTelegramMessageId,
            text: editTargetText,
            hasMedia: Boolean(publishedDraftMatch?.mediaItems?.length),
          });
          if (editRes.ok) {
            editExecuted = true;
            if (decision.targetMemoryId) {
              await withMemoryVerdictLock(async () => {
                storyMemories = storyMemories.map((m) =>
                  m.id === decision.targetMemoryId
                    ? { ...m, amharicText: editTargetText }
                    : m
                );
                persistStoryMemories();
              });
            }
            if (sourcePost) removedPostIds.push(sourcePost.id);
            if (existingDraft) {
              removedDraftIds.push(existingDraft.id);
              if (existingDraft.sourcePostId) removedPostIds.push(existingDraft.sourcePostId);
            }
          } else {
            editNote = `[Edit skipped: ${editRes.error || 'Telegram edit failed'}] ${decision.reasoning}`;
          }
        } else if (!sleepState.allowChannelPost) {
          editNote = `[Edit deferred for waking hours] ${decision.reasoning}`;
        }

        decisionRecords.push(
          toAgiDecisionRecord({
            decision: { ...decision, reasoning: editNote },
            previewText: decision.editedPostText,
            executed: editExecuted,
            decidedAt: nowMs,
          })
        );
        continue;
      }

      // HARD CODE GUARD: Even if the model tries to post_now, reply_continue, schedule_slot, or hold_for_window
      // an already-published post ID or duplicate fingerprint, reject it permanently.
      const guardCheck = publishGuard.isAlreadyPublished(
        {
          targetChannel: watermarkTarget,
          postIds: [sourcePost?.id, existingDraft?.id, existingDraft?.sourcePostId],
          text: bodyText,
          mediaItems,
        },
        nowMs
      );
      if (guardCheck.blocked && guardCheck.reason === 'already_published') {
        if (sourcePost) removedPostIds.push(sourcePost.id);
        if (existingDraft) {
          removedDraftIds.push(existingDraft.id);
          if (existingDraft.sourcePostId) removedPostIds.push(existingDraft.sourcePostId);
        }
        decisionRecords.push(
          toAgiDecisionRecord({
            decision: {
              ...decision,
              action: 'skip_reject',
              scheduledForMs: null,
              queueOrder: 0,
              reasoning: `[Hard Dedup Guard] Blocked re-${decision.action}: already published to ${watermarkTarget}.`,
            },
            previewText: bodyText,
            executed: true,
            decidedAt: nowMs,
          })
        );
        continue;
      }
      if (guardCheck.blocked) {
        continue;
      }

      const isImmediateDispatch =
        decision.action === 'post_now' ||
        (decision.action === 'reply_continue' &&
          (!decision.scheduledForMs || decision.scheduledForMs <= nowMs));

      if (isImmediateDispatch && sleepState.allowChannelPost) {
        const canSendLive =
          effectiveExecuteLive &&
          Boolean(sharedWorkspaceState.publisherConfig.autonomousPostEnabled) &&
          Boolean(botToken) &&
          Boolean(targetChannel);

        if (canSendLive) {
          const finalText = bodyText.includes(expectedWatermark)
            ? bodyText
            : applyBottomWatermark(bodyText, watermarkTarget);
          const claim = publishGuard.acquire({
            targetChannel,
            postIds: [sourcePost?.id, existingDraft?.id, existingDraft?.sourcePostId],
            text: finalText,
            mediaItems,
          });
          if (!claim.allowed) {
            if (claim.reason === 'already_published') {
              if (sourcePost) removedPostIds.push(sourcePost.id);
              if (existingDraft) {
                removedDraftIds.push(existingDraft.id);
                if (existingDraft.sourcePostId) removedPostIds.push(existingDraft.sourcePostId);
              }
            }
            decisionRecords.push(
              toAgiDecisionRecord({
                decision: {
                  ...decision,
                  action: 'skip_reject',
                  scheduledForMs: null,
                  queueOrder: 0,
                  reasoning: `[Hard Dedup Guard] Blocked post_now (${claim.reason}) for ${targetChannel}.`,
                },
                previewText: finalText,
                executed: true,
                decidedAt: nowMs,
              })
            );
            continue;
          }

          let pubResult: Awaited<ReturnType<typeof publishToTelegramChannel>>;
          try {
            pubResult = await publishToTelegramChannel({
              botToken,
              targetChannel,
              text: finalText,
              mediaItems,
              replyToMessageId:
                decision.action === 'reply_continue' ? decision.replyToMessageId ?? null : null,
              downloadMtprotoMediaFn: downloadMtprotoMessageMedia,
            });
          } catch (err) {
            publishGuard.markFailed(claim.keys, { uncertain: true });
            throw err;
          }

          if (!pubResult.ok) {
            publishGuard.markFailed(claim.keys, {
              uncertain: isAmbiguousTelegramFailure(pubResult.error),
            });
          }

          if (pubResult.ok) {
            publishedNowCount += 1;
            lastPublishedAtNext = nowMs;
            publishGuard.markSent(claim.keys, pubResult.messageId ?? null, nowMs);
            if (sourcePostId) {
              removePublishedPostsFromServerWorkspace([sourcePostId]);
              persistWorkspaceState();
            }
            const memPostId = sourcePostId ?? existingDraft?.id ?? `agi-${nowMs}`;

            await withMemoryVerdictLock(async () => {
              const richBase = preVerification?.enrichedMemory;
              storyMemories = recordStoryMemory(
                storyMemories,
                richBase
                  ? {
                      ...richBase,
                      amharicText: finalText,
                      publishedToChannel: true,
                      originalPostRef: buildOriginalPostPointer({
                        ...(richBase.originalPostRef ?? {
                          postId: memPostId,
                          channelHandle: normalizeChannelKey(sourceHandle || watermarkTarget),
                          postedAtMs: sourcePost?.postedAtMs ?? existingDraft?.updatedAt ?? nowMs,
                        }),
                        publishedAtMs: nowMs,
                        publishedTelegramMessageId: pubResult.messageId ?? null,
                      }),
                    }
                  : {
                      id: `mem-${memPostId}`,
                      postId: memPostId,
                      storyKey: storyThreadId || memPostId,
                      storyThreadId: storyThreadId || memPostId,
                      createdAt: nowMs,
                      postedAtMs: sourcePost?.postedAtMs ?? existingDraft?.updatedAt ?? nowMs,
                      channelHandle: normalizeChannelKey(sourceHandle || watermarkTarget),
                      channelName: sourceName,
                      summary: (sourceText || finalText).slice(0, 320),
                      entities: [],
                      claims: [],
                      reportedBy: [],
                      sourceKind: decision.urgency === 'breaking' ? 'breaking' : 'club_news',
                      confirmationCount: 1,
                      confirmedSources: [],
                      originalText: sourceText || finalText,
                      amharicText: finalText,
                      originalPostRef: buildOriginalPostPointer({
                        postId: memPostId,
                        channelHandle: normalizeChannelKey(sourceHandle || watermarkTarget),
                        channelName: sourceName,
                        messageId: sourcePost?.telegramMessageId ?? null,
                        postedAtMs: sourcePost?.postedAtMs ?? existingDraft?.updatedAt ?? nowMs,
                        publishedAtMs: nowMs,
                        publishedTelegramMessageId: pubResult.messageId ?? null,
                      }),
                      publishedToChannel: true,
                    }
              );
              persistStoryMemories();
            });

            if (sourcePostId) {
              removedPostIds.push(sourcePostId);
            }

            upsertDraftEntry({
              id: existingDraft?.id ?? `draft-agi-${sourcePost?.id ?? nowMs}`,
              sourceText,
              amharicText: finalText,
              sourceName,
              sourceHandle,
              mediaItems,
              updatedAt: nowMs,
              timestampLabel: 'now',
              status: 'published',
              publishedAt: nowMs,
              scheduledFor: null,
              queueOrder: undefined,
              pacingReason: undefined,
              telegramMessageId: pubResult.messageId ?? null,
              replyToMessageId: decision.replyToMessageId ?? existingDraft?.replyToMessageId ?? null,
              sourcePostId,
              sourceViewsCount,
              storyThreadId,
              editorialVerdict,
              urgency: decision.urgency,
              preferredDaypart: 'now',
              scheduledByAdmin: AGI_ADMIN_TITLE,
            });

            decisionRecords.push(
              toAgiDecisionRecord({
                decision,
                previewText: finalText,
                executed: true,
                decidedAt: nowMs,
              })
            );
            continue;
          }
        }

        // Autonomous OFF, bot unverified, or send failed -> place safely at #1 in queue
        const fallbackSlot = nowMs + 5 * 60_000;
        const formattedText = bodyText.includes(expectedWatermark)
          ? bodyText
          : applyBottomWatermark(bodyText, watermarkTarget);
        upsertDraftEntry({
          id: existingDraft?.id ?? `draft-agi-${sourcePost?.id ?? nowMs}`,
          sourceText,
          amharicText: formattedText,
          sourceName,
          sourceHandle,
          mediaItems,
          updatedAt: existingDraft?.updatedAt ?? nowMs,
          timestampLabel: existingDraft?.timestampLabel ?? (sourcePost?.timestamp || 'now'),
          status: 'scheduled',
          scheduledFor: fallbackSlot,
          queueOrder: 1,
          pacingReason: sharedWorkspaceState.publisherConfig.autonomousPostEnabled
            ? `Priority #1 (${AGI_ADMIN_TITLE}) — awaiting bot admin verification`
            : `Priority #1 (${AGI_ADMIN_TITLE}) — ready for live send`,
          replyToMessageId: decision.replyToMessageId ?? existingDraft?.replyToMessageId ?? null,
          sourcePostId,
          sourceViewsCount,
          storyThreadId,
          editorialVerdict,
          urgency: decision.urgency,
          preferredDaypart: 'now',
          scheduledByAdmin: AGI_ADMIN_TITLE,
        });
        decisionRecords.push(
          toAgiDecisionRecord({
            decision,
            previewText: formattedText,
            executed: false,
            decidedAt: nowMs,
          })
        );
        continue;
      }

      // schedule_slot, hold_for_window, or deferred reply_continue (plus downgraded off-hours actions)
      const formattedText = bodyText.includes(expectedWatermark)
        ? bodyText
        : applyBottomWatermark(bodyText, watermarkTarget);
      const minAllowedSlotMs = !sleepState.allowChannelPost
        ? sleepState.nextFirstPostAtMs
        : director.temporal.nextOpeningAtMs;
      const targetSlotMs =
        typeof decision.scheduledForMs === 'number' && Number.isFinite(decision.scheduledForMs)
          ? Math.max(decision.scheduledForMs, !sleepState.allowChannelPost ? sleepState.nextFirstPostAtMs : 0)
          : minAllowedSlotMs;

      upsertDraftEntry({
        id: existingDraft?.id ?? `draft-agi-${sourcePost?.id ?? nowMs}`,
        sourceText,
        amharicText: formattedText,
        sourceName,
        sourceHandle,
        mediaItems,
        updatedAt: existingDraft?.updatedAt ?? nowMs,
        timestampLabel: existingDraft?.timestampLabel ?? (sourcePost?.timestamp || 'now'),
        status: 'scheduled',
        scheduledFor: targetSlotMs,
        queueOrder: decision.queueOrder > 0 ? decision.queueOrder : undefined,
        pacingReason: decision.reasoning,
        replyToMessageId: decision.replyToMessageId ?? existingDraft?.replyToMessageId ?? null,
        sourcePostId,
        sourceViewsCount,
        storyThreadId,
        editorialVerdict,
        urgency: decision.urgency,
        preferredDaypart: decision.preferredDaypart,
        scheduledByAdmin: AGI_ADMIN_TITLE,
      });

      decisionRecords.push(
        toAgiDecisionRecord({
          decision,
          previewText: formattedText,
          executed: true,
          decidedAt: nowMs,
        })
      );
    }

    const nextDeletedDraftIds = Array.from(
      new Set([...(sharedWorkspaceState.deletedDraftIds ?? []), ...removedDraftIds])
    ).slice(-300);
    const nextDeletedPostIds = Array.from(
      new Set([...(sharedWorkspaceState.deletedPostIds ?? []), ...removedPostIds])
    ).slice(-300);
    const removedPostSet = new Set(removedPostIds);

    const sanitizedDrafts = sanitizeDraftQueue(nextDrafts, {
      deletedDraftIds: nextDeletedDraftIds,
    });

    const scheduledTimes = sanitizedDrafts
      .filter(
        (d) =>
          d.status === 'scheduled' &&
          typeof d.scheduledFor === 'number' &&
          Number.isFinite(d.scheduledFor)
      )
      .map((d) => d.scheduledFor as number)
      .sort((a, b) => a - b);

    const nextAgiState: AgiWorkspaceState = {
      adminTitle: AGI_ADMIN_TITLE,
      lastCycleAt: nowMs,
      lastCycleSummary: director.situationAnalysis,
      lastTemporalNote: director.temporalAssessment,
      publishedTodayCount: director.publishedTodayCount + publishedNowCount,
      nextScheduledAt: scheduledTimes[0] ?? null,
      recentDecisions: [
        ...decisionRecords,
        ...(sharedWorkspaceState.agiState?.recentDecisions ?? []),
      ].slice(0, 20),
      recentReflections: agiReflections.slice(0, 20),
      morningGreetingSentDateKey,
      nightGreetingSentDateKey,
      recentGreetings,
    };

    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      posts:
        removedPostSet.size > 0
          ? sharedWorkspaceState.posts.filter((p) => !removedPostSet.has(p.id))
          : sharedWorkspaceState.posts,
      rawQueue:
        removedPostSet.size > 0
          ? (sharedWorkspaceState.rawQueue ?? []).filter((q) => !removedPostSet.has(q.id))
          : sharedWorkspaceState.rawQueue,
      drafts: sanitizedDrafts,
      deletedPostIds: nextDeletedPostIds,
      deletedDraftIds: nextDeletedDraftIds,
      publisherConfig: {
        ...sharedWorkspaceState.publisherConfig,
        lastPublishedAt: lastPublishedAtNext,
      },
      agiState: nextAgiState,
      updatedAt: nowMs,
    };
    persistWorkspaceState();

    return {
      ok: true,
      ran: true,
      publishedNowCount,
      report: {
        adminTitle: director.adminTitle,
        temporal: director.temporal,
        situationAnalysis: director.situationAnalysis,
        temporalAssessment: director.temporalAssessment,
        usedFallback: director.usedFallback,
        decisionCount: director.decisions.length,
        aiWarning: director.aiWarning ?? null,
      },
      agiState: nextAgiState,
    };
  } finally {
    agiCycleBusy = false;
  }
}

function syncRegisteredInvitesFromAdmins(admins: TelegramUserProfile[]) {
  registeredInvites.clear();
  for (const item of admins) {
    if (
      item &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.username === 'string' &&
      typeof item.invitationCode === 'string'
    ) {
      const normalized = item.invitationCode.trim().toUpperCase();
      if (normalized && normalized !== OWNER_INVITATION_CODE) {
        registeredInvites.set(normalized, {
          ...item,
          role: 'admin',
          invitationCode: normalized,
        });
      }
    }
  }
  invitesInitialized = true;
}

function getCallerInviteCode(req: express.Request): string {
  const headerCode = req.headers['x-invite-code'];
  if (typeof headerCode === 'string' && headerCode.trim()) {
    return headerCode.trim();
  }
  if (typeof req.body?.ownerCode === 'string' && req.body.ownerCode.trim()) {
    return req.body.ownerCode.trim();
  }
  if (typeof req.body?.inviteCode === 'string' && req.body.inviteCode.trim()) {
    return req.body.inviteCode.trim();
  }
  if (typeof req.query?.code === 'string' && req.query.code.trim()) {
    return req.query.code.trim();
  }
  const cookieSession = (
    req as express.Request & { resolvedClientSession?: ClientSessionRecord | null }
  ).resolvedClientSession;
  if (cookieSession?.inviteCode) {
    return cookieSession.inviteCode;
  }
  return '';
}

function verifyWorkspaceCaller(req: express.Request):
  | { ok: true; role: 'owner'; muted: false }
  | { ok: true; role: 'admin'; muted: boolean; admin: TelegramUserProfile }
  | { ok: false; statusCode: number; error: string } {
  const rawCode = getCallerInviteCode(req);
  if (!rawCode) {
    return { ok: false, statusCode: 401, error: 'Invitation code required.' };
  }
  if (rawCode === OWNER_INVITATION_CODE) {
    return { ok: true, role: 'owner', muted: false };
  }
  const normalized = rawCode.toUpperCase();
  const matched =
    registeredInvites.get(normalized) ??
    sharedWorkspaceState.admins.find(
      (a) => a.invitationCode?.trim().toUpperCase() === normalized
    );
  if (matched) {
    return {
      ok: true,
      role: 'admin',
      muted: Boolean(matched.muted),
      admin: matched,
    };
  }
  return { ok: false, statusCode: 401, error: 'Invalid or revoked invitation code.' };
}

function requireOwnerInvite(req: express.Request, res: express.Response): boolean {
  const rawCode = getCallerInviteCode(req);
  if (rawCode !== OWNER_INVITATION_CODE) {
    res.status(403).json({
      ok: false,
      error: 'Only the workspace owner can manage the shared Telegram session.',
    });
    return false;
  }
  return true;
}

app.post('/api/invites/register', (req, res) => {
  const ownerCode = typeof req.body?.ownerCode === 'string' ? req.body.ownerCode.trim() : '';
  if (ownerCode !== OWNER_INVITATION_CODE) {
    res.status(403).json({ ok: false, error: 'Only the owner can register admin invitations.' });
    return;
  }

  const isFullListSync = Array.isArray(req.body?.admins);
  const shouldReplace = req.body?.replace === true || isFullListSync;
  const incoming: TelegramUserProfile[] = isFullListSync
    ? req.body.admins
    : req.body?.admin
      ? [req.body.admin]
      : [];

  if (shouldReplace) {
    registeredInvites.clear();
    invitesInitialized = true;
  }

  const sanitizedList: TelegramUserProfile[] = [];
  let count = 0;
  for (const item of incoming) {
    if (
      item &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.username === 'string' &&
      typeof item.invitationCode === 'string'
    ) {
      const normalized = item.invitationCode.trim().toUpperCase();
      if (normalized && normalized !== OWNER_INVITATION_CODE) {
        const sanitizedAdmin: TelegramUserProfile = {
          id: item.id,
          telegramId: typeof item.telegramId === 'string' ? item.telegramId : undefined,
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.username,
          username: item.username,
          bio: typeof item.bio === 'string' ? item.bio : '',
          avatarUrl: typeof item.avatarUrl === 'string' ? item.avatarUrl : null,
          lastSeen: typeof item.lastSeen === 'string' ? item.lastSeen : 'online',
          verified: Boolean(item.verified),
          role: 'admin',
          muted: Boolean(item.muted),
          groupsInCommon: typeof item.groupsInCommon === 'number' ? item.groupsInCommon : 1,
          fetchedFromTelegram: Boolean(item.fetchedFromTelegram),
          invitationCode: normalized,
          addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
        };
        registeredInvites.set(normalized, sanitizedAdmin);
        sanitizedList.push(sanitizedAdmin);
        invitesInitialized = true;
        count += 1;
      }
    }
  }

  if (shouldReplace) {
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      admins: sanitizedList,
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
  } else if (sanitizedList.length > 0) {
    sharedWorkspaceState = mergeWorkspaceStates(
      sharedWorkspaceState,
      { admins: Array.from(registeredInvites.values()), updatedAt: Date.now() },
      { allowAdminsReplace: true }
    );
    persistWorkspaceState();
  }

  res.json({ ok: true, registered: count });
});

app.get('/api/invites/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const rawCode = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  if (!rawCode) {
    res.status(400).json({ ok: false, valid: false, error: 'Missing invitation code.' });
    return;
  }

  if (rawCode === OWNER_INVITATION_CODE) {
    res.json({ ok: true, valid: true, role: 'owner', muted: false });
    return;
  }

  const normalized = rawCode.toUpperCase();
  const matchedAdmin =
    registeredInvites.get(normalized) ??
    sharedWorkspaceState.admins.find(
      (a) => a.invitationCode?.trim().toUpperCase() === normalized
    );
  if (matchedAdmin) {
    const { invitationCode: _omitted, ...safeAdmin } = matchedAdmin;
    res.json({
      ok: true,
      valid: true,
      role: 'admin',
      muted: Boolean(matchedAdmin.muted),
      admin: safeAdmin,
    });
    return;
  }

  if (invitesInitialized) {
    res.json({ ok: true, valid: false, revoked: true });
    return;
  }

  res.json({ ok: true, valid: true, unverifiedColdStart: true });
});

app.get('/api/client/bootstrap', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const existingSession = await resolveClientSessionForReq(req);

  if (!existingSession) {
    res.json({
      ok: true,
      inviteSession: null,
      darkMode: true,
      composerDraft: DEFAULT_COMPOSER_DRAFT,
      storage: wasmerStorage.getStatus(),
    });
    return;
  }

  if (existingSession.role === 'owner' && existingSession.inviteCode === OWNER_INVITATION_CODE) {
    res.json({
      ok: true,
      inviteSession: {
        role: 'owner',
        code: OWNER_INVITATION_CODE,
        unlockedAt: existingSession.updatedAt,
      },
      darkMode: existingSession.darkMode,
      composerDraft: existingSession.composerDraft,
      storage: wasmerStorage.getStatus(),
    });
    return;
  }

  const normalized = existingSession.inviteCode.trim().toUpperCase();
  const matchedAdmin =
    registeredInvites.get(normalized) ??
    sharedWorkspaceState.admins.find(
      (a) => a.invitationCode?.trim().toUpperCase() === normalized
    );

  if (!matchedAdmin && invitesInitialized) {
    await wasmerStorage.deleteClientSession(existingSession.sessionId);
    clearClientSessionCookie(req, res);
    res.json({
      ok: true,
      inviteSession: null,
      darkMode: existingSession.darkMode,
      composerDraft: existingSession.composerDraft,
      storage: wasmerStorage.getStatus(),
    });
    return;
  }

  const safeAdmin = matchedAdmin
    ? (() => {
        const { invitationCode: _omitted, ...rest } = matchedAdmin;
        return rest;
      })()
    : undefined;

  res.json({
    ok: true,
    inviteSession: {
      role: 'admin',
      code: normalized,
      unlockedAt: existingSession.updatedAt,
      adminId: safeAdmin?.id ?? existingSession.adminId,
      ...(safeAdmin ? { adminProfile: safeAdmin } : {}),
    },
    darkMode: existingSession.darkMode,
    composerDraft: existingSession.composerDraft,
    storage: wasmerStorage.getStatus(),
  });
});

app.post('/api/client/preferences', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const existing = await resolveClientSessionForReq(req);
  const caller = verifyWorkspaceCaller(req);
  if (!existing && !caller.ok) {
    res.status(401).json({ ok: false, error: 'Active session required.' });
    return;
  }

  const sid = existing?.sessionId || getClientSessionIdFromReq(req) || `cs_${crypto.randomBytes(18).toString('hex')}`;
  const patchDark = typeof req.body?.darkMode === 'boolean' ? req.body.darkMode : undefined;
  const patchComposer =
    req.body?.composerDraft && typeof req.body.composerDraft === 'object'
      ? req.body.composerDraft
      : undefined;

  const updated = existing
    ? await wasmerStorage.updateClientPreferences(sid, {
        ...(patchDark !== undefined ? { darkMode: patchDark } : {}),
        ...(patchComposer !== undefined ? { composerDraft: patchComposer } : {}),
      })
    : await wasmerStorage.upsertClientSession({
        sessionId: sid,
        inviteCode: getCallerInviteCode(req),
        role: caller.ok ? caller.role : 'admin',
        adminId: caller.ok && caller.role === 'admin' ? caller.admin.id : undefined,
        darkMode: patchDark ?? true,
        composerDraft: patchComposer ?? DEFAULT_COMPOSER_DRAFT,
        updatedAt: Date.now(),
      });

  if (!existing) {
    setClientSessionCookie(req, res, sid);
  }

  res.json({
    ok: true,
    darkMode: updated?.darkMode ?? true,
    composerDraft: updated?.composerDraft ?? DEFAULT_COMPOSER_DRAFT,
  });
});

app.post('/api/client/logout', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = getClientSessionIdFromReq(req);
  if (sid) {
    await wasmerStorage.deleteClientSession(sid);
  }
  clearClientSessionCookie(req, res);
  res.json({ ok: true });
});

app.post('/api/storage/media', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot upload media.' });
    return;
  }

  const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match) {
    res.status(400).json({ ok: false, error: 'Valid base64 dataUrl is required.' });
    return;
  }
  const mimeType = match[1].toLowerCase();
  if (!mimeType.startsWith('image/') && !mimeType.startsWith('video/')) {
    res.status(400).json({ ok: false, error: 'Only image and video uploads are supported.' });
    return;
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > 18 * 1024 * 1024) {
    res.status(400).json({ ok: false, error: 'Media payload exceeds 18MB limit.' });
    return;
  }

  const saved = await wasmerStorage.saveMediaBuffer({
    buffer,
    mimeType,
    originalName: fileName,
  });
  res.json({ ok: true, ...saved });
});

app.get('/api/media/stored/:fileName', async (req, res) => {
  const file = await wasmerStorage.readMediaFile(req.params.fileName);
  if (!file) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(file.buffer);
});

app.post('/api/invites/verify', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!rawCode) {
    res.status(400).json({ ok: false, error: 'Enter your invitation code.' });
    return;
  }

  const existingSid = getClientSessionIdFromReq(req);
  const existingSession = existingSid ? await wasmerStorage.getClientSession(existingSid) : null;
  const sid = existingSid || `cs_${crypto.randomBytes(18).toString('hex')}`;

  if (rawCode === OWNER_INVITATION_CODE) {
    const saved = await wasmerStorage.upsertClientSession({
      sessionId: sid,
      inviteCode: OWNER_INVITATION_CODE,
      role: 'owner',
      darkMode: existingSession?.darkMode ?? true,
      composerDraft: existingSession?.composerDraft ?? DEFAULT_COMPOSER_DRAFT,
      updatedAt: Date.now(),
    });
    setClientSessionCookie(req, res, sid);
    res.json({
      ok: true,
      role: 'owner',
      code: OWNER_INVITATION_CODE,
      darkMode: saved.darkMode,
      composerDraft: saved.composerDraft,
    });
    return;
  }

  const normalized = rawCode.toUpperCase();
  const matchedAdmin =
    registeredInvites.get(normalized) ??
    sharedWorkspaceState.admins.find(
      (a) => a.invitationCode?.trim().toUpperCase() === normalized
    );
  if (matchedAdmin) {
    const { invitationCode: _omitted, ...safeAdmin } = matchedAdmin;
    const saved = await wasmerStorage.upsertClientSession({
      sessionId: sid,
      inviteCode: normalized,
      role: 'admin',
      adminId: matchedAdmin.id,
      darkMode: existingSession?.darkMode ?? true,
      composerDraft: existingSession?.composerDraft ?? DEFAULT_COMPOSER_DRAFT,
      updatedAt: Date.now(),
    });
    setClientSessionCookie(req, res, sid);
    res.json({
      ok: true,
      role: 'admin',
      code: normalized,
      admin: safeAdmin,
      darkMode: saved.darkMode,
      composerDraft: saved.composerDraft,
    });
    return;
  }

  res.status(401).json({ ok: false, error: 'Invalid invitation code.' });
});

app.get('/api/workspace/state', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }

  await processDueScheduledDraftsOnServer().catch(() => 0);

  res.json({
    ok: true,
    workspace: {
      ...sharedWorkspaceState,
      posts: sharedWorkspaceState.posts.filter((p) => !p.publishedToChannelAt),
      rawQueue: sanitizeRawQueue(sharedWorkspaceState.rawQueue ?? [], {
        deletedPostIds: sharedWorkspaceState.deletedPostIds,
        existingPostIds: sharedWorkspaceState.posts.map((p) => p.id),
      }),
      drafts: sanitizeDraftQueue(sharedWorkspaceState.drafts, {
        deletedDraftIds: sharedWorkspaceState.deletedDraftIds,
      }),
      admins: sanitizeAdminsForRole(sharedWorkspaceState.admins, caller.role),
    },
  });
});

app.post('/api/workspace/state', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot modify workspace state.' });
    return;
  }

  const incoming = (req.body?.workspace ?? req.body ?? {}) as Partial<SharedWorkspaceState>;
  const allowAdminsReplace = caller.role === 'owner' && Array.isArray(incoming.admins);

  sharedWorkspaceState = mergeWorkspaceStates(sharedWorkspaceState, incoming, {
    allowAdminsReplace,
    preferIncomingCollections: true,
  });

  if (allowAdminsReplace) {
    syncRegisteredInvitesFromAdmins(sharedWorkspaceState.admins);
  }
  if (Array.isArray(incoming.deletedPostIds) && incoming.deletedPostIds.length > 0) {
    let memChanged = false;
    const incomingDeletedSet = new Set(incoming.deletedPostIds);
    const filteredMemories = storyMemories.filter((m) => {
      const targetId = m.postId || m.id;
      if (!m.publishedToChannel && incomingDeletedSet.has(targetId)) {
        memChanged = true;
        return false;
      }
      return true;
    });
    if (memChanged) {
      storyMemories = filteredMemories;
      persistStoryMemories();
    }
  }
  persistWorkspaceState();

  res.json({
    ok: true,
    workspace: {
      ...sharedWorkspaceState,
      admins: sanitizeAdminsForRole(sharedWorkspaceState.admins, caller.role),
    },
  });
});

app.get('/api/telegram/auth/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const { status, owner } = await getMtprotoStatusWithOwner();
  const activeSession = getActiveSessionString();
  if (
    getCallerInviteCode(req) === OWNER_INVITATION_CODE &&
    status.connected &&
    activeSession
  ) {
    setOwnerSessionBackupCookie(req, res, activeSession);
  }

  res.json({
    authenticated: Boolean(status.connected),
    apiConfigured: status.apiIdConfigured && status.apiHashConfigured,
    sessionConfigured: status.sessionConfigured,
    storageMode: status.storageMode,
    hasEnvSession: status.hasEnvSession,
    storage: wasmerStorage.getStatus(),
    lastSyncedAt,
    lastMonitoredEventAt: status.lastMonitoredEventAt,
    error: status.error,
    user: owner
      ? {
          ...owner,
          role: 'owner',
          addedAt: Date.now(),
        }
      : null,
  });
});

app.get('/api/telegram/auth/session-export', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireOwnerInvite(req, res)) return;
  await syncSharedStateFromRemote(req, res);
  const creds = getTelegramCredentialsPresence();
  const sessionString = getActiveSessionString();
  if (sessionString) {
    setOwnerSessionBackupCookie(req, res, sessionString);
  }
  res.json({
    ok: true,
    sessionString,
    storageMode: creds.storageMode,
    hasEnvSession: creds.hasEnvSession,
  });
});

app.post('/api/telegram/auth/wipe', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  await wipeTelegramSession();
  clearOwnerSessionBackupCookie(req, res);
  res.json({ ok: true, wiped: true });
});

app.post('/api/telegram/auth/send-code', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
  const result = await startTelegramPhoneAuth(phoneNumber);
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  if (result.stage === 'authenticated') {
    const activeSession = getActiveSessionString();
    setOwnerSessionBackupCookie(req, res, activeSession);
    res.json({
      ok: true,
      flowId: result.flowId,
      phoneNumber: result.phoneNumber,
      stage: 'authenticated',
      sessionString: activeSession,
      user: {
        ...result.user,
        role: 'owner',
        addedAt: Date.now(),
      },
    });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/resend-code', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
  if (!flowId) {
    res.status(400).json({ ok: false, error: 'Missing authentication flow.' });
    return;
  }
  const result = await resendTelegramCode(flowId);
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/qr/start', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const result = await startTelegramQrAuth();
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/qr/poll', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
  if (!flowId) {
    res.status(400).json({ ok: false, error: 'Missing QR login session.' });
    return;
  }
  const result = await pollTelegramQrAuth(flowId);
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  if (result.status === 'authenticated') {
    const activeSession = getActiveSessionString();
    setOwnerSessionBackupCookie(req, res, activeSession);
    res.json({
      ok: true,
      status: 'authenticated',
      sessionString: activeSession,
      user: {
        ...result.user,
        role: 'owner',
        addedAt: Date.now(),
      },
    });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/cancel', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
  if (flowId) {
    await cancelTelegramAuthFlow(flowId);
  }
  res.json({ ok: true });
});

app.post('/api/telegram/auth/verify-code', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  if (!flowId) {
    res.status(400).json({ ok: false, error: 'Missing authentication flow.' });
    return;
  }
  if (!code) {
    res.status(400).json({ ok: false, error: 'Enter the verification code.' });
    return;
  }
  const result = await verifyTelegramCode(flowId, code);
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  if (result.status === 'authenticated') {
    const activeSession = getActiveSessionString();
    setOwnerSessionBackupCookie(req, res, activeSession);
    res.json({
      ok: true,
      status: 'authenticated',
      sessionString: activeSession,
      user: {
        ...result.user,
        role: 'owner',
        addedAt: Date.now(),
      },
    });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/verify-2fa', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!flowId) {
    res.status(400).json({ ok: false, error: 'Missing authentication flow.' });
    return;
  }
  if (!password) {
    res.status(400).json({ ok: false, error: 'Enter your 2FA cloud password.' });
    return;
  }
  const result = await verifyTelegram2FA(flowId, password);
  if (!result.ok) {
    res.status(result.statusCode || 400).json({ ok: false, error: result.error });
    return;
  }
  if (result.status === 'authenticated') {
    const activeSession = getActiveSessionString();
    setOwnerSessionBackupCookie(req, res, activeSession);
    res.json({
      ok: true,
      status: 'authenticated',
      sessionString: activeSession,
      user: {
        ...result.user,
        role: 'owner',
        addedAt: Date.now(),
      },
    });
    return;
  }
  res.json(result);
});

app.post('/api/telegram/auth/logout', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  await logoutTelegramSession();
  clearOwnerSessionBackupCookie(req, res);
  res.json({ ok: true });
});

const handleAvatarProxy: express.RequestHandler = async (req, res) => {
  const rawTarget = typeof req.query.target === 'string' ? req.query.target.trim() : '';
  if (!rawTarget) {
    res.status(400).end();
    return;
  }
  try {
    await syncSharedStateFromRemote(req, res);
    const photo = await downloadMtprotoProfilePhoto(rawTarget).catch(() => null);
    if (!photo) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', photo.contentType);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(photo.buffer);
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
};

app.get('/api/telegram/avatar-proxy', handleAvatarProxy);
app.get('/api/telegram/mtproto-avatar', handleAvatarProxy);

app.get('/api/telegram/mtproto-media', async (req, res) => {
  const channel = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
  const msgId = Number.parseInt(
    typeof req.query.msgId === 'string' ? req.query.msgId : '',
    10
  );
  if (
    !channel ||
    !/^@?[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(channel) ||
    !Number.isFinite(msgId) ||
    msgId <= 0
  ) {
    res.status(400).end();
    return;
  }
  try {
    await syncSharedStateFromRemote(req, res);
    const thumbOnly = req.query.thumb === '1';
    const media = await downloadMtprotoMessageMedia(channel, msgId, { thumbOnly }).catch(() => null);
    if (!media) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', media.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(media.buffer);
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

app.get('/api/telegram/avatar', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl) {
    res.status(400).end();
    return;
  }
  try {
    const parsed = new URL(rawUrl);
    const allowedHost =
      parsed.protocol === 'https:' &&
      (/(^|\.)telegram-cdn\.org$/i.test(parsed.hostname) ||
        /(^|\.)cdn-telegram\.org$/i.test(parsed.hostname) ||
        /(^|\.)telesco\.pe$/i.test(parsed.hostname) ||
        parsed.hostname.toLowerCase() === 't.me');
    if (!allowedHost) {
      res.status(403).end();
      return;
    }

    const upstream = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(2500),
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!upstream.ok) {
      res.status(404).end();
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      res.status(415).end();
      return;
    }

    const arrayBuffer = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(Buffer.from(arrayBuffer));
  } catch {
    res.status(404).end();
  }
});

app.get('/api/telegram/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // In serverless environments (e.g. Vercel), never hold a long-lived MTProto socket open
  // inside SSE lambdas, as competing lambdas sharing one StringSession cause AUTH_KEY_DUPLICATED.
  if (process.env.VERCEL) {
    res.write('retry: 60000\n');
    res.write(
      `event: connected\ndata: ${JSON.stringify({ ok: true, serverless: true, ts: Date.now() })}\n\n`
    );
    res.end();
    return;
  }

  const rawChannelsParam =
    typeof req.query.channels === 'string' ? req.query.channels : '';
  const requestedChannels = Array.from(
    new Set(
      rawChannelsParam
        .split(',')
        .map((c) => c.replace(/^@+/, '').trim().toLowerCase())
        .filter((c) => /^[a-z][a-z0-9_]{3,31}$/i.test(c))
    )
  );

  for (const ch of requestedChannels) {
    const prev = watchedChannels.get(ch);
    if (prev) {
      prev.refs += 1;
    } else {
      watchedChannels.set(ch, { refs: 1, lastSignature: null });
    }
  }
  ensureWatcherRunning();

  const snapshot = getMtprotoStatusSnapshot();
  res.write(
    `event: connected\ndata: ${JSON.stringify({ ok: true, mtprotoConnected: snapshot.connected, ts: Date.now() })}\n\n`
  );
  if (!snapshot.connected && snapshot.sessionConfigured) {
    void getMtprotoClient().catch(() => null);
  }

  const unsubscribe = subscribeTelegramUpdates((notice) => {
    if (!res.writableEnded) {
      res.write(`event: telegram_update\ndata: ${JSON.stringify(notice)}\n\n`);
    }
  });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(`: ping ${Date.now()}\n\n`);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    for (const ch of requestedChannels) {
      const entry = watchedChannels.get(ch);
      if (!entry) continue;
      entry.refs -= 1;
      if (entry.refs <= 0) {
        watchedChannels.delete(ch);
      }
    }
    ensureWatcherRunning();
  });
});

type ChannelPollResult = {
  ok: boolean;
  available: boolean;
  paused?: boolean;
  reason?: string;
  source: string;
  channel: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  posts: PulledTelegramPost[];
  rawQueue?: QueuedRawPost[];
  latestMessageId: number | null;
  checkedCount?: number;
  filteredCount?: number;
  rejectedCount?: number;
  fetchedAt: number;
  aiWarning?: GeminiPoolStatus | null;
};

const CHANNEL_POLL_CACHE_TTL_MS = 12_000;
const channelPollCache = new Map<string, { payload: ChannelPollResult; cachedAt: number }>();
const inFlightChannelPolls = new Map<string, Promise<ChannelPollResult>>();

async function fetchRawChannelPoll(
  cleanChannel: string,
  options?: { bypassCache?: boolean }
): Promise<ChannelPollResult> {
  const bypassCache = Boolean(options?.bypassCache);
  if (bypassCache) {
    channelPollCache.delete(cleanChannel);
  } else {
    const cached = channelPollCache.get(cleanChannel);
    if (cached && Date.now() - cached.cachedAt < CHANNEL_POLL_CACHE_TTL_MS) {
      return cached.payload;
    }

    const existingInFlight = inFlightChannelPolls.get(cleanChannel);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const task = fetchRawChannelPollUncached(cleanChannel).then((payload) => {
    if (payload.available) {
      channelPollCache.set(cleanChannel, { payload, cachedAt: Date.now() });
    }
    return payload;
  }).finally(() => {
    if (inFlightChannelPolls.get(cleanChannel) === task) {
      inFlightChannelPolls.delete(cleanChannel);
    }
  });

  inFlightChannelPolls.set(cleanChannel, task);
  return task;
}

async function fetchSingleChannelPoll(
  cleanChannel: string,
  cursor?: IncomingPostCursor,
  options?: { bypassCache?: boolean; batchBudgetMs?: number }
): Promise<ChannelPollResult> {
  const pool = getSyncedGeminiPool();
  if (pool.isPaused()) {
    return {
      ok: true,
      available: true,
      paused: true,
      reason: 'operations_paused',
      source: 'paused',
      channel: cleanChannel,
      channelName: formatDisplayFromUsername(cleanChannel),
      channelHandle: `@${cleanChannel}`,
      verified: false,
      posts: [],
      latestMessageId: null,
      checkedCount: 0,
      filteredCount: 0,
      fetchedAt: Date.now(),
      aiWarning: pool.getStatus(),
    };
  }

  const rawResult = await fetchRawChannelPoll(cleanChannel, {
    bypassCache: options?.bypassCache,
  });
  const checkedCount = rawResult.posts.length;
  if (!rawResult.available || rawResult.posts.length === 0) {
    return {
      ...rawResult,
      checkedCount,
      filteredCount: 0,
      aiWarning: pool.getStatus(),
    };
  }

  // Filter strictly to newly published messages (excluding cursor.skipMessageIds & deleted tombstones) BEFORE translating.
  const deletedSet = new Set(sharedWorkspaceState.deletedPostIds ?? []);
  const filteredPosts = filterIncomingPostsSinceAdded(rawResult.posts, cursor).filter(
    (post) => !deletedSet.has(post.id)
  );
  if (filteredPosts.length === 0) {
    return {
      ...rawResult,
      posts: [],
      checkedCount,
      filteredCount: 0,
      aiWarning: pool.getStatus(),
    };
  }

  // Reuse already-translated posts persisted in sharedWorkspaceState so serverless cold starts NEVER re-translate them.
  const storedTranslatedById = new Map<
    string,
    {
      amharicText: string;
      originalText?: string;
      englishText?: string;
      isEnglishSource?: boolean;
    }
  >();
  for (const stored of sharedWorkspaceState.posts) {
    if (!stored.rawPulled && stored.amharicText.trim()) {
      storedTranslatedById.set(stored.id, {
        amharicText: stored.amharicText.trim(),
        originalText: stored.originalText,
        englishText: stored.englishText,
        isEnglishSource: stored.isEnglishSource,
      });
    }
  }

  const reusedPosts: PulledTelegramPost[] = [];
  const untranslatedPosts: PulledTelegramPost[] = [];
  for (const post of filteredPosts) {
    const existingStored = storedTranslatedById.get(post.id);
    if (existingStored) {
      reusedPosts.push({
        ...post,
        originalText: existingStored.originalText || post.text,
        englishText: existingStored.englishText,
        isEnglishSource: existingStored.isEnglishSource,
        text: existingStored.amharicText,
        processedText: existingStored.amharicText,
        processed: true,
      });
    } else {
      untranslatedPosts.push(post);
    }
  }

  // Upcoming untranslated posts ONLY pass into JournalistAI strictly AFTER running:
  // raw source original -> Redundancy Verdict Agent (if approved) -> Translate/Transliterate Agent
  // -> Amharic Grammar, Coherence & Naturalness Auditor -> Final Polisher Agent -> Post to JournalistAI
  let consistencyRejectedCount = 0;
  let adOrEmptyRejectedCount = 0;
  let haltedForPauseOrError = false;
  const newlyAccepted: PulledTelegramPost[] = [];
  const activeWatermark =
    sharedWorkspaceState.publisherConfig.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;

  if (untranslatedPosts.length > 0) {
    await withMemoryVerdictLock(async () => {
      const pipelineOutcome = await processUpcomingPostsPipeline({
        rawPosts: untranslatedPosts,
        options: {
          maxPosts: 25,
          maxProcessCount: 8,
          perPostTimeoutMs: process.env.VERCEL ? 25_000 : 65_000,
          batchBudgetMs: options?.batchBudgetMs ?? (process.env.VERCEL ? 25_000 : 120_000),
          requireAiCompletion: true,
          shouldAbortBatch: () => getSyncedGeminiPool().isPaused(),
          isPureAdOrEmptyFn: (text, mediaCount) => isPureAdOrEmptyPost(text, mediaCount),
        },
        checkRedundancy: async (post) => {
          const verdict = await runConsistencyVerdictAgent({
            pool,
            memories: storyMemories,
            candidate: {
              postId: post.id,
              channelHandle: post.channelHandle,
              channelName: post.channelName,
              messageId: post.messageId,
              originalText: post.text.trim(),
              excludeMemoryIds: [post.id],
            },
          });
          if (verdict.aiWarning?.paused) {
            syncAiPauseToWorkspace(verdict.aiWarning);
          }
          return verdict;
        },
        checkPostTranslationRedundancy: async ({
          post,
          rawOriginal,
          englishText,
          memory,
        }) => {
          const verdict = await runConsistencyVerdictAgent({
            pool,
            memories: storyMemories,
            candidate: {
              postId: post.id,
              channelHandle: post.channelHandle,
              channelName: post.channelName,
              messageId: post.messageId,
              originalText: rawOriginal,
              englishText,
              memorySummary: memory?.summary,
              entities: memory?.entities,
              claims: memory?.claims,
              reportedBy: memory?.reportedBy,
              sourceKind: memory ? normalizeMemorySourceKind(memory.sourceKind) : 'other',
              storyKey: memory?.storyKey,
              excludeMemoryIds: [post.id],
            },
          });
          if (verdict.aiWarning?.paused) {
            syncAiPauseToWorkspace(verdict.aiWarning);
          }
          return verdict;
        },
        translatePost: async (rawOriginal, post) =>
          translatePostWithEditorialSkill(rawOriginal, {
            skipCoherenceAudit: true,
            hasMedia: Boolean(post && post.mediaItems.length > 0),
          }),
        translateAndPolishBatch: async (batchItems) =>
          runBatchEditorial({
            pool,
            watermarkHandle: activeWatermark,
            posts: batchItems.map((item) => ({
              itemId: item.post.id,
              originalText: item.rawOriginal,
              channelHandle: item.post.channelHandle,
              channelName: item.post.channelName,
              hasMedia: item.post.mediaItems.length > 0,
            })),
          }),
        auditCoherence: async ({ amharicText, sourceText, englishText }) => {
          const audited = await runCoherenceAuditAgent({
            pool,
            amharicText,
            sourceText,
            englishText,
            preserveFormatting: false,
          });
          if (audited.aiWarning?.paused) {
            syncAiPauseToWorkspace(audited.aiWarning);
          }
          return audited;
        },
        polishFinal: async ({ amharicText, sourceText, verdict }) => {
          const polished = await runFinalJournalistAgent({
            pool,
            amharicText,
            sourceText,
            watermarkHandle: activeWatermark,
            polisherMode: verdict.polisherMode,
            polisherDirective: verdict.polisherDirective,
            skipCoherenceAudit: true,
          });
          if (polished.aiWarning?.paused) {
            syncAiPauseToWorkspace(polished.aiWarning);
          }
          return polished;
        },
        onPostAccepted: ({ post, verdict, memory, englishText, polishedAmharic }) => {
          const memId = post.memoryId || `mem-${post.id}`;
          const reportedSources = memory?.reportedBy ?? [];
          const rawOrig = (post.originalText ?? '').trim();
          const postedAtMs = post.postedAtMs || Date.now();
          storyMemories = recordStoryMemory(storyMemories, {
            id: memId,
            postId: post.id,
            storyKey: verdict.storyKey,
            storyThreadId: verdict.storyThreadId,
            createdAt: postedAtMs,
            postedAtMs,
            postedAtIso: new Date(postedAtMs).toISOString(),
            channelHandle: normalizeChannelKey(post.channelHandle),
            channelName: post.channelName,
            messageId: post.messageId,
            summary:
              memory?.summary ||
              englishText?.slice(0, 320) ||
              rawOrig.slice(0, 320),
            entities: memory?.entities ?? [],
            claims: memory?.claims ?? [],
            ...(memory?.uniqueMarkers && memory.uniqueMarkers.length > 0
              ? { uniqueMarkers: memory.uniqueMarkers }
              : {}),
            reportedBy: reportedSources,
            sourceKind: memory ? normalizeMemorySourceKind(memory.sourceKind) : 'other',
            confirmationCount: verdict.confirmationStage || 1,
            confirmedSources: reportedSources,
            originalText: rawOrig || polishedAmharic,
            englishText,
            amharicText: polishedAmharic,
            originalPostRef: buildOriginalPostPointer({
              postId: post.id,
              channelHandle: post.channelHandle,
              channelName: post.channelName,
              messageId: post.messageId,
              postedAtMs,
              processedAtMs: Date.now(),
            }),
            publishedToChannel: false,
          });
          persistStoryMemories();
        },
      });

      newlyAccepted.push(...pipelineOutcome.posts);
      consistencyRejectedCount = pipelineOutcome.consistencyRejectedCount;
      adOrEmptyRejectedCount = pipelineOutcome.adOrEmptyRejectedCount;
      haltedForPauseOrError = pipelineOutcome.haltedForPauseOrError;
    });
  }

  // Strict guarantee: unprocessed or unpolished posts must NEVER land in returned results.
  const combinedPosts = [...reusedPosts, ...newlyAccepted]
    .filter((p) =>
      p.text.trim() === ''
        ? Boolean(p.processed && p.mediaItems.length > 0)
        : Boolean(p.processed && p.processedText?.trim())
    )
    .sort((a, b) => b.messageId - a.messageId);

  const totalRejectedCount =
    consistencyRejectedCount +
    (pool.isPaused() || haltedForPauseOrError ? 0 : adOrEmptyRejectedCount);

  const nextStatus = pool.getStatus();
  if (nextStatus.paused) {
    syncAiPauseToWorkspace(nextStatus);
  }

  return {
    ...rawResult,
    paused: nextStatus.paused,
    posts: combinedPosts,
    checkedCount,
    filteredCount: filteredPosts.length,
    rejectedCount: totalRejectedCount,
    aiWarning: nextStatus,
  };
}

async function fetchRawChannelPollUncached(cleanChannel: string): Promise<ChannelPollResult> {
  // 1. Try authenticated MTProto user session first (works for channels, groups, & direct chats)
  try {
    const mtResult = await fetchMtprotoOriginalMessages(cleanChannel, 25);
    if (mtResult) {
      lastSyncedAt = new Date().toISOString();
      recordChannelSignature(cleanChannel, buildPostsSignature(mtResult.posts));
      return {
        ok: true,
        available: true,
        source: 'mtproto',
        channel: cleanChannel,
        channelName: mtResult.channelName,
        channelHandle: mtResult.channelHandle,
        verified: mtResult.verified,
        posts: mtResult.posts,
        latestMessageId: mtResult.latestMessageId,
        fetchedAt: Date.now(),
      };
    }
  } catch (err) {
    console.warn(
      `[telegram/poll] MTProto fetch failed for @${cleanChannel}:`,
      err instanceof Error ? err.message : String(err)
    );
    // Fall back to public web preview check if MTProto entity lookup fails
  }

  // 2. Fallback to public Telegram channel web preview (t.me/s/<channel>)
  try {
    const upstream = await fetch(`https://t.me/s/${cleanChannel}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(6500),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      return {
        ok: true,
        available: false,
        reason: 'not_public_channel',
        source: 'none',
        channel: cleanChannel,
        channelName: formatDisplayFromUsername(cleanChannel),
        channelHandle: `@${cleanChannel}`,
        verified: false,
        posts: [],
        latestMessageId: null,
        fetchedAt: Date.now(),
      };
    }

    if (!upstream.ok) {
      return {
        ok: true,
        available: false,
        reason: 'upstream_error',
        source: 'none',
        channel: cleanChannel,
        channelName: formatDisplayFromUsername(cleanChannel),
        channelHandle: `@${cleanChannel}`,
        verified: false,
        posts: [],
        latestMessageId: null,
        fetchedAt: Date.now(),
      };
    }

    const html = await upstream.text();
    if (!/tgme_channel_info|tgme_widget_message/i.test(html)) {
      return {
        ok: true,
        available: false,
        reason: 'not_public_channel',
        source: 'none',
        channel: cleanChannel,
        channelName: formatDisplayFromUsername(cleanChannel),
        channelHandle: `@${cleanChannel}`,
        verified: false,
        posts: [],
        latestMessageId: null,
        fetchedAt: Date.now(),
      };
    }

    const parsed = parseTelegramChannelHtml(html, cleanChannel);
    lastSyncedAt = new Date().toISOString();
    recordChannelSignature(cleanChannel, buildPostsSignature(parsed.posts));

    return {
      ok: true,
      available: true,
      source: 'web_preview',
      channel: cleanChannel,
      channelName: parsed.channelName,
      channelHandle: parsed.channelHandle,
      verified: parsed.verified,
      posts: parsed.posts,
      latestMessageId: parsed.latestMessageId,
      fetchedAt: Date.now(),
    };
  } catch {
    return {
      ok: true,
      available: false,
      reason: 'network_error',
      source: 'none',
      channel: cleanChannel,
      channelName: formatDisplayFromUsername(cleanChannel),
      channelHandle: `@${cleanChannel}`,
      verified: false,
      posts: [],
      latestMessageId: null,
      fetchedAt: Date.now(),
    };
  }
}

function parseChannelCursorList(rawCursors: unknown): Map<string, IncomingPostCursor> {
  const cursorMap = new Map<string, IncomingPostCursor>();
  if (!Array.isArray(rawCursors)) return cursorMap;
  for (const item of rawCursors) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as {
      channel?: unknown;
      afterMessageId?: unknown;
      sinceMs?: unknown;
      backfillLimit?: unknown;
      skipMessageIds?: unknown;
    };
    if (typeof entry.channel !== 'string') continue;
    const [normalized] = normalizeChannelHandles([entry.channel], 1);
    if (!normalized) continue;
    cursorMap.set(
      normalized,
      normalizeIncomingPollCursor(
        entry.afterMessageId,
        entry.sinceMs,
        entry.backfillLimit,
        entry.skipMessageIds
      )
    );
  }
  return cursorMap;
}

async function pollTargetsSequentiallyOrBounded(
  targets: string[],
  cursorMap: Map<string, IncomingPostCursor>,
  sharedBatchBudgetMs: number
): Promise<ChannelPollResult[]> {
  const pool = getSyncedGeminiPool();
  if (pool.isPaused() || targets.length === 0) {
    return [];
  }
  const results: ChannelPollResult[] = [];
  const startedAt = Date.now();
  // Process in small batches so Telegram upstream stays fast while respecting Gemini RPM/auto-pause
  const chunkSize = 3;
  for (let i = 0; i < targets.length; i += chunkSize) {
    if (pool.isPaused()) break;
    const remainingBudget = sharedBatchBudgetMs - (Date.now() - startedAt);
    if (remainingBudget < 500) break;

    const chunk = targets.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(
      chunk.map((channel) =>
        fetchSingleChannelPoll(channel, cursorMap.get(channel), {
          bypassCache: true,
          batchBudgetMs: remainingBudget,
        })
      )
    );
    results.push(...chunkResults);
    if (pool.isPaused()) break;
  }
  return results;
}

function extractCronToken(req: express.Request): string {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken =
    typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';
  if (headerToken) return headerToken;
  if (typeof req.query.secret === 'string' && req.query.secret.trim()) {
    return req.query.secret.trim();
  }
  if (req.body && typeof req.body.secret === 'string' && req.body.secret.trim()) {
    return req.body.secret.trim();
  }
  return '';
}

function isAuthorizedCronRequest(req: express.Request): boolean {
  const expectedSecret = (process.env.CRON_SECRET || '').trim();
  if (!expectedSecret) return true;
  const provided = extractCronToken(req);
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const handleCronRefresh: express.RequestHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAuthorizedCronRequest(req)) {
    res.status(401).json({ ok: false, error: 'Unauthorized cron request.' });
    return;
  }
  try {
    await syncSharedStateFromRemote(req, res);
    const pool = getSyncedGeminiPool();
    const rawBodyChannels: string[] = Array.isArray(req.body?.channels)
      ? req.body.channels.filter((item: unknown): item is string => typeof item === 'string')
      : [];
    const rawQueryChannels: string[] =
      typeof req.query.channels === 'string'
        ? req.query.channels.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    const cursorMap = parseChannelCursorList(req.body?.channelCursors);
    const targets = normalizeChannelHandles(
      rawBodyChannels.length > 0
        ? rawBodyChannels
        : rawQueryChannels.length > 0
          ? rawQueryChannels
          : Array.from(cursorMap.keys()),
      50
    );

    const sharedBatchBudgetMs = process.env.VERCEL ? 7_500 : 16_000;
    const results =
      targets.length > 0 && !pool.isPaused()
        ? await pollTargetsSequentiallyOrBounded(targets, cursorMap, sharedBatchBudgetMs)
        : undefined;

    const status =
      targets.length > 0 ? getMtprotoStatusSnapshot() : await getMtprotoStatus();

    if (!lastSyncedAt && status.connected) {
      lastSyncedAt = new Date().toISOString();
    }

    const scheduledPublishedCount = await processDueScheduledDraftsOnServer().catch(() => 0);
    const agiCycleResult =
      sharedWorkspaceState.publisherConfig.autonomousPostEnabled && !pool.isPaused()
        ? await runAutonomousAgiCycleOnServer({
            executeLive: true,
            reason: 'cron_refresh',
          }).catch(() => null)
        : null;

    res.json({
      ok: true,
      paused: pool.isPaused(),
      cronAt: Date.now(),
      connected: status.connected,
      apiConfigured: status.apiIdConfigured && status.apiHashConfigured,
      sessionConfigured: status.sessionConfigured,
      error: status.error,
      lastSyncedAt,
      scheduledPublishedCount,
      agiRan: Boolean(agiCycleResult && 'ran' in agiCycleResult && agiCycleResult.ran),
      aiWarning: pool.getStatus(),
      ...(results ? { results } : {}),
    });
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
};

app
  .route(['/api/telegram/cron-refresh', '/api/cron/refresh'])
  .get(handleCronRefresh)
  .post(handleCronRefresh);

async function intakeSingleChannelToRawQueue(
  cleanChannel: string,
  cursor?: IncomingPostCursor,
  options?: { bypassCache?: boolean }
): Promise<ChannelPollResult> {
  const pool = getSyncedGeminiPool();
  const rawResult = await fetchRawChannelPoll(cleanChannel, {
    bypassCache: options?.bypassCache,
  });
  const checkedCount = rawResult.posts.length;
  if (!rawResult.available || rawResult.posts.length === 0) {
    return {
      ...rawResult,
      posts: [],
      rawQueue: sharedWorkspaceState.rawQueue ?? [],
      checkedCount,
      filteredCount: 0,
      aiWarning: pool.getStatus(),
    };
  }

  const deletedIds = sharedWorkspaceState.deletedPostIds ?? [];
  const deletedSet = new Set(deletedIds);
  const existingPostIds = sharedWorkspaceState.posts.map((p) => p.id);
  const existingPostSet = new Set(existingPostIds);

  const filteredPosts = filterIncomingPostsSinceAdded(rawResult.posts, cursor).filter(
    (post) => !deletedSet.has(post.id) && !existingPostSet.has(post.id)
  );

  const nonAdCandidates: PulledTelegramPost[] = [];
  let immediateAdRejected = 0;
  for (const post of filteredPosts) {
    const normalizedText = normalizeCustomEmojiText(post.originalText ?? post.text ?? '').trim();
    if (isPureAdOrEmptyPost(normalizedText, post.mediaItems.length)) {
      immediateAdRejected += 1;
      continue;
    }
    nonAdCandidates.push(post);
  }

  if (nonAdCandidates.length > 0) {
    const enqueued = enqueueRawPosts(sharedWorkspaceState.rawQueue ?? [], nonAdCandidates, {
      deletedPostIds: deletedIds,
      existingPostIds,
      paused: pool.isPaused(),
    });
    if (enqueued.addedCount > 0) {
      sharedWorkspaceState = {
        ...sharedWorkspaceState,
        rawQueue: enqueued.queue,
        updatedAt: Date.now(),
      };
      persistWorkspaceState();
    }
  }

  return {
    ...rawResult,
    paused: pool.isPaused(),
    posts: [],
    rawQueue: sharedWorkspaceState.rawQueue ?? [],
    checkedCount,
    filteredCount: filteredPosts.length,
    rejectedCount: immediateAdRejected,
    aiWarning: pool.getStatus(),
  };
}

let queueProcessMutex: Promise<void> = Promise.resolve();

function withQueueProcessLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = queueProcessMutex;
  let release!: () => void;
  queueProcessMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev
    .catch(() => {})
    .then(fn)
    .finally(() => release());
}

async function processNextRawQueueItemOnServer(targetPostId?: string | null): Promise<{
  outcome: 'empty' | 'paused' | 'accepted' | 'rejected' | 'halted';
  processedPostId?: string;
  acceptedPost?: PulledTelegramPost;
  newsPost?: NewsPost;
  rawQueue: QueuedRawPost[];
  aiWarning: GeminiPoolStatus;
}> {
  return withQueueProcessLock(async () => {
    const pool = getSyncedGeminiPool();
    const currentQueue = sanitizeRawQueue(sharedWorkspaceState.rawQueue ?? [], {
      deletedPostIds: sharedWorkspaceState.deletedPostIds,
      existingPostIds: sharedWorkspaceState.posts.map((p) => p.id),
    });

  if (currentQueue.length !== (sharedWorkspaceState.rawQueue?.length ?? 0)) {
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      rawQueue: currentQueue,
    };
    persistWorkspaceState();
  }

  if (currentQueue.length === 0) {
    return {
      outcome: 'empty',
      rawQueue: [],
      aiWarning: pool.getStatus(),
    };
  }

  if (pool.isPaused()) {
    const pausedQueue = currentQueue.map((q) => ({ ...q, status: 'paused' as const }));
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      rawQueue: pausedQueue,
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
    return {
      outcome: 'paused',
      rawQueue: pausedQueue,
      aiWarning: pool.getStatus(),
    };
  }

  const targetItem = targetPostId
    ? currentQueue.find((item) => item.id === targetPostId)
    : currentQueue[0];
  if (!targetItem) {
    return {
      outcome: 'empty',
      rawQueue: currentQueue,
      aiWarning: pool.getStatus(),
    };
  }

  // Mark item processing immediately
  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    rawQueue: (sharedWorkspaceState.rawQueue ?? []).map((q) =>
      q.id === targetItem.id ? { ...q, status: 'processing', lastError: null } : q
    ),
  };

  const activeWatermark =
    sharedWorkspaceState.publisherConfig.targetChannel.trim() || DEFAULT_TARGET_CHANNEL;
  const pulledCandidate = queuedRawPostToPulled(targetItem);

  let pipelineOutcome!: Awaited<ReturnType<typeof processUpcomingPostsPipeline>>;
  await withMemoryVerdictLock(async () => {
    pipelineOutcome = await processUpcomingPostsPipeline({
      rawPosts: [pulledCandidate],
      options: {
        maxPosts: 1,
        maxProcessCount: 1,
        perPostTimeoutMs: process.env.VERCEL ? 25_000 : 65_000,
        batchBudgetMs: process.env.VERCEL ? 25_000 : 70_000,
        requireAiCompletion: true,
        shouldAbortBatch: () => getSyncedGeminiPool().isPaused(),
        isPureAdOrEmptyFn: (text, mediaCount) => isPureAdOrEmptyPost(text, mediaCount),
      },
      checkRedundancy: async (post) => {
        const verdict = await runConsistencyVerdictAgent({
          pool,
          memories: storyMemories,
          candidate: {
            postId: post.id,
            channelHandle: post.channelHandle,
            channelName: post.channelName,
            messageId: post.messageId,
            originalText: post.text.trim(),
            excludeMemoryIds: [post.id],
          },
        });
        if (verdict.aiWarning?.paused) {
          syncAiPauseToWorkspace(verdict.aiWarning);
        }
        return verdict;
      },
      checkPostTranslationRedundancy: async ({
        post,
        rawOriginal,
        englishText,
        memory,
      }) => {
        const verdict = await runConsistencyVerdictAgent({
          pool,
          memories: storyMemories,
          candidate: {
            postId: post.id,
            channelHandle: post.channelHandle,
            channelName: post.channelName,
            messageId: post.messageId,
            originalText: rawOriginal,
            englishText,
            memorySummary: memory?.summary,
            entities: memory?.entities,
            claims: memory?.claims,
            reportedBy: memory?.reportedBy,
            sourceKind: memory ? normalizeMemorySourceKind(memory.sourceKind) : 'other',
            storyKey: memory?.storyKey,
            excludeMemoryIds: [post.id],
          },
        });
        if (verdict.aiWarning?.paused) {
          syncAiPauseToWorkspace(verdict.aiWarning);
        }
        return verdict;
      },
      translatePost: async (rawOriginal, post) =>
        translatePostWithEditorialSkill(rawOriginal, {
          skipCoherenceAudit: true,
          hasMedia: Boolean(post && post.mediaItems.length > 0),
        }),
      translateAndPolishBatch: async (batchItems) =>
        runBatchEditorial({
          pool,
          watermarkHandle: activeWatermark,
          posts: batchItems.map((item) => ({
            itemId: item.post.id,
            originalText: item.rawOriginal,
            channelHandle: item.post.channelHandle,
            channelName: item.post.channelName,
            hasMedia: item.post.mediaItems.length > 0,
          })),
        }),
      auditCoherence: async ({ amharicText, sourceText, englishText }) => {
        const audited = await runCoherenceAuditAgent({
          pool,
          amharicText,
          sourceText,
          englishText,
          preserveFormatting: false,
        });
        if (audited.aiWarning?.paused) {
          syncAiPauseToWorkspace(audited.aiWarning);
        }
        return audited;
      },
      polishFinal: async ({ amharicText, sourceText, verdict }) => {
        const polished = await runFinalJournalistAgent({
          pool,
          amharicText,
          sourceText,
          watermarkHandle: activeWatermark,
          polisherMode: verdict.polisherMode,
          polisherDirective: verdict.polisherDirective,
          skipCoherenceAudit: true,
        });
        if (polished.aiWarning?.paused) {
          syncAiPauseToWorkspace(polished.aiWarning);
        }
        return polished;
      },
      onPostAccepted: ({ post, verdict, memory, englishText, polishedAmharic }) => {
        const memId = post.memoryId || `mem-${post.id}`;
        const reportedSources = memory?.reportedBy ?? [];
        const rawOrig = (post.originalText ?? '').trim();
        const postedAtMs = post.postedAtMs || Date.now();
        storyMemories = recordStoryMemory(storyMemories, {
          id: memId,
          postId: post.id,
          storyKey: verdict.storyKey,
          storyThreadId: verdict.storyThreadId,
          createdAt: postedAtMs,
          postedAtMs,
          postedAtIso: new Date(postedAtMs).toISOString(),
          channelHandle: normalizeChannelKey(post.channelHandle),
          channelName: post.channelName,
          messageId: post.messageId,
          summary:
            memory?.summary ||
            englishText?.slice(0, 320) ||
            rawOrig.slice(0, 320),
          entities: memory?.entities ?? [],
          claims: memory?.claims ?? [],
          ...(memory?.uniqueMarkers && memory.uniqueMarkers.length > 0
            ? { uniqueMarkers: memory.uniqueMarkers }
            : {}),
          reportedBy: reportedSources,
          sourceKind: memory ? normalizeMemorySourceKind(memory.sourceKind) : 'other',
          confirmationCount: verdict.confirmationStage || 1,
          confirmedSources: reportedSources,
          originalText: rawOrig || polishedAmharic,
          englishText,
          amharicText: polishedAmharic,
          originalPostRef: buildOriginalPostPointer({
            postId: post.id,
            channelHandle: post.channelHandle,
            channelName: post.channelName,
            messageId: post.messageId,
            postedAtMs,
            processedAtMs: Date.now(),
          }),
          publishedToChannel: false,
        });
        persistStoryMemories();
      },
    });
  });

  const nextStatus = pool.getStatus();
  if (nextStatus.paused) {
    syncAiPauseToWorkspace(nextStatus);
  }

  if (pipelineOutcome.posts.length > 0) {
    const accepted = pipelineOutcome.posts[0];
    const newsPost = pulledPostToServerNewsPost(accepted);
    const updatedQueue = removeQueuedRawPost(sharedWorkspaceState.rawQueue ?? [], targetItem.id);
    const existsInFeed = sharedWorkspaceState.posts.some((p) => p.id === newsPost.id);
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      posts: existsInFeed
        ? sharedWorkspaceState.posts.map((p) => (p.id === newsPost.id ? newsPost : p))
        : [newsPost, ...sharedWorkspaceState.posts].slice(0, 120),
      rawQueue: updatedQueue,
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
    if (sharedWorkspaceState.publisherConfig.autonomousPostEnabled && !nextStatus.paused) {
      void runAutonomousAgiCycleOnServer({
        executeLive: true,
        reason: 'post_accepted',
      }).catch(() => null);
    }
    return {
      outcome: 'accepted',
      processedPostId: targetItem.id,
      acceptedPost: accepted,
      newsPost,
      rawQueue: updatedQueue,
      aiWarning: nextStatus,
    };
  }

  if (pipelineOutcome.consistencyRejectedCount > 0 || pipelineOutcome.adOrEmptyRejectedCount > 0) {
    const updatedQueue = removeQueuedRawPost(sharedWorkspaceState.rawQueue ?? [], targetItem.id);
    const nextDeleted = Array.from(
      new Set([...(sharedWorkspaceState.deletedPostIds ?? []), targetItem.id])
    ).slice(-300);
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      rawQueue: updatedQueue,
      deletedPostIds: nextDeleted,
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
    return {
      outcome: 'rejected',
      processedPostId: targetItem.id,
      rawQueue: updatedQueue,
      aiWarning: nextStatus,
    };
  }

  const nextQueueStatus: QueuedRawPost['status'] = nextStatus.paused ? 'paused' : 'queued';
  const retainedQueue = (sharedWorkspaceState.rawQueue ?? []).map((q) =>
    q.id === targetItem.id
      ? {
          ...q,
          status: nextQueueStatus,
          lastError: nextStatus.paused
            ? 'Paused while waiting for Gemini capacity'
            : 'Retrying processing on next pass',
        }
      : q
  );
  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    rawQueue: retainedQueue,
    updatedAt: Date.now(),
  };
  persistWorkspaceState();
  return {
    outcome: 'halted',
    processedPostId: targetItem.id,
    rawQueue: retainedQueue,
    aiWarning: nextStatus,
  };
  });
}

app.post('/api/telegram/refresh', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await syncSharedStateFromRemote(req, res);
    const pool = getSyncedGeminiPool();
    const rawChannels: string[] = Array.isArray(req.body?.channels)
      ? req.body.channels.filter((item: unknown): item is string => typeof item === 'string')
      : [];
    const cursorMap = parseChannelCursorList(req.body?.channelCursors);
    const targets = normalizeChannelHandles(
      rawChannels.length > 0 ? rawChannels : Array.from(cursorMap.keys()),
      50
    );
    const intakeOnly = Boolean(req.body?.intakeOnly);

    let results: ChannelPollResult[] = [];
    if (intakeOnly) {
      if (targets.length > 0 && !pool.isPaused()) {
        results = await Promise.all(
          targets.map((channel) =>
            intakeSingleChannelToRawQueue(channel, cursorMap.get(channel), { bypassCache: true })
          )
        );
      }
    } else {
      const sharedBatchBudgetMs = process.env.VERCEL ? 7_500 : 18_000;
      results =
        targets.length > 0 && !pool.isPaused()
          ? await pollTargetsSequentiallyOrBounded(targets, cursorMap, sharedBatchBudgetMs)
          : [];
    }

    const status =
      targets.length > 0 ? getMtprotoStatusSnapshot() : await getMtprotoStatus();

    if (!lastSyncedAt && (status.connected || results.some((r) => r.available))) {
      lastSyncedAt = new Date().toISOString();
    }

    res.json({
      ok: true,
      paused: pool.isPaused(),
      refreshedAt: Date.now(),
      lastSyncedAt,
      connected: status.connected,
      apiConfigured: status.apiIdConfigured && status.apiHashConfigured,
      sessionConfigured: status.sessionConfigured,
      error: status.error,
      aiWarning: pool.getStatus(),
      rawQueue: sharedWorkspaceState.rawQueue ?? [],
      results,
    });
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

app.post('/api/telegram/queue/process', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot process queued posts.' });
    return;
  }

  const targetPostId =
    typeof req.body?.postId === 'string' && req.body.postId.trim()
      ? req.body.postId.trim()
      : null;

  const outcome = await processNextRawQueueItemOnServer(targetPostId);
  res.json({
    ok: true,
    ...outcome,
  });
});

app.post('/api/telegram/queue/remove', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot remove queued posts.' });
    return;
  }
  const postId = typeof req.body?.postId === 'string' ? req.body.postId.trim() : '';
  if (!postId) {
    res.status(400).json({ ok: false, error: 'postId is required.' });
    return;
  }
  const nextQueue = removeQueuedRawPost(sharedWorkspaceState.rawQueue ?? [], postId);
  const nextDeleted = Array.from(
    new Set([...(sharedWorkspaceState.deletedPostIds ?? []), postId])
  ).slice(-300);
  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    rawQueue: nextQueue,
    deletedPostIds: nextDeleted,
    updatedAt: Date.now(),
  };
  persistWorkspaceState();
  res.json({
    ok: true,
    rawQueue: nextQueue,
    deletedPostIds: nextDeleted,
  });
});

app.get('/api/telegram/poll', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawChannel =
    typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
  const cleanChannel = rawChannel
    .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\/(s\/)?/i, '')
    .replace(/^@+/, '')
    .replace(/\/+.*$/, '')
    .trim()
    .toLowerCase();

  if (!/^[a-z][a-z0-9_]{3,31}$/i.test(cleanChannel)) {
    res.status(400).json({
      ok: false,
      available: false,
      reason: 'invalid_channel',
      channel: cleanChannel,
      channelName: cleanChannel,
      channelHandle: `@${cleanChannel}`,
      verified: false,
      posts: [],
      latestMessageId: null,
      fetchedAt: Date.now(),
    });
    return;
  }

  try {
    await syncSharedStateFromRemote(req, res);
    const cursor = normalizeIncomingPollCursor(
      req.query.afterMessageId,
      req.query.sinceMs,
      req.query.backfillLimit ?? req.query.backfill,
      req.query.skipMessageIds ?? req.query.skipIds
    );
    const bypassCache = req.query.refresh === '1' || req.query.force === '1';
    const payload = await fetchSingleChannelPoll(cleanChannel, cursor, {
      bypassCache,
    });
    res.json(payload);
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

interface VerifiedChannelCheckOutcome {
  httpStatus: number;
  payload: {
    input: string;
    valid: boolean;
    id?: string;
    handle?: string;
    name?: string;
    verified?: boolean;
    isPublicChannel?: boolean;
    mtprotoConnected?: boolean;
    warning?: string | null;
    latestMessageId?: number | null;
    checkedAt?: number;
    error?: string;
  };
}

async function verifySingleTelegramChannelInput(
  rawInput: string
): Promise<VerifiedChannelCheckOutcome> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      httpStatus: 400,
      payload: { input: rawInput, valid: false, error: 'Enter a Telegram link or @username.' },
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
        return {
          httpStatus: 400,
          payload: { input: trimmed, valid: false, error: 'Telegram link is missing a username.' },
        };
      }
      if (segments[0].startsWith('+') || segments[0].toLowerCase() === 'joinchat') {
        return {
          httpStatus: 400,
          payload: {
            input: trimmed,
            valid: false,
            error: 'Private invite links are not supported. Use a public @username or t.me/username.',
          },
        };
      }
      candidate = segments[0].toLowerCase() === 's' && segments[1] ? segments[1] : segments[0];
    } catch {
      return {
        httpStatus: 400,
        payload: { input: trimmed, valid: false, error: 'Invalid Telegram link format.' },
      };
    }
  } else if (/^https?:\/\//i.test(candidate)) {
    return {
      httpStatus: 400,
      payload: { input: trimmed, valid: false, error: 'Use a valid t.me link or @username.' },
    };
  }

  const username = candidate.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(username)) {
    return {
      httpStatus: 400,
      payload: {
        input: trimmed,
        valid: false,
        error: 'Username must be 4-32 characters (letters, numbers, underscores).',
      },
    };
  }

  let resolvedName = formatDisplayFromUsername(username);
  let verified = false;
  let isPublicChannel = false;
  let latestMessageId: number | null = null;
  let mtprotoConnected = false;
  const checkedAt = Date.now();

  try {
    const mtRes = await fetchMtprotoOriginalMessages(username, 2).catch(() => null);
    mtprotoConnected =
      Boolean(mtRes) ||
      getMtprotoStatusSnapshot().connected ||
      (await getMtprotoStatus()
        .then((s) => s.connected)
        .catch(() => false));
    if (mtRes) {
      resolvedName = mtRes.channelName;
      verified = mtRes.verified;
      isPublicChannel = true;
      latestMessageId = mtRes.posts[0]?.messageId ?? mtRes.latestMessageId ?? 0;
    } else {
      const [previewRes, infoRes] = await Promise.all([
        fetch(`https://t.me/s/${username.toLowerCase()}`, {
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
          headers: {
            'User-Agent': 'Mozilla/5.0',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        }).catch(() => null),
        fetch(`https://t.me/${username}`, {
          signal: AbortSignal.timeout(4000),
          headers: {
            'User-Agent': 'Mozilla/5.0',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        }).catch(() => null),
      ]);

      if (previewRes && previewRes.ok) {
        const previewHtml = await previewRes.text();
        if (/tgme_channel_info|tgme_widget_message/i.test(previewHtml)) {
          const parsed = parseTelegramChannelHtml(previewHtml, username);
          resolvedName = parsed.channelName;
          verified = parsed.verified;
          isPublicChannel = true;
          latestMessageId = parsed.posts[0]?.messageId ?? parsed.latestMessageId ?? 0;
        }
      }

      if (!isPublicChannel && infoRes && infoRes.ok) {
        const html = await infoRes.text();
        const ogTitle = html.match(
          /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i
        )?.[1];
        if (ogTitle && !/telegram:\s*(contact|join)/i.test(ogTitle)) {
          resolvedName = decodeHtmlEntities(ogTitle).replace(/[✓✔☑]/g, '').trim();
          verified = /[✓✔☑]|verified-icon/i.test(html);
        }
      }
    }
  } catch {
    // Fallback to clean formatted name when offline
  }

  const warning = !isPublicChannel
    ? mtprotoConnected
      ? 'Could not read this channel via MTProto or public preview. Check the handle and your channel membership.'
      : 'Public preview unavailable for this handle (may be private, empty, or a user chat). Connect Telegram MTProto in Profile to fetch private/restricted channels.'
    : null;

  return {
    httpStatus: 200,
    payload: {
      input: trimmed,
      valid: true,
      id: `ch-${username.toLowerCase()}`,
      handle: `@${username.toLowerCase()}`,
      name: resolvedName || username,
      verified,
      isPublicChannel,
      mtprotoConnected,
      warning,
      latestMessageId,
      checkedAt,
    },
  };
}

app.post('/api/telegram/check', async (req, res) => {
  const rawInput = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
  try {
    await syncSharedStateFromRemote(req, res);
    const outcome = await verifySingleTelegramChannelInput(rawInput);
    res.status(outcome.httpStatus).json(outcome.payload);
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

app.post('/api/telegram/check-batch', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawInputs: string[] = Array.isArray(req.body?.inputs)
    ? req.body.inputs
        .filter((item: unknown): item is string => typeof item === 'string')
        .map((item: string) => item.trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  if (rawInputs.length === 0) {
    res.status(400).json({
      ok: false,
      error: 'Provide at least one Telegram channel link or @username.',
      results: [],
    });
    return;
  }

  try {
    await syncSharedStateFromRemote(req, res);
    const outcomes = await Promise.all(
      rawInputs.map((input) => verifySingleTelegramChannelInput(input))
    );
    res.json({
      ok: true,
      results: outcomes.map((outcome) => outcome.payload),
      checkedAt: Date.now(),
    });
  } finally {
    if (process.env.VERCEL) {
      await releaseServerlessMtprotoClient();
    }
  }
});

app.get('/api/ai/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  res.json({
    ok: true,
    status: getSyncedGeminiPool().getStatus(),
  });
});

app.post('/api/ai/pause', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot pause operations.' });
    return;
  }
  const pool = getSyncedGeminiPool();
  const status = pool.pauseOperations('manual');
  syncAiPauseToWorkspace(status);
  res.json({ ok: true, status });
});

app.post('/api/ai/resume', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot resume operations.' });
    return;
  }
  const pool = getSyncedGeminiPool();
  const status = pool.resumeOperations({ resetCooldowns: true });
  syncAiPauseToWorkspace(status);
  res.json({ ok: true, status });
});

app.post('/api/ai/translate', async (req, res) => {
  const rawSource =
    typeof req.body?.sourceText === 'string'
      ? normalizeCustomEmojiText(req.body.sourceText).trim()
      : '';
  const hasMedia = Boolean(req.body?.hasMedia);
  if (!rawSource) {
    res.status(400).json({ error: 'Source post text is required.' });
    return;
  }

  const pool = getSyncedGeminiPool();
  if (!pool.hasKeys()) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in Secrets yet. Add your key in Settings > Secrets to translate posts.',
      aiWarning: pool.getStatus(),
    });
    return;
  }

  const {
    amharicText,
    englishText,
    isEnglishSource,
    rejected,
    rejectReason,
    error,
    statusCode,
  } = await translatePostWithEditorialSkill(rawSource, { hasMedia });
  const poolStatus = pool.getStatus();
  if (poolStatus.paused) {
    syncAiPauseToWorkspace(poolStatus);
  }
  if (rejected) {
    res.status(422).json({
      rejected: true,
      error: rejectReason || 'Post was ignored because it is an advertisement or non-news content.',
      aiWarning: poolStatus,
    });
    return;
  }
  if (!amharicText) {
    res.status(statusCode === 429 ? 429 : statusCode === 503 ? 503 : 502).json({
      error: error || 'Translation response was empty.',
      aiWarning: poolStatus,
    });
    return;
  }

  res.json({ amharicText, englishText, isEnglishSource, aiWarning: poolStatus });
});

app.post('/api/ai/adjust', async (req, res) => {
  const { originalText, currentAmharic, instruction, history } = req.body ?? {};

  const amharicDraft =
    typeof currentAmharic === 'string' ? normalizeCustomEmojiText(currentAmharic).trim() : '';
  const sourceText =
    typeof originalText === 'string' ? normalizeCustomEmojiText(originalText).trim() : '';
  const effectiveText = amharicDraft || sourceText;

  if (!effectiveText) {
    res.status(400).json({ error: 'Post text is required before adjusting.' });
    return;
  }
  if (typeof instruction !== 'string' || !instruction.trim()) {
    res.status(400).json({ error: 'Please enter an adjustment instruction.' });
    return;
  }

  const pool = getSyncedGeminiPool();
  if (!pool.hasKeys()) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in Secrets yet. Add your key in Settings > Secrets to run live AI adjustments.',
      aiWarning: pool.getStatus(),
    });
    return;
  }

  const recentHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .filter(
          (item): item is { author?: string; text?: string } =>
            Boolean(item && typeof item === 'object' && typeof item.text === 'string')
        )
        .map((item) => `${item.author === 'ai' ? 'AI' : 'Editor'}: ${item.text!.trim()}`)
        .join('\n')
    : '';

  const lengthInfo = computeLengthGuidance(sourceText || amharicDraft);

  const promptParts = [
    sourceText ? `Original source text:\n${sourceText}` : null,
    amharicDraft ? `Current post text:\n${amharicDraft}` : null,
    recentHistory ? `Recent revision thread:\n${recentHistory}` : null,
    `Editor instruction:\n${instruction.trim()}`,
    `Two-stage editorial pipeline:\n1) Normalize any foreign/mixed parts completely and line by line to faithful native football English in \`englishDraft\` (preserving line breaks, direct 1st/2nd-person quotes, accurate English names, and stripping unrelated ads).\n2) Translate from that English into very natural, everyday spoken Ethiopian Amharic in \`revisedAmharic\` following the editor's exact instruction—using casual simple singular he/she verbs (e.g. ቢያደርገውም / ብታደርገውም, ጽፏል, አለ) rather than stiff honorific plurals like ቢያደርጉትም—while preserving line structure, direct quoted voice, spaced names (e.g. ማውሪሲዮ ፖቼቲኖ, ሳሙኤል ላክኸርስት, ፋብሪዝዮ ሮማኖ), pure Ethiopic script, and exact football transliterations (Champions League -> ቻምፕየንስ ሊግ, head coach -> አሰልጣኝ, no robotic calques).\n3) Faithfulness rule: ${lengthInfo.guidance}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const result = await pool.executeWithFallback(async (apiKey, _keyIndex, reportUsage) => {
    const ai = createAiClientForKey(apiKey);
    const adjustConfig = {
      systemInstruction: buildAdjustmentSystemInstruction(),
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          englishDraft: {
            type: Type.STRING,
            description:
              'Stage 1: Exact line-by-line native football English preserving all source facts, line breaks, quotes, and zero inferred names.',
          },
          revisedAmharic: {
            type: Type.STRING,
            description:
              'Stage 2: Updated natural everyday Ethiopian Amharic preserving line-by-line fidelity, direct 1st/2nd-person quotes, spaced names, pure Ethiopic script, and football transliterations.',
          },
          editorNote: {
            type: Type.STRING,
            description: 'Brief 1-sentence note confirming the edit applied.',
          },
        },
        required: ['englishDraft', 'revisedAmharic', 'editorNote'],
      },
    };

    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: promptParts,
        config: {
          ...adjustConfig,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        },
      });
    } catch (err) {
      if (!isThinkingUnsupportedError(err)) {
        throw err;
      }
      response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: promptParts,
        config: adjustConfig,
      });
    }

    reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      englishDraft?: string;
      revisedAmharic?: string;
      editorNote?: string;
    };
    const cleaned = parsed.revisedAmharic
      ? applyDeterministicCoherenceFixes(parsed.revisedAmharic)
      : '';
    if (!cleaned) {
      throw new Error('AI adjustment response was empty.');
    }

    return {
      revisedAmharic: cleaned,
      englishDraft: stripUnrelatedBottomAds(parsed.englishDraft ?? ''),
      editorNote: parsed.editorNote || 'Updated Amharic post.',
    };
  });

  if (result.paused) {
    syncAiPauseToWorkspace(result.status);
  }

  if (result.ok && result.value) {
    const hasWatermark = /@united_editor\s*$/i.test(result.value.revisedAmharic);
    const audited = await runCoherenceAuditAgent({
      pool,
      amharicText: result.value.revisedAmharic,
      sourceText,
      englishText: result.value.englishDraft,
      preserveFormatting: hasWatermark,
      watermarkHandle: hasWatermark ? DEFAULT_TARGET_CHANNEL : undefined,
    });
    if (audited.aiWarning?.paused) {
      syncAiPauseToWorkspace(audited.aiWarning);
    }

    res.json({
      revisedAmharic:
        audited.ok && audited.auditedAmharic ? audited.auditedAmharic : result.value.revisedAmharic,
      englishDraft: result.value.englishDraft || undefined,
      editorNote: result.value.editorNote,
      aiWarning: audited.aiWarning ?? result.status,
    });
    return;
  }

  res.status(result.statusCode === 429 ? 429 : result.statusCode === 503 ? 503 : 502).json({
    error: result.error || 'AI adjustment failed.',
    aiWarning: result.status,
  });
});

app.post('/api/ai/coherence-audit', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const amharicText = typeof req.body?.amharicText === 'string' ? req.body.amharicText : '';
  const sourceText = typeof req.body?.sourceText === 'string' ? req.body.sourceText : '';
  const englishText = typeof req.body?.englishText === 'string' ? req.body.englishText : '';
  const preserveFormatting = Boolean(req.body?.preserveFormatting);
  const watermarkHandle =
    typeof req.body?.watermarkHandle === 'string' ? req.body.watermarkHandle : undefined;

  if (!amharicText.trim()) {
    res.status(400).json({ ok: false, error: 'Amharic post text is required for audit.' });
    return;
  }

  const pool = getSyncedGeminiPool();
  const audited = await runCoherenceAuditAgent({
    pool,
    amharicText,
    sourceText,
    englishText,
    preserveFormatting,
    watermarkHandle,
  });

  if (audited.aiWarning?.paused) {
    syncAiPauseToWorkspace(audited.aiWarning);
  }

  if (!audited.ok) {
    res.status(400).json({ ok: false, error: audited.error || 'Could not audit Amharic text.' });
    return;
  }

  res.json(audited);
});

app.post('/api/ai/journalist-polish', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({
      ok: false,
      error: 'Read-only admin cannot polish or publish posts.',
    });
    return;
  }

  const amharicText = typeof req.body?.amharicText === 'string' ? req.body.amharicText : '';
  const sourceText = typeof req.body?.sourceText === 'string' ? req.body.sourceText : '';
  const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction : '';
  const publishNow = Boolean(req.body?.publishNow);
  const targetChannel =
    (typeof req.body?.targetChannel === 'string' && req.body.targetChannel.trim()) ||
    sharedWorkspaceState.publisherConfig.targetChannel.trim() ||
    DEFAULT_TARGET_CHANNEL;
  const watermarkHandle =
    (typeof req.body?.watermarkHandle === 'string' && req.body.watermarkHandle.trim()) ||
    DEFAULT_TARGET_CHANNEL;
  const mediaItems: MediaItem[] = Array.isArray(req.body?.mediaItems) ? req.body.mediaItems : [];
  const postId = typeof req.body?.postId === 'string' ? req.body.postId : null;
  const draftId = typeof req.body?.draftId === 'string' ? req.body.draftId : null;
  const sourcePostId =
    typeof req.body?.sourcePostId === 'string' ? req.body.sourcePostId : null;
  const sourceHandle =
    typeof req.body?.sourceHandle === 'string' ? req.body.sourceHandle : undefined;
  const sourceName =
    typeof req.body?.sourceName === 'string' ? req.body.sourceName : undefined;
  const incomingPolisherMode =
    typeof req.body?.polisherMode === 'string'
      ? (req.body.polisherMode as PolisherMode)
      : undefined;
  const incomingPolisherDirective =
    typeof req.body?.polisherDirective === 'string' ? req.body.polisherDirective : '';

  const pool = getSyncedGeminiPool();
  const excludeIds = [postId, draftId, sourcePostId].filter(
    (id): id is string => Boolean(id && id.trim())
  );

  // Isolated Agent 2 check strictly BEFORE Final Polisher
  const verdict = await withMemoryVerdictLock(async () =>
    runConsistencyVerdictAgent({
      pool,
      memories: storyMemories,
      candidate: {
        postId: postId ?? sourcePostId ?? draftId,
        channelHandle: sourceHandle,
        channelName: sourceName,
        originalText: sourceText || amharicText,
        amharicText,
        excludeMemoryIds: excludeIds,
      },
    })
  );

  if (verdict.aiWarning?.paused) {
    syncAiPauseToWorkspace(verdict.aiWarning);
  }

  if (!verdict.accepted) {
    res.status(409).json({
      ok: false,
      rejected: true,
      verdict: verdict.verdict,
      reason: verdict.reason,
      matchedMemoryIds: verdict.matchedMemoryIds,
      error: verdict.reason || 'Ignored by Consistency Agent as a redundant duplicate.',
      aiWarning: verdict.aiWarning,
    });
    return;
  }

  const effectiveMode: PolisherMode =
    incomingPolisherMode && incomingPolisherMode !== 'standard'
      ? incomingPolisherMode
      : verdict.polisherMode;
  const effectiveDirective =
    incomingPolisherDirective.trim() || verdict.polisherDirective;

  const polished = await runFinalJournalistAgent({
    pool,
    amharicText,
    sourceText,
    instruction,
    watermarkHandle,
    polisherMode: effectiveMode,
    polisherDirective: effectiveDirective,
  });

  if (polished.aiWarning?.paused) {
    syncAiPauseToWorkspace(polished.aiWarning);
  }

  if (!polished.ok || !polished.polishedText) {
    res.status(400).json({
      ok: false,
      error: polished.error || 'Could not polish post.',
      aiWarning: polished.aiWarning,
    });
    return;
  }

  if (postId) {
    const now = Date.now();
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      posts: sharedWorkspaceState.posts.map((p) =>
        p.id === postId
          ? {
              ...p,
              amharicText: polished.polishedText,
              adjusted: true,
            }
          : p
      ),
      updatedAt: now,
    };
    persistWorkspaceState();
  }

  if (!publishNow) {
    res.json({
      ok: true,
      polishedText: polished.polishedText,
      archetype: polished.archetype,
      editSummary: polished.editSummary,
      usedFallback: Boolean(polished.usedFallback),
      published: false,
      aiWarning: polished.aiWarning,
    });
    return;
  }

  const token = getEffectiveBotToken();
  if (!token) {
    res.status(503).json({
      ok: false,
      polishedText: polished.polishedText,
      archetype: polished.archetype,
      editSummary: polished.editSummary,
      usedFallback: Boolean(polished.usedFallback),
      published: false,
      error: 'Polished human post ready, but TELEGRAM_BOT_TOKEN is not configured on the server.',
      aiWarning: polished.aiWarning,
    });
    return;
  }

  const claim = publishGuard.acquire({
    targetChannel,
    postIds: [postId, sourcePostId, draftId],
    text: polished.polishedText,
    mediaItems,
  });
  if (!claim.allowed) {
    res.status(409).json({
      ok: false,
      duplicate: true,
      reason: claim.reason,
      polishedText: polished.polishedText,
      archetype: polished.archetype,
      editSummary: polished.editSummary,
      usedFallback: Boolean(polished.usedFallback),
      published: false,
      error:
        claim.reason === 'in_flight'
          ? 'This post is currently being sent to Telegram. Duplicate send blocked.'
          : 'This post (or identical content) was already published to the channel. Duplicate send blocked.',
      aiWarning: polished.aiWarning,
    });
    return;
  }

  let pubResult: Awaited<ReturnType<typeof publishToTelegramChannel>>;
  try {
    pubResult = await publishToTelegramChannel({
      botToken: token,
      targetChannel,
      text: polished.polishedText,
      mediaItems,
      downloadMtprotoMediaFn: downloadMtprotoMessageMedia,
    });
  } catch (err) {
    publishGuard.markFailed(claim.keys, { uncertain: true });
    throw err;
  }

  if (!pubResult.ok) {
    publishGuard.markFailed(claim.keys, {
      uncertain: isAmbiguousTelegramFailure(pubResult.error),
    });
    res.status(400).json({
      ok: false,
      polishedText: polished.polishedText,
      archetype: polished.archetype,
      editSummary: polished.editSummary,
      usedFallback: Boolean(polished.usedFallback),
      published: false,
      error: pubResult.error || 'Polished successfully, but sending to channel failed.',
      aiWarning: polished.aiWarning,
    });
    return;
  }

  const publishedAt = Date.now();
  const resolvedChatId = pubResult.chatId ?? targetChannel;
  publishGuard.markSent(claim.keys, pubResult.messageId ?? null, publishedAt);

  await withMemoryVerdictLock(async () => {
    const targetMemPostId = postId ?? sourcePostId ?? draftId ?? `pub-${publishedAt}`;
    const existingMem = storyMemories.find(
      (m) =>
        m.postId === targetMemPostId ||
        m.id === `mem-${targetMemPostId}` ||
        m.originalPostRef?.postId === targetMemPostId
    );
    const linkedPost = targetMemPostId
      ? sharedWorkspaceState.posts.find((p) => p.id === targetMemPostId)
      : undefined;
    const postedAtMs = existingMem?.postedAtMs ?? linkedPost?.postedAtMs ?? publishedAt;
    storyMemories = recordStoryMemory(storyMemories, {
      id: existingMem?.id ?? `mem-${targetMemPostId}`,
      postId: targetMemPostId,
      storyKey: existingMem?.storyKey ?? verdict.storyKey,
      storyThreadId: existingMem?.storyThreadId ?? verdict.storyThreadId,
      createdAt: existingMem?.createdAt ?? postedAtMs,
      postedAtMs,
      postedAtIso: new Date(postedAtMs).toISOString(),
      channelHandle: existingMem?.channelHandle ?? normalizeChannelKey(sourceHandle || resolvedChatId),
      channelName: existingMem?.channelName ?? sourceName,
      messageId: existingMem?.messageId ?? linkedPost?.telegramMessageId ?? null,
      summary: existingMem?.summary ?? (sourceText || polished.polishedText).slice(0, 320),
      entities: existingMem?.entities ?? [],
      claims: existingMem?.claims ?? [],
      ...(existingMem?.uniqueMarkers ? { uniqueMarkers: existingMem.uniqueMarkers } : {}),
      reportedBy: existingMem?.reportedBy ?? [],
      sourceKind: existingMem?.sourceKind ?? 'other',
      confirmationCount: Math.max(existingMem?.confirmationCount ?? 1, verdict.confirmationStage || 1),
      confirmedSources: existingMem?.confirmedSources ?? [],
      originalText: existingMem?.originalText || sourceText || amharicText || polished.polishedText,
      englishText: existingMem?.englishText ?? linkedPost?.englishText,
      amharicText: polished.polishedText,
      originalPostRef: buildOriginalPostPointer({
        ...(existingMem?.originalPostRef ?? {
          postId: targetMemPostId,
          channelHandle: normalizeChannelKey(sourceHandle || resolvedChatId),
          channelName: sourceName,
          messageId: linkedPost?.telegramMessageId ?? null,
          postedAtMs,
        }),
        publishedAtMs: publishedAt,
        publishedTelegramMessageId: pubResult.messageId ?? null,
      }),
      publishedToChannel: true,
    });
    persistStoryMemories();
  });

  const linkedDraft = draftId
    ? sharedWorkspaceState.drafts.find((d) => d.id === draftId)
    : undefined;
  removePublishedPostsFromServerWorkspace([postId, linkedDraft?.sourcePostId]);

  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    drafts: draftId
      ? sharedWorkspaceState.drafts.map((d) =>
          d.id === draftId
            ? {
                ...d,
                amharicText: polished.polishedText,
                status: 'published',
                publishedAt,
                telegramMessageId: pubResult.messageId ?? null,
              }
            : d
        )
      : sharedWorkspaceState.drafts,
    publisherConfig: {
      ...sharedWorkspaceState.publisherConfig,
      targetChannel: resolvedChatId,
      channelVerified: true,
      botIsAdmin: true,
      lastPublishedAt: publishedAt,
    },
    updatedAt: publishedAt,
  };
  persistWorkspaceState();

  res.json({
    ok: true,
    polishedText: polished.polishedText,
    archetype: polished.archetype,
    editSummary: polished.editSummary,
    verdict: verdict.verdict,
    polisherMode: effectiveMode,
    usedFallback: Boolean(polished.usedFallback),
    published: true,
    messageId: pubResult.messageId ?? null,
    chatId: resolvedChatId,
    publishedAt,
    aiWarning: polished.aiWarning,
  });
});

app.get('/api/telegram/bot/status', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const info = await resolveCachedBotProfile();
  if (info.configured && info.bot) {
    await autoVerifyTargetChannelIfNeeded();
  }
  res.json({
    ok: true,
    configured: info.configured,
    source: info.source,
    bot: info.bot,
    error: info.error ?? null,
    publisherConfig: {
      ...sharedWorkspaceState.publisherConfig,
      targetChannel:
        sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL,
    },
  });
});

app.post('/api/telegram/bot/token', async (req, res) => {
  if (!requireOwnerInvite(req, res)) return;
  const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!rawToken) {
    runtimeBotTokenOverride = null;
    cachedBotProfile = null;
    const info = await resolveCachedBotProfile();
    res.json({
      ok: true,
      configured: info.configured,
      source: info.source,
      bot: info.bot,
    });
    return;
  }

  const profileRes = await getTelegramBotProfile(rawToken);
  if (!profileRes.ok || !profileRes.bot) {
    res.status(400).json({
      ok: false,
      error: profileRes.error || 'Invalid Telegram Bot Token.',
    });
    return;
  }

  runtimeBotTokenOverride = rawToken;
  cachedBotProfile = { token: rawToken, profile: profileRes.bot, cachedAt: Date.now() };
  res.json({
    ok: true,
    configured: true,
    source: 'runtime',
    bot: profileRes.bot,
  });
});

app.post('/api/telegram/bot/verify-channel', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot change destination channel.' });
    return;
  }

  const rawChannel =
    typeof req.body?.targetChannel === 'string' ? req.body.targetChannel.trim() : '';
  const parsed = normalizeTargetChannelInput(rawChannel);
  if (!parsed.ok) {
    res.status(400).json({ ok: false, error: parsed.error });
    return;
  }

  const token = getEffectiveBotToken();
  if (!token) {
    // Save channel handle cleanly while explaining bot token is needed for live verification
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      publisherConfig: {
        ...sharedWorkspaceState.publisherConfig,
        targetChannel: parsed.displayHandle,
        channelVerified: false,
        botIsAdmin: false,
      },
      updatedAt: Date.now(),
    };
    res.status(400).json({
      ok: false,
      savedChannel: parsed.displayHandle,
      publisherConfig: sharedWorkspaceState.publisherConfig,
      error: 'TELEGRAM_BOT_TOKEN is not configured yet. Add the bot token to verify channel admin status.',
    });
    return;
  }

  const verified = await verifyBotChannelAccess(token, parsed.displayHandle);
  const nextConfig = {
    ...sharedWorkspaceState.publisherConfig,
    targetChannel: verified.chatId || parsed.displayHandle,
    channelTitle: verified.title || parsed.displayHandle,
    channelVerified: Boolean(verified.ok),
    botIsAdmin: Boolean(verified.botIsAdmin),
  };

  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    publisherConfig: nextConfig,
    updatedAt: Date.now(),
  };
  persistWorkspaceState();

  res.json({
    ok: verified.ok,
    botUsername: verified.botUsername ?? null,
    publisherConfig: nextConfig,
    error: verified.error ?? null,
  });
});

app.post('/api/telegram/publish', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot publish to Telegram channel.' });
    return;
  }

  const token = getEffectiveBotToken();
  if (!token) {
    res.status(503).json({
      ok: false,
      error: 'TELEGRAM_BOT_TOKEN is not configured on the server.',
    });
    return;
  }

  const targetChannel =
    (typeof req.body?.targetChannel === 'string' && req.body.targetChannel.trim()) ||
    sharedWorkspaceState.publisherConfig.targetChannel.trim() ||
    DEFAULT_TARGET_CHANNEL;
  if (!targetChannel) {
    res.status(400).json({
      ok: false,
      error: 'Set a destination Telegram channel first in the Telegram tab.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const mediaItems: MediaItem[] = Array.isArray(req.body?.mediaItems) ? req.body.mediaItems : [];
  const draftId = typeof req.body?.draftId === 'string' ? req.body.draftId : null;
  const postId = typeof req.body?.postId === 'string' ? req.body.postId : null;

  const linkedDraftCheck = draftId
    ? sharedWorkspaceState.drafts.find((d) => d.id === draftId)
    : undefined;
  const claim = publishGuard.acquire({
    targetChannel,
    postIds: [postId, draftId, linkedDraftCheck?.sourcePostId],
    text,
    mediaItems,
  });
  if (!claim.allowed) {
    res.status(409).json({
      ok: false,
      duplicate: true,
      reason: claim.reason,
      error:
        claim.reason === 'in_flight'
          ? 'This post is currently being sent to Telegram. Duplicate send blocked.'
          : 'This post (or identical content) was already published to the channel. Duplicate send blocked.',
    });
    return;
  }

  let result: Awaited<ReturnType<typeof publishToTelegramChannel>>;
  try {
    result = await publishToTelegramChannel({
      botToken: token,
      targetChannel,
      text,
      mediaItems,
      downloadMtprotoMediaFn: downloadMtprotoMessageMedia,
    });
  } catch (err) {
    publishGuard.markFailed(claim.keys, { uncertain: true });
    throw err;
  }

  if (!result.ok) {
    publishGuard.markFailed(claim.keys, {
      uncertain: isAmbiguousTelegramFailure(result.error),
    });
    res.status(400).json({ ok: false, error: result.error });
    return;
  }

  const publishedAt = Date.now();
  const resolvedChatId = result.chatId ?? targetChannel;
  publishGuard.markSent(claim.keys, result.messageId ?? null, publishedAt);
  const linkedPost = postId
    ? sharedWorkspaceState.posts.find((p) => p.id === postId)
    : undefined;
  const linkedDraft = draftId
    ? sharedWorkspaceState.drafts.find((d) => d.id === draftId)
    : undefined;

  await withMemoryVerdictLock(async () => {
    const targetMemPostId = postId ?? linkedDraft?.sourcePostId ?? draftId ?? `pub-${publishedAt}`;
    const existingMem = storyMemories.find(
      (m) =>
        m.postId === targetMemPostId ||
        m.id === `mem-${targetMemPostId}` ||
        m.originalPostRef?.postId === targetMemPostId
    );
    const postedAtMs = existingMem?.postedAtMs ?? linkedPost?.postedAtMs ?? publishedAt;
    storyMemories = recordStoryMemory(storyMemories, {
      id: existingMem?.id ?? `mem-${targetMemPostId}`,
      postId: targetMemPostId,
      storyKey: existingMem?.storyKey ?? normalizeStoryKey(undefined, text),
      storyThreadId:
        existingMem?.storyThreadId ??
        linkedPost?.storyThreadId ??
        linkedDraft?.storyThreadId ??
        `thread-${normalizeStoryKey(undefined, text)}`,
      createdAt: existingMem?.createdAt ?? postedAtMs,
      postedAtMs,
      postedAtIso: new Date(postedAtMs).toISOString(),
      channelHandle: existingMem?.channelHandle ?? normalizeChannelKey(linkedPost?.sourceHandle || resolvedChatId),
      channelName: existingMem?.channelName ?? linkedPost?.sourceName,
      messageId: existingMem?.messageId ?? linkedPost?.telegramMessageId ?? null,
      summary: existingMem?.summary ?? (linkedPost?.englishText || text).slice(0, 320),
      entities: existingMem?.entities ?? [],
      claims: existingMem?.claims ?? [],
      ...(existingMem?.uniqueMarkers ? { uniqueMarkers: existingMem.uniqueMarkers } : {}),
      reportedBy: existingMem?.reportedBy ?? [],
      sourceKind: existingMem?.sourceKind ?? 'other',
      confirmationCount: existingMem?.confirmationCount ?? 1,
      confirmedSources: existingMem?.confirmedSources ?? [],
      originalText:
        existingMem?.originalText ||
        linkedPost?.originalText ||
        linkedDraft?.sourceText ||
        text,
      englishText: existingMem?.englishText ?? linkedPost?.englishText,
      amharicText: text,
      originalPostRef: buildOriginalPostPointer({
        ...(existingMem?.originalPostRef ?? {
          postId: targetMemPostId,
          channelHandle: normalizeChannelKey(linkedPost?.sourceHandle || resolvedChatId),
          channelName: linkedPost?.sourceName,
          messageId: linkedPost?.telegramMessageId ?? null,
          postedAtMs,
        }),
        publishedAtMs: publishedAt,
        publishedTelegramMessageId: result.messageId ?? null,
      }),
      publishedToChannel: true,
    });
    persistStoryMemories();
  });

  removePublishedPostsFromServerWorkspace([postId, linkedDraft?.sourcePostId]);

  sharedWorkspaceState = {
    ...sharedWorkspaceState,
    drafts: draftId
      ? sharedWorkspaceState.drafts.map((d) =>
          d.id === draftId
            ? {
                ...d,
                status: 'published',
                publishedAt,
                telegramMessageId: result.messageId ?? null,
              }
            : d
        )
      : sharedWorkspaceState.drafts,
    publisherConfig: {
      ...sharedWorkspaceState.publisherConfig,
      targetChannel: resolvedChatId,
      channelVerified: true,
      botIsAdmin: true,
      lastPublishedAt: publishedAt,
    },
    updatedAt: publishedAt,
  };
  persistWorkspaceState();

  res.json({
    ok: true,
    messageId: result.messageId ?? null,
    chatId: resolvedChatId,
    publishedAt,
  });
});

app.post('/api/ai/agent', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot run the AI publishing agent.' });
    return;
  }

  const amharicText = typeof req.body?.amharicText === 'string' ? req.body.amharicText : '';
  const sourceText = typeof req.body?.sourceText === 'string' ? req.body.sourceText : '';
  const instruction =
    typeof req.body?.instruction === 'string'
      ? req.body.instruction
      : sharedWorkspaceState.publisherConfig.scheduleInstruction;

  const autonomousPostEnabled =
    typeof req.body?.autonomousPostEnabled === 'boolean'
      ? req.body.autonomousPostEnabled
      : sharedWorkspaceState.publisherConfig.autonomousPostEnabled;

  const targetChannel =
    (typeof req.body?.targetChannel === 'string' && req.body.targetChannel.trim()) ||
    sharedWorkspaceState.publisherConfig.targetChannel.trim();

  const mediaItems: MediaItem[] = Array.isArray(req.body?.mediaItems) ? req.body.mediaItems : [];
  const averageViews =
    typeof req.body?.averageViews === 'number' && Number.isFinite(req.body.averageViews)
      ? req.body.averageViews
      : computeFeedAverageViews(sharedWorkspaceState.posts);
  const postViewsCount =
    typeof req.body?.postViewsCount === 'number' && Number.isFinite(req.body.postViewsCount)
      ? req.body.postViewsCount
      : 0;
  const postId = typeof req.body?.postId === 'string' ? req.body.postId : null;
  const sourcePostId =
    typeof req.body?.sourcePostId === 'string' ? req.body.sourcePostId : null;
  const sourceHandle =
    typeof req.body?.sourceHandle === 'string' ? req.body.sourceHandle : undefined;
  const sourceName =
    typeof req.body?.sourceName === 'string' ? req.body.sourceName : undefined;
  const incomingPolisherMode =
    typeof req.body?.polisherMode === 'string'
      ? (req.body.polisherMode as PolisherMode)
      : undefined;
  const incomingPolisherDirective =
    typeof req.body?.polisherDirective === 'string' ? req.body.polisherDirective : '';

  const pool = getSyncedGeminiPool();
  const excludeIds = [postId, sourcePostId].filter((id): id is string => Boolean(id && id.trim()));

  const alreadyPolished = Boolean(req.body?.alreadyPolished);

  const incomingDraftKey = normalizeDraftDedupBody(amharicText || sourceText);
  const incomingSourceKey = normalizeDraftDedupBody(sourceText || '');
  const existingDuplicateDraft = sharedWorkspaceState.drafts.find((d) => {
    if (excludeIds.length > 0 && d.sourcePostId && excludeIds.includes(d.sourcePostId)) {
      return true;
    }
    const existingBodyKey = normalizeDraftDedupBody(d.amharicText || d.sourceText || '');
    const existingSourceKey = normalizeDraftDedupBody(d.sourceText || '');
    if (incomingDraftKey.length >= 24 && existingBodyKey === incomingDraftKey) {
      return true;
    }
    if (incomingSourceKey.length >= 24 && existingSourceKey === incomingSourceKey) {
      return true;
    }
    return false;
  });
  if (existingDuplicateDraft) {
    res.json({
      ok: true,
      rejected: true,
      tool: 'rejected_duplicate',
      verdict: 'reject_duplicate',
      published: false,
      reason:
        existingDuplicateDraft.status === 'published'
          ? 'Story already published from Drafts.'
          : 'Duplicate post already in Drafts queue.',
      aiWarning: pool.getStatus(),
    });
    return;
  }

  // Isolated Agent 2 Consistency & Weekly Memory Verdict Check BEFORE routing or publishing
  const verdict = await withMemoryVerdictLock(async () =>
    runConsistencyVerdictAgent({
      pool,
      memories: storyMemories,
      candidate: {
        postId: postId ?? sourcePostId,
        channelHandle: sourceHandle,
        channelName: sourceName,
        originalText: sourceText || amharicText,
        amharicText,
        excludeMemoryIds: excludeIds,
      },
    })
  );

  if (verdict.aiWarning?.paused) {
    syncAiPauseToWorkspace(verdict.aiWarning);
  }

  if (!verdict.accepted) {
    res.json({
      ok: true,
      rejected: true,
      tool: 'rejected_duplicate',
      verdict: verdict.verdict,
      published: false,
      reason: verdict.reason,
      matchedMemoryIds: verdict.matchedMemoryIds,
      aiWarning: verdict.aiWarning,
    });
    return;
  }

  const effectiveMode: PolisherMode =
    incomingPolisherMode && incomingPolisherMode !== 'standard'
      ? incomingPolisherMode
      : verdict.polisherMode;
  const effectiveDirective =
    incomingPolisherDirective.trim() || verdict.polisherDirective;

  const decision = await runPublisherAgent({
    pool,
    amharicText,
    sourceText,
    instruction,
    autonomousPostEnabled,
    hasTargetChannel: Boolean(targetChannel && getEffectiveBotToken()),
    averageViews,
    postViewsCount,
    pendingDraftsCount: sanitizeDraftQueue(sharedWorkspaceState.drafts).filter(
      (d) => d.status !== 'published'
    ).length,
    defaultGapMinutes: sharedWorkspaceState.publisherConfig.defaultGapMinutes || 120,
    preserveAmharicText: alreadyPolished,
  });

  if (decision.aiWarning?.paused) {
    syncAiPauseToWorkspace(decision.aiWarning);
  }

  if (!decision.ok) {
    res.status(400).json({
      ok: false,
      error: decision.error || 'Agent could not process post.',
      aiWarning: decision.aiWarning,
    });
    return;
  }

  // Execute autonomous channel publish ONLY when autonomousPostEnabled === true
  if (decision.tool === 'publish_post' && autonomousPostEnabled && targetChannel) {
    const polished = alreadyPolished
      ? {
          ok: true,
          polishedText: decision.amharicText,
          usedFallback: false,
          aiWarning: decision.aiWarning,
        }
      : await runFinalJournalistAgent({
          pool,
          amharicText: decision.amharicText,
          sourceText,
          watermarkHandle: targetChannel || DEFAULT_TARGET_CHANNEL,
          polisherMode: effectiveMode,
          polisherDirective: effectiveDirective,
        });
    if (polished.aiWarning?.paused) {
      syncAiPauseToWorkspace(polished.aiWarning);
    }
    const finalText = polished.ok && polished.polishedText ? polished.polishedText : decision.amharicText;
    const token = getEffectiveBotToken();
    const claim = publishGuard.acquire({
      targetChannel,
      postIds: [postId, sourcePostId],
      text: finalText,
      mediaItems,
    });
    if (!claim.allowed) {
      res.status(409).json({
        ok: false,
        duplicate: true,
        published: false,
        reason: claim.reason,
        error:
          claim.reason === 'in_flight'
            ? 'This post is currently being sent to Telegram. Duplicate send blocked.'
            : 'This post (or identical content) was already published to the channel. Duplicate send blocked.',
      });
      return;
    }

    let pubResult: Awaited<ReturnType<typeof publishToTelegramChannel>>;
    try {
      pubResult = await publishToTelegramChannel({
        botToken: token,
        targetChannel,
        text: finalText,
        mediaItems,
        downloadMtprotoMediaFn: downloadMtprotoMessageMedia,
      });
    } catch (err) {
      publishGuard.markFailed(claim.keys, { uncertain: true });
      throw err;
    }

    if (!pubResult.ok) {
      publishGuard.markFailed(claim.keys, {
        uncertain: isAmbiguousTelegramFailure(pubResult.error),
      });
    }

    if (pubResult.ok) {
      const publishedAt = Date.now();
      publishGuard.markSent(claim.keys, pubResult.messageId ?? null, publishedAt);
      await withMemoryVerdictLock(async () => {
        const memPostId = postId ?? sourcePostId ?? `agent-${publishedAt}`;
        const existingMem = storyMemories.find(
          (m) =>
            m.postId === memPostId ||
            m.id === `mem-${memPostId}` ||
            m.originalPostRef?.postId === memPostId
        );
        const linkedPost = sharedWorkspaceState.posts.find((p) => p.id === memPostId);
        const postedAtMs = existingMem?.postedAtMs ?? linkedPost?.postedAtMs ?? publishedAt;
        storyMemories = recordStoryMemory(storyMemories, {
          id: existingMem?.id ?? `mem-${memPostId}`,
          postId: memPostId,
          storyKey: existingMem?.storyKey ?? verdict.storyKey,
          storyThreadId: existingMem?.storyThreadId ?? verdict.storyThreadId,
          createdAt: existingMem?.createdAt ?? postedAtMs,
          postedAtMs,
          postedAtIso: new Date(postedAtMs).toISOString(),
          channelHandle: existingMem?.channelHandle ?? normalizeChannelKey(sourceHandle || targetChannel),
          channelName: existingMem?.channelName ?? sourceName,
          messageId: existingMem?.messageId ?? linkedPost?.telegramMessageId ?? null,
          summary: existingMem?.summary ?? (sourceText || finalText).slice(0, 320),
          entities: existingMem?.entities ?? [],
          claims: existingMem?.claims ?? [],
          ...(existingMem?.uniqueMarkers ? { uniqueMarkers: existingMem.uniqueMarkers } : {}),
          reportedBy: existingMem?.reportedBy ?? [],
          sourceKind: existingMem?.sourceKind ?? 'other',
          confirmationCount: Math.max(existingMem?.confirmationCount ?? 1, verdict.confirmationStage || 1),
          confirmedSources: existingMem?.confirmedSources ?? [],
          originalText: existingMem?.originalText || sourceText || amharicText || finalText,
          englishText: existingMem?.englishText ?? linkedPost?.englishText,
          amharicText: finalText,
          originalPostRef: buildOriginalPostPointer({
            ...(existingMem?.originalPostRef ?? {
              postId: memPostId,
              channelHandle: normalizeChannelKey(sourceHandle || targetChannel),
              channelName: sourceName,
              messageId: linkedPost?.telegramMessageId ?? null,
              postedAtMs,
            }),
            publishedAtMs: publishedAt,
            publishedTelegramMessageId: pubResult.messageId ?? null,
          }),
          publishedToChannel: true,
        });
        persistStoryMemories();
      });

      removePublishedPostsFromServerWorkspace([postId, sourcePostId]);

      sharedWorkspaceState = {
        ...sharedWorkspaceState,
        publisherConfig: {
          ...sharedWorkspaceState.publisherConfig,
          lastPublishedAt: publishedAt,
        },
        updatedAt: publishedAt,
      };
      persistWorkspaceState();
      res.json({
        ok: true,
        tool: 'publish_post',
        published: true,
        verdict: verdict.verdict,
        polisherMode: effectiveMode,
        messageId: pubResult.messageId ?? null,
        chatId: pubResult.chatId ?? targetChannel,
        publishedAt,
        amharicText: finalText,
        reason: decision.reason,
        aiWarning: polished.aiWarning ?? decision.aiWarning,
      });
      return;
    }

    // If channel publish failed (e.g., bot not admin), keep safely in Drafts
    res.json({
      ok: true,
      tool: 'draft_post',
      published: false,
      downgradedFromPublish: true,
      verdict: verdict.verdict,
      polisherMode: effectiveMode,
      polisherDirective: effectiveDirective,
      storyThreadId: verdict.storyThreadId,
      amharicText: decision.amharicText,
      gapMinutes: decision.gapMinutes,
      prioritizeByViews: decision.prioritizeByViews,
      reason: `Kept in Drafts because channel send failed: ${pubResult.error}`,
      aiWarning: decision.aiWarning,
    });
    return;
  }

  // If scheduling requested, also compute suggested logical slot timestamp
  let suggestedScheduledFor: number | null = null;
  if (decision.tool === 'schedule_draft') {
    const tempDraftId = 'agent-preview';
    const scheduled = computeLogicalDraftSchedule({
      drafts: [
        ...sharedWorkspaceState.drafts,
        {
          id: tempDraftId,
          sourceText,
          amharicText: decision.amharicText,
          sourceName: 'Agent',
          sourceHandle: '@agent',
          mediaItems,
          updatedAt: Date.now(),
          timestampLabel: 'now',
          sourceViewsCount: postViewsCount,
        },
      ],
      posts: sharedWorkspaceState.posts,
      instruction: `${decision.gapMinutes} minutes ${decision.prioritizeByViews ? 'average views' : ''}`,
      lastPublishedAt: sharedWorkspaceState.publisherConfig.lastPublishedAt,
      defaultGapMinutes: decision.gapMinutes,
    });
    suggestedScheduledFor =
      scheduled.drafts.find((d) => d.id === tempDraftId)?.scheduledFor ?? null;
  }

  res.json({
    ok: true,
    tool: decision.tool,
    published: false,
    downgradedFromPublish: decision.downgradedFromPublish,
    verdict: verdict.verdict,
    polisherMode: effectiveMode,
    polisherDirective: effectiveDirective,
    storyThreadId: verdict.storyThreadId,
    amharicText: decision.amharicText,
    gapMinutes: decision.gapMinutes,
    prioritizeByViews: decision.prioritizeByViews,
    scheduledFor: suggestedScheduledFor,
    reason: decision.reason,
    aiWarning: decision.aiWarning,
  });
});

// Internal searchable current-week memory API & isolated consistency verdict inspection (zero UI exposure)
app.get('/api/internal/memories/search', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }

  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
  const sourceKind =
    typeof req.query.kind === 'string'
      ? normalizeMemorySourceKind(req.query.kind)
      : undefined;
  const limitRaw = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 20;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, limitRaw) : 20;

  const weekMemories = getCurrentWeekMemories(storyMemories);
  const matches = searchStoryMemories(weekMemories, {
    text: q,
    channelHandle: channel,
    sourceKind: typeof req.query.kind === 'string' ? sourceKind : undefined,
    limit,
  });

  res.json({
    ok: true,
    totalWeekMemories: weekMemories.length,
    count: matches.length,
    results: matches.map((m) => ({
      score: m.score,
      matchedTerms: m.matchedTerms,
      memory: m.memory,
    })),
  });
});

app.post('/api/ai/consistency-verdict', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }

  const originalText = typeof req.body?.originalText === 'string' ? req.body.originalText : '';
  const englishText = typeof req.body?.englishText === 'string' ? req.body.englishText : undefined;
  const amharicText = typeof req.body?.amharicText === 'string' ? req.body.amharicText : undefined;
  const memorySummary = typeof req.body?.memorySummary === 'string' ? req.body.memorySummary : undefined;
  const channelHandle = typeof req.body?.channelHandle === 'string' ? req.body.channelHandle : undefined;
  const channelName = typeof req.body?.channelName === 'string' ? req.body.channelName : undefined;
  const reportedBy = normalizeSourceList(req.body?.reportedBy);
  const entities = Array.isArray(req.body?.entities)
    ? req.body.entities.filter((e: unknown): e is string => typeof e === 'string')
    : undefined;
  const claims = Array.isArray(req.body?.claims)
    ? req.body.claims.filter((c: unknown): c is string => typeof c === 'string')
    : undefined;
  const postId = typeof req.body?.postId === 'string' ? req.body.postId : null;
  const excludeMemoryIds = Array.isArray(req.body?.excludeMemoryIds)
    ? req.body.excludeMemoryIds.filter((id: unknown): id is string => typeof id === 'string')
    : undefined;

  const pool = getSyncedGeminiPool();
  const verdict = await withMemoryVerdictLock(async () =>
    runConsistencyVerdictAgent({
      pool,
      memories: storyMemories,
      candidate: {
        postId,
        channelHandle,
        channelName,
        originalText,
        englishText,
        amharicText,
        memorySummary,
        entities,
        claims,
        reportedBy,
        sourceKind: normalizeMemorySourceKind(req.body?.sourceKind),
        storyKey: typeof req.body?.storyKey === 'string' ? req.body.storyKey : undefined,
        excludeMemoryIds,
      },
    })
  );

  res.json(verdict);
});

app.get('/api/agi/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }

  const workingHours = getEffectiveWorkingHours(sharedWorkspaceState.publisherConfig);
  const temporal = getTemporalContext(Date.now(), {
    workingStartHour: workingHours.startHour,
    workingEndHour: workingHours.endHour,
    timezone: workingHours.timezone,
  });

  res.json({
    ok: true,
    adminTitle: AGI_ADMIN_TITLE,
    temporal,
    workingHours,
    agiState: sharedWorkspaceState.agiState ?? null,
    autonomousPostEnabled: Boolean(sharedWorkspaceState.publisherConfig.autonomousPostEnabled),
  });
});

app.post('/api/agi/run', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await syncSharedStateFromRemote(req, res);
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.role === 'admin' && caller.muted) {
    res.status(403).json({
      ok: false,
      error: 'Read-only admin cannot trigger autonomous editorial cycles.',
    });
    return;
  }

  const hasConfigOverride =
    typeof req.body?.workingHoursStartHour === 'number' ||
    typeof req.body?.workingHoursEndHour === 'number' ||
    typeof req.body?.autonomousPostEnabled === 'boolean' ||
    typeof req.body?.defaultGapMinutes === 'number';

  if (hasConfigOverride) {
    sharedWorkspaceState = {
      ...sharedWorkspaceState,
      publisherConfig: {
        ...sharedWorkspaceState.publisherConfig,
        ...(typeof req.body?.workingHoursStartHour === 'number'
          ? { workingHoursStartHour: req.body.workingHoursStartHour }
          : {}),
        ...(typeof req.body?.workingHoursEndHour === 'number'
          ? { workingHoursEndHour: req.body.workingHoursEndHour }
          : {}),
        ...(typeof req.body?.autonomousPostEnabled === 'boolean'
          ? { autonomousPostEnabled: req.body.autonomousPostEnabled }
          : {}),
        ...(typeof req.body?.defaultGapMinutes === 'number'
          ? { defaultGapMinutes: req.body.defaultGapMinutes }
          : {}),
      },
      updatedAt: Date.now(),
    };
    persistWorkspaceState();
  }

  const executeLive = req.body?.executeLive !== false;
  const outcome = await runAutonomousAgiCycleOnServer({
    executeLive,
    reason: 'manual_trigger',
  });

  res.json({
    ...outcome,
    workspace: {
      ...sharedWorkspaceState,
      posts: sharedWorkspaceState.posts.filter((p) => !p.publishedToChannelAt),
      rawQueue: sanitizeRawQueue(sharedWorkspaceState.rawQueue ?? [], {
        deletedPostIds: sharedWorkspaceState.deletedPostIds,
        existingPostIds: sharedWorkspaceState.posts.map((p) => p.id),
      }),
      drafts: sanitizeDraftQueue(sharedWorkspaceState.drafts, {
        deletedDraftIds: sharedWorkspaceState.deletedDraftIds,
      }),
      admins: sanitizeAdminsForRole(sharedWorkspaceState.admins, caller.role),
    },
  });
});

function parseReinforceAdminIdAllowlist(): Set<string> {
  const raw = process.env.REINFORCE_ADMIN_IDS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function isValidTelegramWebhookSecret(req: express.Request): {
  configured: boolean;
  valid: boolean;
} {
  const expected = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!expected) return { configured: false, valid: true };
  const received = String(req.header('x-telegram-bot-api-secret-token') || '').trim();
  if (!received || received.length !== expected.length) {
    return { configured: true, valid: false };
  }
  const ok = crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
  return { configured: true, valid: ok };
}

app.get('/api/reinforce', (req, res) => {
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  res.json({
    ok: true,
    rules: reinforcementRules,
  });
});

app.delete('/api/reinforce/:id', (req, res) => {
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot delete reinforcement rules.' });
    return;
  }
  const targetId = String(req.params.id || '').trim();
  if (!targetId) {
    res.status(400).json({ ok: false, error: 'Rule ID is required.' });
    return;
  }
  const before = reinforcementRules.length;
  reinforcementRules = reinforcementRules.filter((r) => r.id !== targetId);
  if (reinforcementRules.length === before) {
    res.status(404).json({ ok: false, error: 'Reinforcement rule not found.' });
    return;
  }
  persistReinforcementRules();
  res.json({ ok: true, rules: reinforcementRules });
});

app.post('/api/reinforce', async (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const isTelegramUpdate = Boolean(
    body &&
      (body.update_id !== undefined ||
        body.message !== undefined ||
        body.channel_post !== undefined ||
        body.edited_message !== undefined)
  );

  // Mode 1: Telegram Bot API Webhook Update (silent edit-then-save; NEVER replies in chat)
  if (isTelegramUpdate) {
    const secretCheck = isValidTelegramWebhookSecret(req);
    if (!secretCheck.valid) {
      res.status(403).json({ ok: false, error: 'Invalid Telegram webhook secret.' });
      return;
    }

    const parsed = parseTelegramReinforceUpdate(body);
    if (!parsed.isReinforceCommand || !parsed.feedbackText) {
      res.status(200).json({ ok: true, ignored: true });
      return;
    }

    // Acknowledge immediately so Telegram never retries slow LLM executions.
    res.status(200).json({ ok: true, accepted: true });

    void withReinforceLock(async () => {
      try {
        const botToken = getEffectiveBotToken();
        const targetChannel =
          sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL;
        const allowedIds = parseReinforceAdminIdAllowlist();

        let isAuthorizedAdmin = false;
        if (parsed.userId !== null && allowedIds.has(String(parsed.userId))) {
          isAuthorizedAdmin = true;
        } else if (botToken && parsed.userId !== null && parsed.chatId) {
          const chatCheck = await verifyTelegramGroupAdmin({
            botToken,
            chatId: parsed.chatId,
            userId: parsed.userId,
          });
          isAuthorizedAdmin = chatCheck.isAdmin;
          if (!isAuthorizedAdmin && parsed.targetChannelChatId) {
            const channelCheck = await verifyTelegramGroupAdmin({
              botToken,
              chatId: parsed.targetChannelChatId,
              userId: parsed.userId,
            });
            isAuthorizedAdmin = channelCheck.isAdmin;
          }
        } else if (
          secretCheck.configured &&
          parsed.userId === null &&
          body?.channel_post !== undefined &&
          parsed.chatId
        ) {
          isAuthorizedAdmin = true;
        }

        if (!isAuthorizedAdmin) {
          return;
        }

        const result = await runReinforceAgent({
          pool: getSyncedGeminiPool(),
          feedbackText: parsed.feedbackText,
          repliedPostText: parsed.repliedPostText,
          highlightedQuote: parsed.highlightedQuote,
          targetChannel,
          existingRules: reinforcementRules,
        });
        if (!result.ok) {
          console.warn('[Reinforce] Agent failed silently:', result.error);
          return;
        }

        // Step 1: Surgically edit the bot's own channel message FIRST.
        if (
          result.editedPostText &&
          parsed.targetChannelChatId &&
          parsed.targetChannelMessageId !== null &&
          botToken
        ) {
          const editRes = await editTelegramChannelMessage({
            botToken,
            chatId: parsed.targetChannelChatId,
            messageId: parsed.targetChannelMessageId,
            text: result.editedPostText,
            hasMedia: parsed.hasMedia,
          });
          if (!editRes.ok) {
            console.warn('[Reinforce] Channel message edit failed:', editRes.error);
          }
        }

        // Step 2: Persist structured Header/Description/Content rules SECOND.
        if (result.rules.length > 0) {
          const upserted = upsertReinforcementRules(
            reinforcementRules,
            result.rules.map((rule) => ({
              ...rule,
              sourceMessageId: parsed.targetChannelMessageId,
              createdByAdminId: parsed.userId !== null ? String(parsed.userId) : 'channel_admin',
            }))
          );
          reinforcementRules = upserted.rules;
          persistReinforcementRules();
        }
      } catch (err) {
        console.warn('[Reinforce] Webhook processing error:', err);
      }
    });
    return;
  }

  // Mode 2: Authenticated Workspace Admin API
  const caller = verifyWorkspaceCaller(req);
  if (!caller.ok) {
    res.status(caller.statusCode).json({ ok: false, error: caller.error });
    return;
  }
  if (caller.muted) {
    res.status(403).json({ ok: false, error: 'Read-only admin cannot submit /reinforce feedback.' });
    return;
  }

  const feedbackText = typeof body?.feedbackText === 'string' ? body.feedbackText.trim() : '';
  if (!feedbackText) {
    res.status(400).json({ ok: false, error: 'feedbackText is required.' });
    return;
  }

  const repliedPostText =
    typeof body?.repliedPostText === 'string' ? body.repliedPostText : '';
  const highlightedQuote =
    typeof body?.highlightedQuote === 'string' && body.highlightedQuote.trim()
      ? body.highlightedQuote.trim()
      : null;
  const channelChatId =
    typeof body?.channelChatId === 'string' && body.channelChatId.trim()
      ? body.channelChatId.trim()
      : null;
  const channelMessageId =
    typeof body?.channelMessageId === 'number' && Number.isFinite(body.channelMessageId)
      ? body.channelMessageId
      : null;
  const hasMedia = Boolean(body?.hasMedia);
  const sourcePostId =
    typeof body?.sourcePostId === 'string' && body.sourcePostId.trim()
      ? body.sourcePostId.trim()
      : null;

  try {
    const outcome = await withReinforceLock(async () => {
      const targetChannel =
        sharedWorkspaceState.publisherConfig.targetChannel || DEFAULT_TARGET_CHANNEL;
      const result = await runReinforceAgent({
        pool: getSyncedGeminiPool(),
        feedbackText,
        repliedPostText,
        highlightedQuote,
        targetChannel,
        existingRules: reinforcementRules,
      });
      if (!result.ok) {
        return {
          ok: false as const,
          statusCode: 502,
          error: result.error || 'Reinforcement agent failed.',
          aiWarning: result.aiWarning,
        };
      }

      // Step 1: Edit channel message first if target coordinates & bot token are supplied.
      let editResult: { ok: boolean; unchanged?: boolean; error?: string } | null = null;
      const botToken = getEffectiveBotToken();
      if (result.editedPostText && channelChatId && channelMessageId !== null && botToken) {
        editResult = await editTelegramChannelMessage({
          botToken,
          chatId: channelChatId,
          messageId: channelMessageId,
          text: result.editedPostText,
          hasMedia,
        });
      }

      // Step 2: Save structured rules second.
      const adminId =
        caller.role === 'owner' ? 'owner' : caller.admin.telegramId || caller.admin.id;
      const upserted = upsertReinforcementRules(
        reinforcementRules,
        result.rules.map((rule) => ({
          ...rule,
          sourcePostId,
          sourceMessageId: channelMessageId,
          createdByAdminId: adminId,
        }))
      );
      if (upserted.addedCount > 0 || upserted.updatedCount > 0) {
        reinforcementRules = upserted.rules;
        persistReinforcementRules();
      }

      return {
        ok: true as const,
        editedPostText: result.editedPostText,
        editSummary: result.editSummary,
        editResult,
        addedCount: upserted.addedCount,
        updatedCount: upserted.updatedCount,
        touchedRules: upserted.touched,
        rules: reinforcementRules,
      };
    });

    if (!outcome.ok) {
      res.status(outcome.statusCode).json(outcome);
      return;
    }
    res.json(outcome);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected reinforcement error.',
    });
  }
});

const isProductionRuntime =
  process.env.NODE_ENV === 'production' || Boolean(process.env.WASMER_APP_ID);

if (!isProductionRuntime) {
  const viteModule = 'vite';
  const { createServer: createViteServer } = (await import(
    /* @vite-ignore */ viteModule
  )) as typeof import('vite');
  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: process.env.DISABLE_HMR !== 'true',
    },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const distPath = fs.existsSync(path.resolve(__dirname, 'dist', 'index.html'))
    ? path.resolve(__dirname, 'dist')
    : path.resolve(process.cwd(), 'dist');
  const indexPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(indexPath);
    });
  }
}

// Export app for serverless deployment (Vercel)
export default app;

if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  setInterval(() => {
    void processDueScheduledDraftsOnServer().catch(() => 0);
  }, 15_000);

  setInterval(() => {
    if (
      sharedWorkspaceState.publisherConfig.autonomousPostEnabled &&
      !geminiKeyPool.isPaused()
    ) {
      void runAutonomousAgiCycleOnServer({
        executeLive: true,
        reason: 'scheduler_tick',
      }).catch(() => null);
    }
  }, 30_000);

  setInterval(() => {
    void disconnectIdleMtprotoClient().catch(() => {});
  }, 60_000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
    void syncSharedStateFromRemote().catch(() => {});
  });
}
