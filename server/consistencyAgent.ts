import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import { buildConsistencyVerdictSystemInstruction } from './prompts.js';
import {
  findFastDeterministicDuplicate,
  getCurrentWeekMemories,
  normalizeChannelKey,
  normalizeSourceList,
  normalizeStoryKey,
  searchStoryMemories,
  type MemorySourceKind,
  type StoryMemoryRecord,
} from './storyMemory.js';

export type ConsistencyVerdictType =
  | 'approve_new'
  | 'confirm_short'
  | 'confirm_with_new_detail'
  | 'link_continuation'
  | 'reject_duplicate'
  | 'reject_redundant_source';

export type PolisherMode =
  | 'standard'
  | 'confirm_short'
  | 'confirm_with_new_detail'
  | 'linked_followup'
  | 'none';

export interface ConsistencyCandidateInput {
  postId?: string | null;
  channelHandle?: string;
  channelName?: string;
  messageId?: number | null;
  originalText: string;
  englishText?: string;
  amharicText?: string;
  memorySummary?: string;
  entities?: string[];
  claims?: string[];
  reportedBy?: string[];
  sourceKind?: MemorySourceKind;
  storyKey?: string;
  excludeMemoryIds?: string[];
}

export interface MatchedMemoryOriginal {
  id: string;
  channelHandle: string;
  reportedBy: string[];
  originalText: string;
  summary: string;
}

export interface ConsistencyVerdictResult {
  ok: boolean;
  accepted: boolean;
  verdict: ConsistencyVerdictType;
  polisherMode: PolisherMode;
  polisherDirective: string;
  reason: string;
  storyThreadId: string;
  storyKey: string;
  matchedMemoryIds: string[];
  matchedOriginals: MatchedMemoryOriginal[];
  confirmationStage: number;
  usedFallback?: boolean;
  fallbackKind?: 'empty_memory' | 'fast_duplicate' | 'ai_unavailable' | 'ai_paused';
  aiWarning?: GeminiPoolStatus;
}

const VALID_VERDICTS = new Set<ConsistencyVerdictType>([
  'approve_new',
  'confirm_short',
  'confirm_with_new_detail',
  'link_continuation',
  'reject_duplicate',
  'reject_redundant_source',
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

function normalizeVerdict(raw: unknown): ConsistencyVerdictType {
  if (typeof raw === 'string' && VALID_VERDICTS.has(raw as ConsistencyVerdictType)) {
    return raw as ConsistencyVerdictType;
  }
  return 'approve_new';
}

export function verdictToPolisherMode(verdict: ConsistencyVerdictType): PolisherMode {
  switch (verdict) {
    case 'confirm_short':
      return 'confirm_short';
    case 'confirm_with_new_detail':
      return 'confirm_with_new_detail';
    case 'link_continuation':
      return 'linked_followup';
    case 'reject_duplicate':
    case 'reject_redundant_source':
      return 'none';
    case 'approve_new':
    default:
      return 'standard';
  }
}

export function isAcceptedVerdict(verdict: ConsistencyVerdictType): boolean {
  return verdict !== 'reject_duplicate' && verdict !== 'reject_redundant_source';
}

export function buildDefaultPolisherDirective(params: {
  verdict: ConsistencyVerdictType;
  candidateSources: string[];
  priorSources: string[];
}): string {
  const newSrc = params.candidateSources[0] || 'ሁለተኛው ምንጭ';
  const prevSrc = params.priorSources[0] || 'ቀዳሚው ምንጭ';

  if (params.verdict === 'confirm_short') {
    return `SHORT CONFIRMATION MODE: ${prevSrc} already broke this same story earlier this week and now ${newSrc} confirms it with essentially the same information. Do NOT re-explain the full background again. Write an ultra-short, punchy Amharic confirmation (e.g. "${newSrc}ም አረጋግጦታል !!" / "ኦርኔስቴንም አረጋግጦታል !!" using the Amharic name in the input) with a concise 1-line anchor, clean [ ${newSrc} ] bracket, and double bottom watermark.`;
  }
  if (params.verdict === 'confirm_with_new_detail') {
    return `2ND-SOURCE NEW DETAIL MODE: ${prevSrc} already covered the core story earlier. Briefly acknowledge that ${newSrc} confirmed it ("...ም አረጋግጦታል !!") and focus ONLY on the new concrete detail, figure, or statement without repeating old background.`;
  }
  if (params.verdict === 'link_continuation') {
    return `LINKED FOLLOW-UP MODE: This is a separate continuation/quote from the same ongoing coach press conference or story thread. Present it cleanly and coherently on its own without repeating earlier quotes.`;
  }
  return '';
}

/**
 * Enforces deterministic consistency invariants on top of the model verdict:
 * - Blocks 3rd/4th/5th+ source confirmations (`confirmationCount >= 2` already reached) unless official milestone.
 * - Unattributed repeats of an already-covered story are rejected as duplicates.
 */
export function enforceConsistencyPolicy(params: {
  rawVerdict: ConsistencyVerdictType;
  rawDirective?: string;
  rawReason?: string;
  targetStoryThreadId?: string;
  isOfficialMilestone?: boolean;
  matchedMemories: StoryMemoryRecord[];
  candidate: ConsistencyCandidateInput;
  fallbackStoryKey: string;
}): {
  verdict: ConsistencyVerdictType;
  accepted: boolean;
  polisherMode: PolisherMode;
  polisherDirective: string;
  reason: string;
  storyThreadId: string;
  confirmationStage: number;
} {
  let verdict = params.rawVerdict;
  let reason = (params.rawReason || '').trim();
  const candidateSources = normalizeSourceList(params.candidate.reportedBy ?? []);
  const primaryMatched = params.matchedMemories[0];

  const threadId =
    (params.targetStoryThreadId && params.targetStoryThreadId.trim()) ||
    primaryMatched?.storyThreadId ||
    `thread-${params.fallbackStoryKey}`;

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

  // Enforce 3rd/4th source cutoff for same-story repeats unless genuinely official announcement / coach continuation
  if (
    (verdict === 'confirm_short' || verdict === 'confirm_with_new_detail') &&
    priorConfirmations >= 2 &&
    !params.isOfficialMilestone
  ) {
    verdict = 'reject_redundant_source';
    reason =
      reason ||
      `Already confirmed by ${priorConfirmations} independent sources (${priorSources.join(', ')}); ignoring 3rd+ source echo.`;
  }

  // An unattributed echo (no distinct new journalist/outlet) cannot count as an independent 2nd confirmation
  if (verdict === 'confirm_short' && candidateSources.length === 0 && effectivePeers.length > 0) {
    verdict = 'reject_duplicate';
    reason =
      reason ||
      'Unattributed repost of an already-covered story from this week.';
  }

  // If 2nd source matches a source already in priorSources and didn't link a coach speech, treat as duplicate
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
      `Story from ${candidateSources.join(', ')} already exists in this week's memory.`;
  }

  const accepted = isAcceptedVerdict(verdict);
  const polisherMode = verdictToPolisherMode(verdict);
  const directive = accepted
    ? (params.rawDirective || '').trim() ||
      buildDefaultPolisherDirective({
        verdict,
        candidateSources,
        priorSources,
      })
    : '';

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
    reason:
      reason ||
      (accepted
        ? 'Approved by Consistency & Weekly Memory Verdict Agent.'
        : 'Rejected as redundant duplicate by Consistency Verdict Agent.'),
    storyThreadId: threadId,
    confirmationStage,
  };
}

export async function runConsistencyVerdictAgent(params: {
  pool: GeminiKeyPool;
  candidate: ConsistencyCandidateInput;
  memories: StoryMemoryRecord[];
  now?: number;
}): Promise<ConsistencyVerdictResult> {
  const now = params.now ?? Date.now();
  const originalText = (params.candidate.originalText || '').trim();
  const englishText = (params.candidate.englishText || '').trim();
  const amharicText = (params.candidate.amharicText || '').trim();
  const fallbackStoryKey = normalizeStoryKey(
    params.candidate.storyKey,
    params.candidate.memorySummary || englishText || originalText || amharicText
  );

  if (!originalText && !englishText && !amharicText) {
    return {
      ok: false,
      accepted: false,
      verdict: 'reject_duplicate',
      polisherMode: 'none',
      polisherDirective: '',
      reason: 'Candidate post is empty.',
      storyThreadId: `thread-${fallbackStoryKey}`,
      storyKey: fallbackStoryKey,
      matchedMemoryIds: [],
      matchedOriginals: [],
      confirmationStage: 0,
    };
  }

  const excludeIds = [
    ...(params.candidate.excludeMemoryIds ?? []),
    ...(params.candidate.postId ? [params.candidate.postId] : []),
  ];
  const excludeSet = new Set(excludeIds.filter(Boolean));
  const weekMemories = getCurrentWeekMemories(params.memories, now).filter(
    (m) => !excludeSet.has(m.id) && (!m.postId || !excludeSet.has(m.postId))
  );

  // 1. Zero-cost deterministic exact cross-channel / same-channel duplicate check
  const fastDup = findFastDeterministicDuplicate({
    originalText,
    amharicText,
    channelHandle: params.candidate.channelHandle,
    postId: params.candidate.postId,
    excludeIds,
    weekMemories,
  });
  if (fastDup) {
    return {
      ok: true,
      accepted: false,
      verdict: 'reject_duplicate',
      polisherMode: 'none',
      polisherDirective: '',
      reason: fastDup.reason,
      storyThreadId: fastDup.matchedMemory.storyThreadId,
      storyKey: fastDup.matchedMemory.storyKey,
      matchedMemoryIds: [fastDup.matchedMemory.id],
      matchedOriginals: [
        {
          id: fastDup.matchedMemory.id,
          channelHandle: fastDup.matchedMemory.channelHandle,
          reportedBy: fastDup.matchedMemory.reportedBy,
          originalText: fastDup.matchedMemory.originalText,
          summary: fastDup.matchedMemory.summary,
        },
      ],
      confirmationStage: 0,
      usedFallback: true,
      fallbackKind: 'fast_duplicate',
    };
  }

  // 2. Empty weekly memory -> immediately approve without spending Gemini RPM
  if (weekMemories.length === 0) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      reason: 'First story in current weekly memory.',
      storyThreadId: `thread-${fallbackStoryKey}`,
      storyKey: fallbackStoryKey,
      matchedMemoryIds: [],
      matchedOriginals: [],
      confirmationStage: 1,
      usedFallback: true,
      fallbackKind: 'empty_memory',
    };
  }

  // 3. Search current week's memory bank and attach full originalText to top matches
  const rankedMatches = searchStoryMemories(weekMemories, {
    text: [params.candidate.memorySummary, englishText, originalText, amharicText]
      .filter(Boolean)
      .join(' '),
    storyKey: params.candidate.storyKey,
    entities: params.candidate.entities,
    claims: params.candidate.claims,
    reportedBy: params.candidate.reportedBy,
    channelHandle: params.candidate.channelHandle,
    sourceKind: params.candidate.sourceKind,
    excludeIds,
    limit: 6,
    now,
  });

  const topMatchedIds = new Set(rankedMatches.map((r) => r.memory.id));
  const recentFill =
    rankedMatches.length < 6
      ? [...weekMemories]
          .filter((m) => !topMatchedIds.has(m.id))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 6 - rankedMatches.length)
          .map((memory) => ({ memory, score: 0 }))
      : [];

  const topMatchedOriginals = [...rankedMatches, ...recentFill].map(({ memory, score }) => ({
    id: memory.id,
    score,
    ageHours: Math.max(0, Math.round((now - memory.createdAt) / 3_600_000)),
    channelHandle: memory.channelHandle,
    sourceKind: memory.sourceKind,
    storyThreadId: memory.storyThreadId,
    storyKey: memory.storyKey,
    confirmationCount: memory.confirmationCount,
    confirmedSources: memory.confirmedSources,
    reportedBy: memory.reportedBy,
    summary: memory.summary,
    entities: memory.entities,
    claims: memory.claims,
    originalText: memory.originalText,
  }));

  const topIds = new Set(topMatchedOriginals.map((m) => m.id));
  const weeklySummariesDigest = weekMemories
    .filter((m) => !topIds.has(m.id))
    .slice(0, 110)
    .map((m) => {
      const ageHours = Math.max(0, Math.round((now - m.createdAt) / 3_600_000));
      return `[${m.id}] (${ageHours}h ago | ${m.channelHandle} | ${m.sourceKind} | thread:${m.storyThreadId} | sources:${m.confirmedSources.join(',') || 'none'} | count:${m.confirmationCount}) ${m.summary}`;
    });

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      reason: 'Approved via offline fallback (AI unavailable or paused).',
      storyThreadId: `thread-${fallbackStoryKey}`,
      storyKey: fallbackStoryKey,
      matchedMemoryIds: [],
      matchedOriginals: [],
      confirmationStage: 1,
      usedFallback: true,
      fallbackKind: params.pool.isPaused() ? 'ai_paused' : 'ai_unavailable',
      aiWarning: params.pool.getStatus(),
    };
  }

  const candidateChannel = normalizeChannelKey(params.candidate.channelHandle);
  const candidateSources = normalizeSourceList(params.candidate.reportedBy ?? []);

  const userPrompt = [
    'INCOMING POST FOR CONSISTENCY & DEDUPLICATION VERDICT (DO NOT MODIFY POST TEXT):',
    'Note: Incoming post may be RAW SOURCE ORIGINAL (English, Russian, Arabic, Spanish, Amharic, or mixed) evaluated BEFORE Translation. Compare claims, entities, and primary journalist/outlet cross-lingually against weekly memories.',
    `Channel: ${candidateChannel}${params.candidate.channelName ? ` (${params.candidate.channelName})` : ''}`,
    `Source kind: ${params.candidate.sourceKind || 'other'}`,
    `Story key: ${fallbackStoryKey}`,
    `Primary journalist/outlet attribution (reportedBy): ${candidateSources.length > 0 ? candidateSources.join(', ') : '(extract from raw incoming text if named)'}`,
    params.candidate.memorySummary
      ? `Agent 1 Memory Summary:\n${params.candidate.memorySummary}`
      : null,
    params.candidate.entities && params.candidate.entities.length > 0
      ? `Entities: ${params.candidate.entities.join(', ')}`
      : null,
    params.candidate.claims && params.candidate.claims.length > 0
      ? `Claims:\n- ${params.candidate.claims.join('\n- ')}`
      : null,
    originalText ? `Incoming Original Text:\n${originalText}` : null,
    englishText && englishText !== originalText
      ? `Incoming Clean English:\n${englishText}`
      : null,
    amharicText ? `Incoming AI Amharic:\n${amharicText}` : null,
    topMatchedOriginals.length > 0
      ? `TOP SEARCH-MATCHED CURRENT-WEEK MEMORIES (WITH FULL ATTACHED ORIGINALS):\n${JSON.stringify(topMatchedOriginals, null, 2)}`
      : 'TOP SEARCH-MATCHED CURRENT-WEEK MEMORIES: (no close entity/text match found)',
    weeklySummariesDigest.length > 0
      ? `REMAINING CURRENT-WEEK MEMORY SUMMARIES (ROLLING 7 DAYS):\n${weeklySummariesDigest.join('\n')}`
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
          'One of: approve_new, confirm_short, confirm_with_new_detail, link_continuation, reject_duplicate, reject_redundant_source.',
      },
      matchedMemoryIds: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'IDs of related weekly memories from above (empty array if brand new).',
      },
      targetStoryThreadId: {
        type: Type.STRING,
        description:
          'Existing storyThreadId from matched memory when confirming or linking a coach speech, or a new thread ID.',
      },
      isOfficialMilestone: {
        type: Type.BOOLEAN,
        description:
          'True ONLY if this post is a brand-new official announcement/signature/match result that transitions a rumor to official fact.',
      },
      detectedReportedBy: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description:
          'Primary journalist(s) or outlet(s) cited in the incoming post (e.g. ["Fabrizio Romano"], ["David Ornstein"], ["Sky Sports"]). Empty array if unattributed.',
      },
      polisherDirective: {
        type: Type.STRING,
        description:
          'Brief instruction for the Final Polisher (required for confirm_short / confirm_with_new_detail / link_continuation, e.g., instructing ultra-short confirmation like "ኦርኔስቴንም አረጋግጦታል !!" instead of repeating description). Empty string when approve_new or rejected.',
      },
      reason: {
        type: Type.STRING,
        description: 'Clear 1-sentence justification referencing channelHandle and source attribution.',
      },
    },
    required: [
      'verdict',
      'matchedMemoryIds',
      'targetStoryThreadId',
      'isOfficialMilestone',
      'detectedReportedBy',
      'polisherDirective',
      'reason',
    ],
  };

  const systemInstruction = buildConsistencyVerdictSystemInstruction();

  const result = await params.pool.executeWithFallback(async (apiKey, _keyIndex, reportUsage) => {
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

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      verdict?: string;
      matchedMemoryIds?: unknown;
      targetStoryThreadId?: string;
      isOfficialMilestone?: boolean;
      detectedReportedBy?: unknown;
      polisherDirective?: string;
      reason?: string;
    };

    const detectedSources = normalizeSourceList(parsed.detectedReportedBy);
    const mergedCandidate: ConsistencyCandidateInput = {
      ...params.candidate,
      reportedBy: normalizeSourceList([
        ...(params.candidate.reportedBy ?? []),
        ...detectedSources,
      ]),
    };

    const rawVerdict = normalizeVerdict(parsed.verdict);
    const matchedIds = Array.isArray(parsed.matchedMemoryIds)
      ? parsed.matchedMemoryIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const matchedMemories = weekMemories.filter((m) => matchedIds.includes(m.id));
    const effectiveMatches =
      matchedMemories.length > 0
        ? matchedMemories
        : rankedMatches
            .filter((r) => r.score >= 12)
            .slice(0, 2)
            .map((r) => r.memory);

    const enforced = enforceConsistencyPolicy({
      rawVerdict,
      rawDirective: parsed.polisherDirective,
      rawReason: parsed.reason,
      targetStoryThreadId: parsed.targetStoryThreadId,
      isOfficialMilestone: Boolean(parsed.isOfficialMilestone),
      matchedMemories: effectiveMatches,
      candidate: mergedCandidate,
      fallbackStoryKey,
    });

    const matchedOriginals: MatchedMemoryOriginal[] = effectiveMatches.map((m) => ({
      id: m.id,
      channelHandle: m.channelHandle,
      reportedBy: m.reportedBy,
      originalText: m.originalText,
      summary: m.summary,
    }));

    return {
      ok: true,
      accepted: enforced.accepted,
      verdict: enforced.verdict,
      polisherMode: enforced.polisherMode,
      polisherDirective: enforced.polisherDirective,
      reason: enforced.reason,
      storyThreadId: enforced.storyThreadId,
      storyKey: fallbackStoryKey,
      matchedMemoryIds: effectiveMatches.map((m) => m.id),
      matchedOriginals,
      confirmationStage: enforced.confirmationStage,
      usedFallback: false,
    };
  });

  if (!result.ok || !result.value) {
    return {
      ok: true,
      accepted: true,
      verdict: 'approve_new',
      polisherMode: 'standard',
      polisherDirective: '',
      reason: 'Approved cleanly while Consistency AI was temporarily unavailable.',
      storyThreadId: `thread-${fallbackStoryKey}`,
      storyKey: fallbackStoryKey,
      matchedMemoryIds: [],
      matchedOriginals: [],
      confirmationStage: 1,
      usedFallback: true,
      fallbackKind: result.status.paused ? 'ai_paused' : 'ai_unavailable',
      aiWarning: result.status,
    };
  }

  return {
    ...result.value,
    aiWarning: result.status,
  };
}

export interface BatchVerdictInput {
  itemId: string;
  channelHandle?: string;
  originalText: string;
  postedAtMs?: number;
  priority: number;
  redundancyScore: number;
  clusterId: string;
  similarItemIds: string[];
  triageReason: string;
}

export interface BatchVerdictItem {
  itemId: string;
  accepted: boolean;
  verdict: ConsistencyVerdictType;
  polisherMode: PolisherMode;
  polisherDirective: string;
  reason: string;
  storyKey: string;
  storyThreadId: string;
  confirmationStage: number;
  matchedMemoryIds: string[];
}

export interface BatchVerdictResult {
  ok: boolean;
  verdicts: BatchVerdictItem[];
  usedFallback: boolean;
  aiWarning?: GeminiPoolStatus;
}

function deterministicBatchVerdict(item: BatchVerdictInput): BatchVerdictItem {
  const storyKey = normalizeStoryKey(item.clusterId, item.originalText);
  return {
    itemId: item.itemId,
    accepted: true,
    verdict: 'approve_new',
    polisherMode: 'standard',
    polisherDirective: '',
    reason: 'Approved by deterministic fallback: batch verdict AI unavailable.',
    storyKey,
    storyThreadId: `thread-${storyKey}`,
    confirmationStage: 1,
    matchedMemoryIds: [],
  };
}

/**
 * One Gemini call for the whole triaged batch. Stage 2 sees the NVIDIA triage
 * signals (priority + redundancy) and the 7-day memory digest together, then
 * makes the real keep/reject verdict for every item.
 */
export async function runBatchConsistencyVerdict(params: {
  pool: GeminiKeyPool;
  items: BatchVerdictInput[];
  memories: StoryMemoryRecord[];
  nowMs?: number;
}): Promise<BatchVerdictResult> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.items.length === 0) {
    return { ok: true, verdicts: [], usedFallback: false };
  }

  const pool = params.pool;
  if (!pool.hasKeys() || pool.isPaused()) {
    return {
      ok: false,
      verdicts: params.items.map(deterministicBatchVerdict),
      usedFallback: true,
      aiWarning: pool.getStatus(),
    };
  }

  const weekMemories = getCurrentWeekMemories(params.memories, nowMs).slice(0, 60);
  const memoryDigest = weekMemories.map((m) =>
    [
      `- [${m.id}]`,
      `${m.sourceKind}`,
      `thread:${m.storyThreadId}`,
      `reportedBy:${(m.reportedBy ?? []).join('/') || 'none'}`,
      m.summary.slice(0, 300),
    ].join(' ')
  );

  const candidateDigest = params.items.map((item, idx) => ({
    index: idx,
    itemId: item.itemId,
    channelHandle: item.channelHandle ?? '@unknown',
    postedAgeMinutes: Math.max(0, Math.round((nowMs - (item.postedAtMs ?? nowMs)) / 60_000)),
    priority: item.priority,
    redundancyScore: item.redundancyScore,
    clusterId: item.clusterId,
    similarItemIds: item.similarItemIds,
    triageReason: item.triageReason,
    originalText: item.originalText.slice(0, 1200),
  }));

  const systemInstruction = [
    buildConsistencyVerdictSystemInstruction(),
    '',
    'BATCH MODE: You are given several candidates at once plus NVIDIA triage signals.',
    '- priority (0-1) is editorial value. Never reject merely because priority is low.',
    '- redundancyScore (0-1) and clusterId are WARNING signals, not verdicts. Confirm with the actual text and weekly memory before rejecting.',
    '- When several items in one cluster report the SAME atomic claim, keep the earliest or the strongest source as approve_new/confirm_short and reject the redundant echoes.',
    '- When a cluster contains a genuine new detail, quote, or official escalation, keep it (confirm_with_new_detail or approve_new) even if its redundancy score is high.',
    '- Never reject a post solely because its wording is similar; verify the underlying claim.',
  ].join('\n');

  const contents = [
    'BATCH CONSISTENCY VERDICT — decide keep/reject for every candidate below.',
    `Candidates in this batch: ${candidateDigest.length}`,
    `Rolling 7-day memory (${memoryDigest.length} records):`,
    memoryDigest.length > 0 ? memoryDigest.join('\n') : '(empty — first story of the week)',
    '',
    'Candidates with triage signals:',
    JSON.stringify(candidateDigest, null, 2),
  ].join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      verdicts: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            itemId: { type: Type.STRING },
            verdict: { type: Type.STRING },
            accepted: { type: Type.BOOLEAN },
            reason: { type: Type.STRING },
            matchedMemoryIds: { type: Type.ARRAY, items: { type: Type.STRING } },
            confirmationStage: { type: Type.NUMBER },
          },
          required: ['itemId', 'verdict', 'accepted', 'reason'],
        },
      },
    },
    required: ['verdicts'],
  };

  const result = await pool.executeWithFallback(async (apiKey, _idx, reportUsage) => {
    const ai = createAiClient(apiKey);
    let response;
    try {
      response = await ai.models.generateContent({
        model: pool.getModel(),
        contents,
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
        model: pool.getModel(),
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    }
    reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });
    return JSON.parse((response.text ?? '{}').trim()) as {
      verdicts?: Array<{
        itemId?: string;
        verdict?: string;
        accepted?: boolean;
        reason?: string;
        matchedMemoryIds?: unknown;
        confirmationStage?: number;
      }>;
    };
  });

  if (!result.ok || !result.value || !Array.isArray(result.value.verdicts)) {
    return {
      ok: false,
      verdicts: params.items.map(deterministicBatchVerdict),
      usedFallback: true,
      aiWarning: result.status,
    };
  }

  const byId = new Map(params.items.map((item) => [item.itemId, item]));
  const seen = new Set<string>();
  const verdicts: BatchVerdictItem[] = [];

  for (const raw of result.value.verdicts) {
    if (!raw || typeof raw.itemId !== 'string') continue;
    const itemId = raw.itemId.trim();
    const item = byId.get(itemId);
    if (!item || seen.has(itemId)) continue;
    seen.add(itemId);

    const verdict = normalizeVerdict(raw.verdict);
    const accepted = typeof raw.accepted === 'boolean' ? raw.accepted : isAcceptedVerdict(verdict);
    const storyKey = normalizeStoryKey(item.clusterId, item.originalText);
    verdicts.push({
      itemId,
      accepted,
      verdict,
      polisherMode: accepted ? verdictToPolisherMode(verdict) : 'none',
      polisherDirective:
        verdict === 'confirm_short'
          ? 'Second independent source confirms the same claim — keep it short.'
          : verdict === 'confirm_with_new_detail'
            ? 'Confirm the core story and highlight only the new detail.'
            : verdict === 'link_continuation'
              ? 'Distinct follow-up in the same story thread.'
              : '',
      reason:
        typeof raw.reason === 'string' && raw.reason.trim()
          ? raw.reason.trim().slice(0, 500)
          : `Batch verdict ${verdict} for ${itemId}.`,
      storyKey,
      storyThreadId: `thread-${storyKey}`,
      confirmationStage:
        typeof raw.confirmationStage === 'number' && raw.confirmationStage > 0
          ? Math.floor(raw.confirmationStage)
          : 1,
      matchedMemoryIds: Array.isArray(raw.matchedMemoryIds)
        ? raw.matchedMemoryIds.filter((id): id is string => typeof id === 'string')
        : [],
    });
  }

  for (const item of params.items) {
    if (!seen.has(item.itemId)) verdicts.push(deterministicBatchVerdict(item));
  }

  return { ok: true, verdicts, usedFallback: false, aiWarning: result.status };
}
