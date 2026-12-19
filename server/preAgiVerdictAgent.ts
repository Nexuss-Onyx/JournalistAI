import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { DraftPost, NewsPost } from '../src/types.js';
import { normalizeDraftDedupBody } from '../src/utils/workspaceSync.js';
import {
  isFreshForTodayPublishing,
  MAX_CANDIDATE_POOL_SIZE,
  type AgiCandidateItem,
} from './agiAdminAgent.js';
import type { PolisherMode } from './consistencyAgent.js';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import { buildPreAgiVerdictSystemInstruction } from './prompts.js';
import { runStructuredStage } from './providerRouter.js';
import {
  buildOriginalPostPointer,
  findFastDeterministicDuplicate,
  getCurrentWeekMemories,
  hasRichMemoryMetadata,
  normalizeChannelKey,
  normalizeMemorySourceKind,
  normalizeSourceList,
  normalizeStoryKey,
  normalizeStringList,
  recordStoryMemory,
  searchStoryMemories,
  type MemorySourceKind,
  type OriginalPostPointer,
  type StoryMemoryRecord,
} from './storyMemory.js';

export type PreAgiVerdictType =
  | 'approve_new'
  | 'confirm_short'
  | 'confirm_with_new_detail'
  | 'link_continuation'
  | 'reject_duplicate'
  | 'reject_redundant_source'
  | 'reject_factual_error';

export interface PreAgiCandidateVerification {
  ok: boolean;
  accepted: boolean;
  verdict: PreAgiVerdictType;
  polisherMode: PolisherMode;
  polisherDirective: string;
  correctnessPassed: boolean;
  correctnessIssue: string;
  reason: string;
  storyThreadId: string;
  storyKey: string;
  confirmationStage: number;
  matchedMemoryIds: string[];
  matchedOriginalRefs: OriginalPostPointer[];
  enrichedMemory: StoryMemoryRecord;
  usedFallback: boolean;
  aiWarning?: GeminiPoolStatus;
}

export interface PreAgiRejectedItem {
  candidate: AgiCandidateItem;
  verdict: PreAgiVerdictType;
  reason: string;
  correctnessIssue?: string;
  matchedMemoryIds: string[];
  matchedOriginalRefs: OriginalPostPointer[];
}

export interface PreAgiLoopResult {
  approvedCandidates: AgiCandidateItem[];
  rejectedItems: PreAgiRejectedItem[];
  verificationsByItemId: Map<string, PreAgiCandidateVerification>;
  updatedMemories: StoryMemoryRecord[];
  stats: {
    totalChecked: number;
    approvedCount: number;
    rejectedDuplicateCount: number;
    rejectedCorrectnessCount: number;
    enrichedMemoryCount: number;
  };
  aiWarning?: GeminiPoolStatus;
}

const VALID_PRE_AGI_VERDICTS = new Set<PreAgiVerdictType>([
  'approve_new',
  'confirm_short',
  'confirm_with_new_detail',
  'link_continuation',
  'reject_duplicate',
  'reject_redundant_source',
  'reject_factual_error',
]);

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

function normalizePreAgiVerdict(raw: unknown): PreAgiVerdictType {
  if (typeof raw === 'string' && VALID_PRE_AGI_VERDICTS.has(raw as PreAgiVerdictType)) {
    return raw as PreAgiVerdictType;
  }
  return 'approve_new';
}

export function isAcceptedPreAgiVerdict(verdict: PreAgiVerdictType): boolean {
  return (
    verdict === 'approve_new' ||
    verdict === 'confirm_short' ||
    verdict === 'confirm_with_new_detail' ||
    verdict === 'link_continuation'
  );
}

export function preAgiVerdictToPolisherMode(verdict: PreAgiVerdictType): PolisherMode {
  switch (verdict) {
    case 'confirm_short':
      return 'confirm_short';
    case 'confirm_with_new_detail':
      return 'confirm_with_new_detail';
    case 'link_continuation':
      return 'linked_followup';
    case 'reject_duplicate':
    case 'reject_redundant_source':
    case 'reject_factual_error':
      return 'none';
    case 'approve_new':
    default:
      return 'standard';
  }
}

export function formatOriginalPointerLabel(ref?: OriginalPostPointer | null): string {
  if (!ref) return 'unknown original post';
  const timePart = ref.postedAtIso ? ` at ${ref.postedAtIso}` : '';
  const urlPart = ref.telegramUrl ? ` (${ref.telegramUrl})` : '';
  return `${ref.channelHandle} [${ref.postId}${timePart}${urlPart}]`;
}

export function findExistingMemoryForCandidate(
  candidate: AgiCandidateItem,
  memories: StoryMemoryRecord[],
  postsById?: Map<string, NewsPost>
): StoryMemoryRecord | undefined {
  const sourcePost = candidate.sourcePostId ? postsById?.get(candidate.sourcePostId) : undefined;
  const candidatePostIds = new Set(
    [
      candidate.sourcePostId,
      candidate.rawId,
      sourcePost?.id,
      sourcePost?.memoryId,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );

  return memories.find(
    (m) =>
      candidatePostIds.has(m.id) ||
      (m.postId && candidatePostIds.has(m.postId)) ||
      (m.originalPostRef?.postId && candidatePostIds.has(m.originalPostRef.postId))
  );
}

export function buildCandidateMemoryRecord(params: {
  candidate: AgiCandidateItem;
  existingMemory?: StoryMemoryRecord;
  sourcePost?: NewsPost;
  sourceDraft?: DraftPost;
  nowMs: number;
  extracted?: {
    summary?: string;
    entities?: string[];
    claims?: string[];
    uniqueMarkers?: string[];
    reportedBy?: string[];
    sourceKind?: MemorySourceKind;
    storyKey?: string;
    englishText?: string;
    correctnessVerified?: boolean;
    correctnessNotes?: string;
  };
}): StoryMemoryRecord {
  const { candidate, existingMemory, sourcePost, sourceDraft, nowMs, extracted } = params;
  const canonicalPostId = candidate.sourcePostId || candidate.rawId;
  const messageId =
    sourcePost?.telegramMessageId ?? existingMemory?.messageId ?? existingMemory?.originalPostRef?.messageId ?? null;
  const postedAtMs =
    existingMemory?.postedAtMs ??
    sourcePost?.postedAtMs ??
    candidate.postedAtMs ??
    nowMs;
  const channelHandle = normalizeChannelKey(
    existingMemory?.channelHandle && existingMemory.channelHandle !== '@unknown'
      ? existingMemory.channelHandle
      : sourcePost?.sourceHandle || sourceDraft?.sourceHandle || candidate.sourceHandle
  );
  const channelName =
    existingMemory?.channelName ||
    sourcePost?.sourceName ||
    sourceDraft?.sourceName ||
    candidate.sourceName;

  const originalText =
    existingMemory?.originalText ||
    candidate.sourceText ||
    sourcePost?.originalText ||
    sourceDraft?.sourceText ||
    candidate.amharicText;
  const englishText =
    extracted?.englishText ||
    existingMemory?.englishText ||
    sourcePost?.englishText ||
    sourceDraft?.englishText;
  const amharicText =
    candidate.amharicText ||
    existingMemory?.amharicText ||
    sourcePost?.amharicText ||
    sourceDraft?.amharicText ||
    '';

  const summary =
    (extracted?.summary && extracted.summary.trim()) ||
    existingMemory?.summary ||
    (englishText && englishText.trim().slice(0, 320)) ||
    originalText.slice(0, 320);

  const storyKey = normalizeStoryKey(
    extracted?.storyKey || existingMemory?.storyKey,
    summary || originalText
  );
  const storyThreadId =
    candidate.storyThreadId ||
    existingMemory?.storyThreadId ||
    `thread-${storyKey}`;

  const reportedBy = normalizeSourceList([
    ...(existingMemory?.reportedBy ?? []),
    ...(extracted?.reportedBy ?? []),
  ]);
  const confirmedSources = normalizeSourceList([
    ...(existingMemory?.confirmedSources ?? []),
    ...reportedBy,
  ]);
  const entities = normalizeStringList([
    ...(existingMemory?.entities ?? []),
    ...(extracted?.entities ?? []),
  ], 20);
  const claims = normalizeStringList([
    ...(existingMemory?.claims ?? []),
    ...(extracted?.claims ?? []),
  ], 12);
  const uniqueMarkers = normalizeStringList([
    ...(existingMemory?.uniqueMarkers ?? []),
    ...(extracted?.uniqueMarkers ?? []),
  ], 12);

  const originalPostRef = buildOriginalPostPointer({
    postId: canonicalPostId,
    channelHandle,
    channelName,
    messageId,
    postedAtMs,
    processedAtMs: existingMemory?.createdAt ?? nowMs,
    publishedAtMs:
      existingMemory?.originalPostRef?.publishedAtMs ??
      sourcePost?.publishedToChannelAt ??
      sourceDraft?.publishedAt ??
      null,
    publishedTelegramMessageId:
      existingMemory?.originalPostRef?.publishedTelegramMessageId ??
      sourcePost?.publishedTelegramMessageId ??
      sourceDraft?.telegramMessageId ??
      null,
  });

  return {
    id: existingMemory?.id || `mem-${canonicalPostId}`,
    postId: canonicalPostId,
    storyKey,
    storyThreadId,
    createdAt: existingMemory?.createdAt ?? postedAtMs,
    postedAtMs,
    postedAtIso: new Date(postedAtMs).toISOString(),
    channelHandle,
    channelName,
    ...(messageId !== null ? { messageId } : {}),
    summary,
    entities,
    claims,
    ...(uniqueMarkers.length > 0 ? { uniqueMarkers } : {}),
    reportedBy,
    sourceKind:
      extracted?.sourceKind && extracted.sourceKind !== 'other'
        ? extracted.sourceKind
        : existingMemory?.sourceKind ?? 'other',
    confirmationCount: existingMemory?.confirmationCount ?? Math.max(1, confirmedSources.length),
    confirmedSources,
    originalText,
    ...(englishText ? { englishText } : {}),
    amharicText,
    originalPostRef,
    correctnessVerified:
      extracted?.correctnessVerified ?? existingMemory?.correctnessVerified,
    correctnessNotes:
      extracted?.correctnessNotes ?? existingMemory?.correctnessNotes,
    publishedToChannel: Boolean(
      existingMemory?.publishedToChannel ||
        sourcePost?.publishedToChannelAt ||
        sourceDraft?.status === 'published'
    ),
  };
}

export async function enrichCandidateHiddenMemory(params: {
  pool: GeminiKeyPool;
  candidate: AgiCandidateItem;
  existingMemory?: StoryMemoryRecord;
  sourcePost?: NewsPost;
  sourceDraft?: DraftPost;
  nowMs?: number;
}): Promise<{
  memory: StoryMemoryRecord;
  enrichedByAi: boolean;
  correctnessPassed: boolean;
  correctnessIssue: string;
  aiWarning?: GeminiPoolStatus;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const baseMemory = buildCandidateMemoryRecord({
    candidate: params.candidate,
    existingMemory: params.existingMemory,
    sourcePost: params.sourcePost,
    sourceDraft: params.sourceDraft,
    nowMs,
  });

  if (hasRichMemoryMetadata(baseMemory) && baseMemory.correctnessVerified !== undefined) {
    return {
      memory: baseMemory,
      enrichedByAi: false,
      correctnessPassed: baseMemory.correctnessVerified !== false,
      correctnessIssue: baseMemory.correctnessVerified === false ? (baseMemory.correctnessNotes || '') : '',
    };
  }

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      memory: baseMemory,
      enrichedByAi: false,
      correctnessPassed: true,
      correctnessIssue: '',
      aiWarning: params.pool.getStatus(),
    };
  }

  const prompt = [
    'BUILD UNIQUELY EXPRESSIBLE HIDDEN MEMORY & AUDIT FACTUAL CORRECTNESS:',
    `Original Post Pointer: ${formatOriginalPointerLabel(baseMemory.originalPostRef)}`,
    `Original Source Post (${baseMemory.channelHandle}, posted ${baseMemory.postedAtIso}):\n${baseMemory.originalText}`,
    baseMemory.englishText && baseMemory.englishText !== baseMemory.originalText
      ? `Clean English Translation:\n${baseMemory.englishText}`
      : null,
    baseMemory.amharicText
      ? `Processed Amharic Post:\n${baseMemory.amharicText}`
      : null,
    'Tasks:',
    '1) Write a crisp, non-vague, uniquely expressible 2-3 sentence `summary` in English capturing exact WHO, WHAT happened/was said, exact figures/fees/scores/contract years/dates, and which primary journalist/outlet reported it.',
    '2) Extract `entities`, `claims`, `uniqueMarkers` (exact numbers, dates, clauses, stat milestones, or signature quotes that distinguish this post), `reportedBy`, `sourceKind`, and `storyKey`.',
    '3) Audit `amharicText` against `originalText`: set `correctnessPassed` to false ONLY if there is a concrete factual distortion, swapped name/club, inverted negation, wrong score/fee, or garbled text.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const schema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      entities: { type: Type.ARRAY, items: { type: Type.STRING } },
      claims: { type: Type.ARRAY, items: { type: Type.STRING } },
      uniqueMarkers: { type: Type.ARRAY, items: { type: Type.STRING } },
      reportedBy: { type: Type.ARRAY, items: { type: Type.STRING } },
      sourceKind: { type: Type.STRING },
      storyKey: { type: Type.STRING },
      correctnessPassed: { type: Type.BOOLEAN },
      correctnessIssue: { type: Type.STRING },
    },
    required: [
      'summary',
      'entities',
      'claims',
      'uniqueMarkers',
      'reportedBy',
      'sourceKind',
      'storyKey',
      'correctnessPassed',
      'correctnessIssue',
    ],
  };

  const result = await runStructuredStage<{
    summary?: string;
    entities?: string[];
    claims?: string[];
    uniqueMarkers?: string[];
    reportedBy?: string[];
    sourceKind?: string;
    storyKey?: string;
    correctnessPassed?: boolean;
    correctnessIssue?: string;
  }>({
    stage: 'pre_agi_enrich',
    pool: params.pool,
    systemInstruction:
      'You are a precision football memory indexer and factual correctness auditor. Produce uniquely expressible English summaries with concrete markers and verify Amharic fidelity against the original post.',
    contents: prompt,
    thinkingLevel: 'LOW',
    geminiOperation: async (apiKey, _idx, reportUsage) => {
      const ai = createAiClient(apiKey);
      let response;
      try {
        response = await ai.models.generateContent({
          model: params.pool.getModel(),
          contents: prompt,
          config: {
            systemInstruction:
              'You are a precision football memory indexer and factual correctness auditor. Produce uniquely expressible English summaries with concrete markers and verify Amharic fidelity against the original post.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
        });
      } catch (err) {
        if (!isThinkingUnsupportedError(err)) throw err;
        response = await ai.models.generateContent({
          model: params.pool.getModel(),
          contents: prompt,
          config: {
            systemInstruction:
              'You are a precision football memory indexer and factual correctness auditor. Produce uniquely expressible English summaries with concrete markers and verify Amharic fidelity against the original post.',
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
        });
      }
      reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });
      return JSON.parse((response.text ?? '{}').trim()) as {
        summary?: string;
        entities?: string[];
        claims?: string[];
        uniqueMarkers?: string[];
        reportedBy?: string[];
        sourceKind?: string;
        storyKey?: string;
        correctnessPassed?: boolean;
        correctnessIssue?: string;
      };
    },
  });

  if (!result.ok || !result.value) {
    return {
      memory: baseMemory,
      enrichedByAi: false,
      correctnessPassed: true,
      correctnessIssue: '',
      aiWarning: result.status,
    };
  }

  const parsed = result.value;
  const correctnessPassed = parsed.correctnessPassed !== false;
  const correctnessIssue = correctnessPassed
    ? ''
    : (parsed.correctnessIssue || 'Factual mismatch detected against original post.').trim();

  const enriched = buildCandidateMemoryRecord({
    candidate: params.candidate,
    existingMemory: baseMemory,
    sourcePost: params.sourcePost,
    sourceDraft: params.sourceDraft,
    nowMs,
    extracted: {
      summary: parsed.summary,
      entities: parsed.entities,
      claims: parsed.claims,
      uniqueMarkers: parsed.uniqueMarkers,
      reportedBy: parsed.reportedBy,
      sourceKind: normalizeMemorySourceKind(parsed.sourceKind),
      storyKey: parsed.storyKey,
      correctnessVerified: correctnessPassed,
      correctnessNotes: correctnessPassed
        ? 'Verified faithful to original post.'
        : correctnessIssue,
    },
  });

  return {
    memory: enriched,
    enrichedByAi: true,
    correctnessPassed,
    correctnessIssue,
    aiWarning: result.status,
  };
}

export function enforcePreAgiVerdictPolicy(params: {
  rawVerdict: PreAgiVerdictType;
  correctnessPassed: boolean;
  correctnessIssue?: string;
  rawDirective?: string;
  rawReason?: string;
  targetStoryThreadId?: string;
  isOfficialMilestone?: boolean;
  matchedMemories: StoryMemoryRecord[];
  candidateMemory: StoryMemoryRecord;
}): {
  verdict: PreAgiVerdictType;
  accepted: boolean;
  polisherMode: PolisherMode;
  polisherDirective: string;
  correctnessPassed: boolean;
  correctnessIssue: string;
  reason: string;
  storyThreadId: string;
  confirmationStage: number;
} {
  let verdict = params.rawVerdict;
  let reason = (params.rawReason || '').trim();
  const correctnessIssue = (params.correctnessIssue || '').trim();

  if (!params.correctnessPassed || verdict === 'reject_factual_error') {
    return {
      verdict: 'reject_factual_error',
      accepted: false,
      polisherMode: 'none',
      polisherDirective: '',
      correctnessPassed: false,
      correctnessIssue:
        correctnessIssue || 'Processed post failed factual correctness audit against original post.',
      reason:
        reason ||
        `Blocked before AGI verdict due to factual correctness issue: ${correctnessIssue || 'mismatch with original post'}.`,
      storyThreadId: params.candidateMemory.storyThreadId,
      confirmationStage: 0,
    };
  }

  const candidateSources = normalizeSourceList(params.candidateMemory.reportedBy);
  const primaryMatched = params.matchedMemories[0];
  const threadId =
    (params.targetStoryThreadId && params.targetStoryThreadId.trim()) ||
    primaryMatched?.storyThreadId ||
    params.candidateMemory.storyThreadId;

  const threadPeers = params.matchedMemories.filter((m) => m.storyThreadId === threadId);
  const effectivePeers = threadPeers.length > 0 ? threadPeers : params.matchedMemories;
  const priorSources = normalizeSourceList(
    effectivePeers.flatMap((m) => [...m.confirmedSources, ...m.reportedBy])
  );
  const priorConfirmations = Math.max(
    priorSources.length,
    ...effectivePeers.map((m) => m.confirmationCount || 1),
    0
  );
  const origRefLabel = formatOriginalPointerLabel(primaryMatched?.originalPostRef);

  if (
    (verdict === 'confirm_short' || verdict === 'confirm_with_new_detail') &&
    priorConfirmations >= 2 &&
    !params.isOfficialMilestone
  ) {
    verdict = 'reject_redundant_source';
    reason =
      reason ||
      `Already confirmed by ${priorConfirmations} sources (${priorSources.join(', ')}) referencing ${origRefLabel}; blocked 3rd+ echo before AGI.`;
  }

  if (verdict === 'confirm_short' && candidateSources.length === 0 && effectivePeers.length > 0) {
    verdict = 'reject_duplicate';
    reason =
      reason ||
      `Unattributed cross-channel repost of original post ${origRefLabel}.`;
  }

  if (
    (verdict === 'confirm_short' || verdict === 'confirm_with_new_detail') &&
    candidateSources.length > 0 &&
    candidateSources.every((src) =>
      priorSources.some((prev) => prev.toLowerCase() === src.toLowerCase())
    )
  ) {
    verdict = 'reject_duplicate';
    reason =
      reason ||
      `Story from ${candidateSources.join(', ')} already recorded at ${origRefLabel}.`;
  }

  const accepted = isAcceptedPreAgiVerdict(verdict);
  const polisherMode = preAgiVerdictToPolisherMode(verdict);
  const directive = accepted ? (params.rawDirective || '').trim() : '';
  const confirmationStage = !accepted
    ? 0
    : verdict === 'confirm_short' || verdict === 'confirm_with_new_detail'
      ? Math.max(2, priorConfirmations + 1)
      : verdict === 'link_continuation'
        ? Math.max(1, priorConfirmations)
        : 1;

  return {
    verdict,
    accepted,
    polisherMode,
    polisherDirective: directive,
    correctnessPassed: true,
    correctnessIssue: '',
    reason:
      reason ||
      (accepted
        ? 'Verified unique & factually accurate by Pre-AGI Loop Agent.'
        : `Duplicate of original post ${origRefLabel}; blocked before AGI verdict.`),
    storyThreadId: threadId,
    confirmationStage,
  };
}

export async function runPreAgiCandidateVerification(params: {
  pool: GeminiKeyPool;
  candidate: AgiCandidateItem;
  memories: StoryMemoryRecord[];
  publishedDrafts?: DraftPost[];
  sourcePost?: NewsPost;
  sourceDraft?: DraftPost;
  nowMs?: number;
}): Promise<PreAgiCandidateVerification> {
  const nowMs = params.nowMs ?? Date.now();
  const existingSelf = findExistingMemoryForCandidate(
    params.candidate,
    params.memories,
    params.sourcePost ? new Map([[params.sourcePost.id, params.sourcePost]]) : undefined
  );

  // 1. Ensure rich non-vague memory + metadata + postedAtMs + originalPostRef pointer + initial correctness check
  const enrichedOutcome = await enrichCandidateHiddenMemory({
    pool: params.pool,
    candidate: params.candidate,
    existingMemory: existingSelf,
    sourcePost: params.sourcePost,
    sourceDraft: params.sourceDraft,
    nowMs,
  });
  const candidateMemory = enrichedOutcome.memory;

  if (!enrichedOutcome.correctnessPassed) {
    const enforcedErr = enforcePreAgiVerdictPolicy({
      rawVerdict: 'reject_factual_error',
      correctnessPassed: false,
      correctnessIssue: enrichedOutcome.correctnessIssue,
      matchedMemories: [],
      candidateMemory,
    });
    return {
      ok: true,
      ...enforcedErr,
      storyKey: candidateMemory.storyKey,
      matchedMemoryIds: [],
      matchedOriginalRefs: [],
      enrichedMemory: candidateMemory,
      usedFallback: false,
      aiWarning: enrichedOutcome.aiWarning,
    };
  }

  const excludeIds = [
    candidateMemory.id,
    candidateMemory.postId,
    candidateMemory.originalPostRef?.postId,
    params.candidate.rawId,
    params.candidate.sourcePostId,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const excludeSet = new Set(excludeIds);

  const weekMemories = getCurrentWeekMemories(params.memories, nowMs).filter(
    (m) =>
      !excludeSet.has(m.id) &&
      (!m.postId || !excludeSet.has(m.postId)) &&
      (!m.originalPostRef?.postId || !excludeSet.has(m.originalPostRef.postId))
  );

  // 2. Deterministic check against publishedDrafts (by sourcePostId or normalized Amharic body)
  const candidateBodyKey = normalizeDraftDedupBody(
    params.candidate.amharicText || params.candidate.sourceText
  );
  for (const pub of params.publishedDrafts ?? []) {
    if (
      params.candidate.sourcePostId &&
      pub.sourcePostId &&
      pub.sourcePostId === params.candidate.sourcePostId
    ) {
      const ref = buildOriginalPostPointer({
        postId: pub.sourcePostId,
        channelHandle: pub.sourceHandle,
        channelName: pub.sourceName,
        postedAtMs: pub.publishedAt ?? pub.updatedAt,
        publishedAtMs: pub.publishedAt ?? null,
        publishedTelegramMessageId: pub.telegramMessageId ?? null,
      });
      return {
        ok: true,
        accepted: false,
        verdict: 'reject_duplicate',
        polisherMode: 'none',
        polisherDirective: '',
        correctnessPassed: true,
        correctnessIssue: '',
        reason: `Already published to Telegram from Drafts (${formatOriginalPointerLabel(ref)}).`,
        storyThreadId: candidateMemory.storyThreadId,
        storyKey: candidateMemory.storyKey,
        confirmationStage: 0,
        matchedMemoryIds: [],
        matchedOriginalRefs: [ref],
        enrichedMemory: candidateMemory,
        usedFallback: true,
        aiWarning: enrichedOutcome.aiWarning,
      };
    }
    const pubKey = normalizeDraftDedupBody(pub.amharicText || pub.sourceText);
    if (candidateBodyKey.length >= 24 && pubKey === candidateBodyKey) {
      const ref = buildOriginalPostPointer({
        postId: pub.sourcePostId || pub.id,
        channelHandle: pub.sourceHandle,
        channelName: pub.sourceName,
        postedAtMs: pub.publishedAt ?? pub.updatedAt,
        publishedAtMs: pub.publishedAt ?? null,
        publishedTelegramMessageId: pub.telegramMessageId ?? null,
      });
      return {
        ok: true,
        accepted: false,
        verdict: 'reject_duplicate',
        polisherMode: 'none',
        polisherDirective: '',
        correctnessPassed: true,
        correctnessIssue: '',
        reason: `Exact Amharic dispatch already published (${formatOriginalPointerLabel(ref)}).`,
        storyThreadId: candidateMemory.storyThreadId,
        storyKey: candidateMemory.storyKey,
        confirmationStage: 0,
        matchedMemoryIds: [],
        matchedOriginalRefs: [ref],
        enrichedMemory: candidateMemory,
        usedFallback: true,
        aiWarning: enrichedOutcome.aiWarning,
      };
    }
  }

  // 3. Deterministic exact / near-duplicate check against ALL 7-day memories (published + feed + loop)
  const fastDup = findFastDeterministicDuplicate({
    originalText: candidateMemory.originalText,
    amharicText: candidateMemory.amharicText,
    channelHandle: candidateMemory.channelHandle,
    postId: candidateMemory.postId,
    excludeIds,
    weekMemories,
  });
  if (fastDup) {
    const matchedRef =
      fastDup.matchedMemory.originalPostRef ??
      buildOriginalPostPointer({
        postId: fastDup.matchedMemory.postId || fastDup.matchedMemory.id,
        channelHandle: fastDup.matchedMemory.channelHandle,
        channelName: fastDup.matchedMemory.channelName,
        messageId: fastDup.matchedMemory.messageId,
        postedAtMs: fastDup.matchedMemory.postedAtMs ?? fastDup.matchedMemory.createdAt,
      });
    return {
      ok: true,
      accepted: false,
      verdict: 'reject_duplicate',
      polisherMode: 'none',
      polisherDirective: '',
      correctnessPassed: true,
      correctnessIssue: '',
      reason: `${fastDup.reason} Original post: ${formatOriginalPointerLabel(matchedRef)}`,
      storyThreadId: fastDup.matchedMemory.storyThreadId,
      storyKey: fastDup.matchedMemory.storyKey,
      confirmationStage: 0,
      matchedMemoryIds: [fastDup.matchedMemory.id],
      matchedOriginalRefs: [matchedRef],
      enrichedMemory: candidateMemory,
      usedFallback: true,
      aiWarning: enrichedOutcome.aiWarning,
    };
  }

  if (weekMemories.length === 0) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      correctnessPassed: true,
      correctnessIssue: '',
      reason: 'Approved: first entry recorded in weekly hidden memory with original post pointer.',
      storyThreadId: candidateMemory.storyThreadId,
      storyKey: candidateMemory.storyKey,
      confirmationStage: 1,
      matchedMemoryIds: [],
      matchedOriginalRefs: [],
      enrichedMemory: { ...candidateMemory, correctnessVerified: true },
      usedFallback: true,
      aiWarning: enrichedOutcome.aiWarning,
    };
  }

  // 4. Sophisticated semantic + metadata search across all 18 channels' weekly memories
  const rankedMatches = searchStoryMemories(weekMemories, {
    text: [
      candidateMemory.summary,
      candidateMemory.englishText,
      candidateMemory.originalText,
      candidateMemory.amharicText,
    ]
      .filter(Boolean)
      .join(' '),
    storyKey: candidateMemory.storyKey,
    entities: candidateMemory.entities,
    claims: candidateMemory.claims,
    reportedBy: candidateMemory.reportedBy,
    channelHandle: candidateMemory.channelHandle,
    sourceKind: candidateMemory.sourceKind,
    excludeIds,
    limit: 8,
    now: nowMs,
  });

  const topMatchedIds = new Set(rankedMatches.map((r) => r.memory.id));
  const recentFill =
    rankedMatches.length < 8
      ? [...weekMemories]
          .filter((m) => !topMatchedIds.has(m.id))
          .sort((a, b) => (b.postedAtMs ?? b.createdAt) - (a.postedAtMs ?? a.createdAt))
          .slice(0, 8 - rankedMatches.length)
          .map((memory) => ({ memory, score: 0 }))
      : [];

  const topCandidateMemories = [...rankedMatches, ...recentFill].map(({ memory, score }) => ({
    id: memory.id,
    score,
    postedAtIso: memory.postedAtIso || new Date(memory.postedAtMs ?? memory.createdAt).toISOString(),
    ageHours: Math.max(0, Math.round((nowMs - (memory.postedAtMs ?? memory.createdAt)) / 3_600_000)),
    publishedToChannel: Boolean(memory.publishedToChannel),
    originalPostRef: memory.originalPostRef,
    sourceKind: memory.sourceKind,
    storyThreadId: memory.storyThreadId,
    storyKey: memory.storyKey,
    confirmationCount: memory.confirmationCount,
    confirmedSources: memory.confirmedSources,
    reportedBy: memory.reportedBy,
    summary: memory.summary,
    entities: memory.entities,
    claims: memory.claims,
    uniqueMarkers: memory.uniqueMarkers ?? [],
    originalText: memory.originalText,
  }));

  const topIds = new Set(topCandidateMemories.map((m) => m.id));
  const remainingDigest = weekMemories
    .filter((m) => !topIds.has(m.id))
    .slice(0, 100)
    .map((m) => {
      const refLabel = formatOriginalPointerLabel(m.originalPostRef);
      return `[${m.id}] (${refLabel} | ${m.publishedToChannel ? 'PUBLISHED' : 'PROCESSED'} | ${m.sourceKind} | thread:${m.storyThreadId} | sources:${m.confirmedSources.join(',') || 'none'} | count:${m.confirmationCount}) ${m.summary}`;
    });

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      correctnessPassed: true,
      correctnessIssue: '',
      reason: 'Approved via deterministic pre-AGI fallback (AI unavailable or paused).',
      storyThreadId: candidateMemory.storyThreadId,
      storyKey: candidateMemory.storyKey,
      confirmationStage: 1,
      matchedMemoryIds: [],
      matchedOriginalRefs: [],
      enrichedMemory: candidateMemory,
      usedFallback: true,
      aiWarning: params.pool.getStatus(),
    };
  }

  const systemInstruction = buildPreAgiVerdictSystemInstruction();
  const userPrompt = [
    'PRE-AGI LOOP CANDIDATE FOR REAL-DUPLICATION & CORRECTNESS VERDICT:',
    `Candidate Pointer: ${formatOriginalPointerLabel(candidateMemory.originalPostRef)}`,
    `Candidate Source Kind: ${candidateMemory.sourceKind} | Story Key: ${candidateMemory.storyKey}`,
    `Candidate ReportedBy: ${candidateMemory.reportedBy.join(', ') || '(none explicitly extracted)'}`,
    `Candidate Uniquely Expressible Summary:\n${candidateMemory.summary}`,
    `Candidate Entities: ${candidateMemory.entities.join(', ') || '(none)'}`,
    `Candidate Claims:\n${candidateMemory.claims.map((c) => `- ${c}`).join('\n') || '- (none)'}`,
    `Candidate Unique Markers: ${(candidateMemory.uniqueMarkers ?? []).join(', ') || '(none)'}`,
    `Candidate Original Source Text:\n${candidateMemory.originalText}`,
    candidateMemory.englishText && candidateMemory.englishText !== candidateMemory.originalText
      ? `Candidate English Text:\n${candidateMemory.englishText}`
      : null,
    `Candidate Processed Amharic Post:\n${candidateMemory.amharicText}`,
    `TOP SEARCH-MATCHED WEEKLY MEMORIES (WITH POINTERS TO ORIGINAL POSTS & FULL ORIGINAL TEXT):\n${JSON.stringify(topCandidateMemories, null, 2)}`,
    remainingDigest.length > 0
      ? `REMAINING CURRENT-WEEK MEMORY DIGEST (ACROSS ALL 18 CHANNELS):\n${remainingDigest.join('\n')}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      verdict: {
        type: Type.STRING,
        description:
          'One of: approve_new, confirm_short, confirm_with_new_detail, link_continuation, reject_duplicate, reject_redundant_source, reject_factual_error',
      },
      correctnessPassed: {
        type: Type.BOOLEAN,
        description: 'True if the Amharic post and summary accurately match the original post without critical factual errors.',
      },
      correctnessIssue: {
        type: Type.STRING,
        description: 'Specific factual error if correctnessPassed is false, otherwise empty string.',
      },
      matchedMemoryIds: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      targetStoryThreadId: { type: Type.STRING },
      isOfficialMilestone: { type: Type.BOOLEAN },
      detectedReportedBy: { type: Type.ARRAY, items: { type: Type.STRING } },
      polisherDirective: { type: Type.STRING },
      reason: {
        type: Type.STRING,
        description: 'Clear justification citing originalPostRef channelHandle, postId, and timestamp if matched.',
      },
    },
    required: [
      'verdict',
      'correctnessPassed',
      'correctnessIssue',
      'matchedMemoryIds',
      'targetStoryThreadId',
      'isOfficialMilestone',
      'detectedReportedBy',
      'polisherDirective',
      'reason',
    ],
  };

  const aiResult = await runStructuredStage<{
    verdict?: string;
    correctnessPassed?: boolean;
    correctnessIssue?: string;
    matchedMemoryIds?: unknown;
    targetStoryThreadId?: string;
    isOfficialMilestone?: boolean;
    detectedReportedBy?: unknown;
    polisherDirective?: string;
    reason?: string;
  }>({
    stage: 'pre_agi_verdict',
    pool: params.pool,
    systemInstruction,
    contents: userPrompt,
    thinkingLevel: 'HIGH',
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
      return JSON.parse((response.text ?? '{}').trim()) as {
        verdict?: string;
        correctnessPassed?: boolean;
        correctnessIssue?: string;
        matchedMemoryIds?: unknown;
        targetStoryThreadId?: string;
        isOfficialMilestone?: boolean;
        detectedReportedBy?: unknown;
        polisherDirective?: string;
        reason?: string;
      };
    },
  });

  if (!aiResult.ok || !aiResult.value) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      correctnessPassed: true,
      correctnessIssue: '',
      reason: 'Approved cleanly while Pre-AGI Verdict AI was temporarily unavailable.',
      storyThreadId: candidateMemory.storyThreadId,
      storyKey: candidateMemory.storyKey,
      confirmationStage: 1,
      matchedMemoryIds: [],
      matchedOriginalRefs: [],
      enrichedMemory: candidateMemory,
      usedFallback: true,
      aiWarning: aiResult.status,
    };
  }

  const parsed = aiResult.value;
  const detectedSources = normalizeSourceList(parsed.detectedReportedBy);
  const updatedCandidateMemory: StoryMemoryRecord = {
    ...candidateMemory,
    reportedBy: normalizeSourceList([...candidateMemory.reportedBy, ...detectedSources]),
    confirmedSources: normalizeSourceList([
      ...candidateMemory.confirmedSources,
      ...candidateMemory.reportedBy,
      ...detectedSources,
    ]),
  };

  const matchedIds = Array.isArray(parsed.matchedMemoryIds)
    ? parsed.matchedMemoryIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const matchedMemories = weekMemories.filter((m) => matchedIds.includes(m.id));
  const effectiveMatches =
    matchedMemories.length > 0
      ? matchedMemories
      : rankedMatches
          .filter((r) => r.score >= 14)
          .slice(0, 2)
          .map((r) => r.memory);

  const enforced = enforcePreAgiVerdictPolicy({
    rawVerdict: normalizePreAgiVerdict(parsed.verdict),
    correctnessPassed: parsed.correctnessPassed !== false,
    correctnessIssue: parsed.correctnessIssue,
    rawDirective: parsed.polisherDirective,
    rawReason: parsed.reason,
    targetStoryThreadId: parsed.targetStoryThreadId,
    isOfficialMilestone: Boolean(parsed.isOfficialMilestone),
    matchedMemories: effectiveMatches,
    candidateMemory: updatedCandidateMemory,
  });

  const matchedOriginalRefs = effectiveMatches.map(
    (m) =>
      m.originalPostRef ??
      buildOriginalPostPointer({
        postId: m.postId || m.id,
        channelHandle: m.channelHandle,
        channelName: m.channelName,
        messageId: m.messageId,
        postedAtMs: m.postedAtMs ?? m.createdAt,
      })
  );

  const finalMemory: StoryMemoryRecord = {
    ...updatedCandidateMemory,
    storyThreadId: enforced.storyThreadId,
    confirmationCount: enforced.confirmationStage || updatedCandidateMemory.confirmationCount,
    correctnessVerified: enforced.correctnessPassed,
    ...(enforced.correctnessIssue ? { correctnessNotes: enforced.correctnessIssue } : {}),
  };

  return {
    ok: true,
    accepted: enforced.accepted,
    verdict: enforced.verdict,
    polisherMode: enforced.polisherMode,
    polisherDirective: enforced.polisherDirective,
    correctnessPassed: enforced.correctnessPassed,
    correctnessIssue: enforced.correctnessIssue,
    reason: enforced.reason,
    storyThreadId: enforced.storyThreadId,
    storyKey: finalMemory.storyKey,
    confirmationStage: enforced.confirmationStage,
    matchedMemoryIds: effectiveMatches.map((m) => m.id),
    matchedOriginalRefs,
    enrichedMemory: finalMemory,
    usedFallback: false,
    aiWarning: aiResult.status,
  };
}

/**
 * Dedicated Pre-AGI Loop running strictly BEFORE the AGI Director (`Ander Herrera 21`) verdict.
 * Evaluates candidates chronologically (oldest original post first) across all 18 channels so
 * cross-channel duplicates and factually incorrect posts are caught and suppressed before AGI
 * schedules or publishes them, while every approved post is indexed in hidden memory with a
 * uniquely expressible summary, structured metadata, timestamp, and pointer to the original post.
 */
const PRE_AGI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PRE_AGI_CACHE = 400;

interface CachedPreAgiVerification {
  hash: string;
  at: number;
  verification: PreAgiCandidateVerification;
}

/**
 * Verified results are reused while the candidate text, the current-week memory
 * set and the published-draft set are unchanged. This is what stops the 30s
 * autonomous tick from re-running enrich + verdict on the same stale queue item.
 */
const preAgiVerificationCache = new Map<string, CachedPreAgiVerification>();

function buildPreAgiCacheHash(
  candidate: AgiCandidateItem,
  memories: StoryMemoryRecord[],
  publishedDrafts: DraftPost[]
): string {
  const memorySignature = memories
    .map((m) => `${m.id}:${m.storyThreadId}:${m.confirmationCount ?? 0}`)
    .join('|');
  const draftSignature = publishedDrafts.map((d) => d.id).join('|');
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        candidate.itemId,
        candidate.amharicText,
        candidate.sourceText,
        candidate.postedAtMs,
        memorySignature,
        draftSignature,
      ])
    )
    .digest('hex');
}

export async function runPreAgiVerificationLoop(params: {
  pool: GeminiKeyPool;
  candidates: AgiCandidateItem[];
  storyMemories: StoryMemoryRecord[];
  posts: NewsPost[];
  drafts: DraftPost[];
  nowMs?: number;
  timezone?: string;
  /**
   * Maximum number of candidates verified in one pass. Each verification makes
   * several AI calls, so verifying an unbounded backlog in a single request can
   * never finish on a short-lived container. Unverified candidates stay in the
   * feed and are picked up by the next pass.
   */
  maxCandidates?: number;
  verifyCandidateFn?: typeof runPreAgiCandidateVerification;
}): Promise<PreAgiLoopResult> {
  const nowMs = params.nowMs ?? Date.now();
  const timezone = params.timezone || 'Africa/Addis_Ababa';
  const verifyFn = params.verifyCandidateFn ?? runPreAgiCandidateVerification;
  const postById = new Map(params.posts.map((p) => [p.id, p]));
  const draftById = new Map(params.drafts.map((d) => [d.id, d]));
  const publishedDrafts = params.drafts.filter((d) => d.status === 'published');

  // Hard freshness gate: keep ONLY today's posts within the last 24 hours (latest 200 newest-first).
  // Older posts stay inside rolling 7-day storyMemories for duplicate checks but are NEVER approved to post.
  const freshPool: AgiCandidateItem[] = [];
  const staleRejected: PreAgiRejectedItem[] = [];
  for (const cand of params.candidates) {
    const freshness = isFreshForTodayPublishing(cand.postedAtMs, nowMs, timezone);
    if (!freshness.fresh) {
      staleRejected.push({
        candidate: cand,
        verdict: 'reject_factual_error',
        reason: `Stale / previous-day post (${freshness.postDateKey}, ${freshness.ageHours}h old) — only today's news (${freshness.todayDateKey}) within the last 24 hours may be posted. Kept in 7-day memory only.`,
        correctnessIssue: 'Expired outside today/24h freshness window.',
        matchedMemoryIds: [],
        matchedOriginalRefs: [],
      });
      continue;
    }
    freshPool.push(cand);
  }

  // Take the latest 200 fresh candidates (newest-first), then sweep earliest-first internally so
  // the original channel wins `originalPostRef` attribution when multiple channels copy the same story.
  const capLimit = Math.max(1, Math.min(MAX_CANDIDATE_POOL_SIZE, params.maxCandidates ?? MAX_CANDIDATE_POOL_SIZE));
  const latestFresh = [...freshPool]
    .sort((a, b) => b.postedAtMs - a.postedAtMs || a.itemId.localeCompare(b.itemId))
    .slice(0, capLimit);

  const orderedCandidates = [...latestFresh].sort((a, b) => {
    if (a.postedAtMs !== b.postedAtMs) {
      return a.postedAtMs - b.postedAtMs;
    }
    if (a.itemKind !== b.itemKind) {
      return a.itemKind === 'draft' ? -1 : 1;
    }
    return a.itemId.localeCompare(b.itemId);
  });

  let workingMemories = getCurrentWeekMemories(params.storyMemories, nowMs);
  const approvedCandidates: AgiCandidateItem[] = [];
  const rejectedItems: PreAgiRejectedItem[] = [...staleRejected];
  const verificationsByItemId = new Map<string, PreAgiCandidateVerification>();
  let rejectedDuplicateCount = 0;
  let rejectedCorrectnessCount = staleRejected.length;
  let enrichedMemoryCount = 0;
  let lastWarning: GeminiPoolStatus | undefined;

  for (const candidate of orderedCandidates) {
    const sourcePost =
      candidate.itemKind === 'post'
        ? postById.get(candidate.rawId)
        : candidate.sourcePostId
          ? postById.get(candidate.sourcePostId)
          : undefined;
    const sourceDraft =
      candidate.itemKind === 'draft' ? draftById.get(candidate.rawId) : undefined;

    const existingBefore = findExistingMemoryForCandidate(candidate, workingMemories, postById);
    const cacheHash = buildPreAgiCacheHash(candidate, workingMemories, publishedDrafts);
    const cached = preAgiVerificationCache.get(candidate.itemId);
    const canReuse =
      !params.verifyCandidateFn &&
      Boolean(cached) &&
      cached!.hash === cacheHash &&
      nowMs - cached!.at <= PRE_AGI_CACHE_TTL_MS;

    let verification: PreAgiCandidateVerification;
    if (canReuse) {
      verification = cached!.verification;
    } else {
      verification = await verifyFn({
        pool: params.pool,
        candidate,
        memories: workingMemories,
        publishedDrafts,
        sourcePost,
        sourceDraft,
        nowMs,
      });
      if (!params.verifyCandidateFn) {
        preAgiVerificationCache.set(candidate.itemId, {
          hash: cacheHash,
          at: nowMs,
          verification,
        });
        while (preAgiVerificationCache.size > MAX_PRE_AGI_CACHE) {
          const oldest = preAgiVerificationCache.keys().next().value;
          if (oldest === undefined) break;
          preAgiVerificationCache.delete(oldest);
        }
      }
    }

    verificationsByItemId.set(candidate.itemId, verification);
    if (verification.aiWarning) {
      lastWarning = verification.aiWarning;
    }
    if (!existingBefore || !hasRichMemoryMetadata(existingBefore)) {
      enrichedMemoryCount += 1;
    }

    if (!verification.accepted) {
      if (verification.verdict === 'reject_factual_error') {
        rejectedCorrectnessCount += 1;
      } else {
        rejectedDuplicateCount += 1;
      }
      rejectedItems.push({
        candidate,
        verdict: verification.verdict,
        reason: verification.reason,
        ...(verification.correctnessIssue
          ? { correctnessIssue: verification.correctnessIssue }
          : {}),
        matchedMemoryIds: verification.matchedMemoryIds,
        matchedOriginalRefs: verification.matchedOriginalRefs,
      });
      continue;
    }

    // Approved -> immediately index into workingMemories so the very next candidate in this loop
    // from any of the other 17 channels sees it and cannot duplicate it!
    workingMemories = recordStoryMemory(workingMemories, verification.enrichedMemory, {
      now: nowMs,
    });

    approvedCandidates.push({
      ...candidate,
      editorialVerdict: verification.verdict,
      storyThreadId: verification.storyThreadId,
    });
  }

  // Deliver approved fresh candidates to AGI Director sorted strictly newest-first on top
  const newestFirstApproved = [...approvedCandidates].sort(
    (a, b) => b.postedAtMs - a.postedAtMs || a.itemId.localeCompare(b.itemId)
  );

  return {
    approvedCandidates: newestFirstApproved,
    rejectedItems,
    verificationsByItemId,
    updatedMemories: workingMemories,
    stats: {
      totalChecked: orderedCandidates.length + staleRejected.length,
      approvedCount: newestFirstApproved.length,
      rejectedDuplicateCount,
      rejectedCorrectnessCount,
      enrichedMemoryCount,
    },
    aiWarning: lastWarning,
  };
}
