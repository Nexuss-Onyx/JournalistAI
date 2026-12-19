import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { applyDeterministicCoherenceFixes } from './coherenceAgent.js';
import { isThinkingUnsupportedError, type GeminiKeyPool } from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildCoherenceAuditorSystemInstruction,
  buildFinalJournalistSystemInstruction,
  buildTranslationSystemInstruction,
  normalizeWatermarkHandle,
} from './prompts.js';

export interface BatchEditorialInput {
  itemId: string;
  originalText: string;
  channelHandle: string;
  channelName: string;
  hasMedia: boolean;
}

export interface BatchEditorialOutput {
  itemId: string;
  rejected: boolean;
  englishText: string;
  amharicText: string;
  polishedText: string;
  summary: string;
  entities: string[];
  claims: string[];
  uniqueMarkers: string[];
  reportedBy: string[];
  sourceKind: string;
  storyKey: string;
  coherenceFixes: string[];
  archetype: string;
  editSummary: string;
}

export interface BatchEditorialResult {
  ok: boolean;
  outputs: BatchEditorialOutput[];
  error?: string;
}

interface RawBatchItem {
  itemId?: string;
  rejected?: boolean;
  englishText?: string;
  amharicText?: string;
  polishedText?: string;
  summary?: string;
  entities?: unknown;
  claims?: unknown;
  uniqueMarkers?: unknown;
  reportedBy?: unknown;
  sourceKind?: string;
  storyKey?: string;
  coherenceFixes?: unknown;
  archetype?: string;
  editSummary?: string;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];
}

function buildSystemInstruction(watermarkHandle: string): string {
  const normalizedHandle = normalizeWatermarkHandle(watermarkHandle);
  return [
    buildTranslationSystemInstruction(),
    buildFinalJournalistSystemInstruction(normalizedHandle),
    buildCoherenceAuditorSystemInstruction(false),
    [
      'BATCH EDITORIAL MODE — handle EVERY item independently in ONE response.',
      'For each item perform, in order, the full editorial chain you already know:',
      '1) ad/noise filter + strip unrelated bottom ads,',
      '2) translate line-by-line into clean native football English (englishText) and extract the hidden-memory fields,',
      '3) translate ONLY that English into natural everyday Ethiopian Amharic (amharicText) with casual singular verbs, spaced names, pure Ethiopic script and exact line breaks,',
      '4) apply Amharic coherence/spelling/naturalness fixes,',
      `5) transform into a polished human Telegram post (polishedText) ending with a blank line and the stacked ${normalizedHandle} watermark.`,
      'NEVER merge items, NEVER copy facts between items, NEVER reuse another item\'s names, numbers, quotes, or storyKey.',
      'Return ONLY a JSON object: {"items":[...]} with exactly one entry per supplied itemId, in the supplied order.',
    ].join('\n'),
  ].join('\n\n---\n\n');
}

/**
 * One Gemini call for up to 6 posts: translation, Amharic generation, coherence
 * and final polishing for the whole batch at once. Stages 2 and 7-9 remain
 * separate agents so their verdicts are never diluted by volume.
 */
export async function runBatchEditorial(params: {
  pool: GeminiKeyPool;
  posts: BatchEditorialInput[];
  watermarkHandle: string;
  nowMs?: number;
}): Promise<BatchEditorialResult> {
  if (params.posts.length === 0) {
    return { ok: true, outputs: [] };
  }

  const pool = params.pool;
  if (!pool.hasKeys() || pool.isPaused()) {
    return { ok: false, outputs: [], error: 'Gemini unavailable for batch editorial.' };
  }

  const systemInstruction = buildSystemInstruction(params.watermarkHandle);
  const contents = [
    'BATCH EDITORIAL — process every raw dispatch below as an independent post.',
    `Batch size: ${params.posts.length}`,
    'Return ONLY a JSON object: {"items":[...]}. Every itemId must appear exactly once.',
    JSON.stringify(
      params.posts.map((p) => ({
        itemId: p.itemId,
        channelHandle: p.channelHandle,
        channelName: p.channelName,
        hasMedia: p.hasMedia,
        originalText: p.originalText.slice(0, 4000),
      })),
      null,
      2
    ),
  ].join('\n\n');

  const itemSchema = {
    type: Type.OBJECT,
    properties: {
      itemId: { type: Type.STRING },
      rejected: { type: Type.BOOLEAN },
      englishText: { type: Type.STRING },
      amharicText: { type: Type.STRING },
      polishedText: { type: Type.STRING },
      summary: { type: Type.STRING },
      entities: { type: Type.ARRAY, items: { type: Type.STRING } },
      claims: { type: Type.ARRAY, items: { type: Type.STRING } },
      uniqueMarkers: { type: Type.ARRAY, items: { type: Type.STRING } },
      reportedBy: { type: Type.ARRAY, items: { type: Type.STRING } },
      sourceKind: { type: Type.STRING },
      storyKey: { type: Type.STRING },
      coherenceFixes: { type: Type.ARRAY, items: { type: Type.STRING } },
      archetype: { type: Type.STRING },
      editSummary: { type: Type.STRING },
    },
    required: [
      'itemId',
      'rejected',
      'englishText',
      'amharicText',
      'polishedText',
      'summary',
      'entities',
      'claims',
      'uniqueMarkers',
      'reportedBy',
      'sourceKind',
      'storyKey',
    ],
  };

  const result = await pool.executeWithFallback(async (apiKey, _idx, reportUsage) => {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    let response;
    try {
      response = await ai.models.generateContent({
        model: pool.getModel(),
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: { items: { type: Type.ARRAY, items: itemSchema } },
            required: ['items'],
          },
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
          responseSchema: {
            type: Type.OBJECT,
            properties: { items: { type: Type.ARRAY, items: itemSchema } },
            required: ['items'],
          },
        },
      });
    }
    reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });
    return JSON.parse((response.text ?? '{}').trim()) as { items?: RawBatchItem[] };
  });

  if (!result.ok || !result.value || !Array.isArray(result.value.items)) {
    return { ok: false, outputs: [], error: result.error ?? 'Batch editorial returned no items.' };
  }

  const normalizedHandle = normalizeWatermarkHandle(params.watermarkHandle);
  const suppliedIds = new Set(params.posts.map((p) => p.itemId));
  const seen = new Set<string>();
  const outputs: BatchEditorialOutput[] = [];

  for (const raw of result.value.items) {
    if (!raw || typeof raw.itemId !== 'string') continue;
    const itemId = raw.itemId.trim();
    if (!suppliedIds.has(itemId) || seen.has(itemId)) continue;
    seen.add(itemId);
    const rejected = Boolean(raw.rejected);
    const rawAmharic = typeof raw.amharicText === 'string' ? raw.amharicText.trim() : '';
    const rawPolished = typeof raw.polishedText === 'string' ? raw.polishedText.trim() : '';
    const amharicText = rejected
      ? ''
      : applyDeterministicCoherenceFixes(rawAmharic, { preserveFormatting: false }) || rawAmharic;
    let polishedText = rejected
      ? ''
      : applyDeterministicCoherenceFixes(rawPolished || amharicText, {
          preserveFormatting: true,
          watermarkHandle: normalizedHandle,
        });
    if (!rejected && polishedText && !polishedText.includes(normalizedHandle)) {
      polishedText = applyBottomWatermark(polishedText, normalizedHandle);
    }

    outputs.push({
      itemId,
      rejected,
      englishText: typeof raw.englishText === 'string' ? raw.englishText.trim() : '',
      amharicText,
      polishedText,
      summary: typeof raw.summary === 'string' ? raw.summary.trim() : '',
      entities: asStringList(raw.entities),
      claims: asStringList(raw.claims),
      uniqueMarkers: asStringList(raw.uniqueMarkers),
      reportedBy: asStringList(raw.reportedBy),
      sourceKind: typeof raw.sourceKind === 'string' ? raw.sourceKind : 'other',
      storyKey: typeof raw.storyKey === 'string' ? raw.storyKey : itemId,
      coherenceFixes: asStringList(raw.coherenceFixes),
      archetype: typeof raw.archetype === 'string' ? raw.archetype : 'summary_headline',
      editSummary: typeof raw.editSummary === 'string' ? raw.editSummary : '',
    });
  }

  // Missing items are NOT emitted raw — they go back to the queue with backoff.
  // A partial response is still useful: keep the items we did get instead of
  // throwing away the whole (expensive) batch because one item was omitted.
  return {
    ok: outputs.length > 0,
    outputs,
    error:
      seen.size === suppliedIds.size
        ? undefined
        : `Batch editorial omitted ${suppliedIds.size - seen.size} of ${suppliedIds.size} item IDs.`,
  };
}
