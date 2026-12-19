import { Type } from '@google/genai';
import type { GeminiKeyPool, GeminiPoolStatus } from './geminiKeyPool.js';
import { loadTriagePrompts } from './prompts.js';
import { runStructuredStage } from './providerRouter.js';

export interface TriageInputItem {
  itemId: string;
  channelHandle: string;
  channelName: string;
  originalText: string;
  postedAtMs: number;
  viewsCount: number;
  hasMedia: boolean;
}

export interface TriageBatchResult {
  ok: boolean;
  assessments: import('../src/types.js').TriageAssessment[];
  usedFallback: boolean;
  aiWarning?: GeminiPoolStatus;
}

interface RawTriageResponse {
  assessments?: Array<{
    itemId?: string;
    priority?: number;
    redundancyScore?: number;
    clusterId?: string;
    similarItemIds?: unknown;
    reason?: string;
  }>;
}

function clamp01(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function slug(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function deterministicAssessment(item: TriageInputItem): import('../src/types.js').TriageAssessment {
  const text = item.originalText.toLowerCase();
  const breaking =
    /here we go|breaking|official|🚨|ሰበር|ይፋ|full.time|starting xi|here we go/i.test(text);
  const tier1 = /fabrizio romano|david ornstein|the athletic/i.test(text);
  const base = breaking ? 0.9 : tier1 ? 0.8 : item.viewsCount > 0 ? 0.6 : 0.5;
  return {
    itemId: item.itemId,
    priority: clamp01(base, 0.5),
    redundancyScore: 0,
    clusterId: `unique-${slug(item.itemId, item.itemId)}`,
    similarItemIds: [],
    reason: 'Heuristic fallback: no triage AI available; treated as a distinct candidate.',
  };
}

/**
 * Scores a 5-minute raw batch on NVIDIA. This agent NEVER translates, rejects,
 * or rewrites — it only emits priority + redundancy signals for stage 2.
 */
export async function runTriageBatch(params: {
  pool: GeminiKeyPool;
  items: TriageInputItem[];
  nowMs?: number;
}): Promise<TriageBatchResult> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.items.length === 0) {
    return { ok: true, assessments: [], usedFallback: false };
  }

  const prompts = loadTriagePrompts();
  const systemInstruction = `${prompts.systemPrompt}\n\n---\n\n${prompts.skillGuide}`;

  const payload = params.items.map((item) => ({
    itemId: item.itemId,
    channelHandle: item.channelHandle,
    channelName: item.channelName,
    ageMinutes: Math.max(0, Math.round((nowMs - item.postedAtMs) / 60_000)),
    viewsCount: item.viewsCount,
    hasMedia: item.hasMedia,
    originalText: item.originalText.slice(0, 2000),
  }));

  const contents = [
    'Score this batch of raw dispatches collected in the last 5 minutes.',
    `Batch size: ${payload.length}`,
    'Return ONLY a JSON object: {"assessments":[...]} with one assessment per itemId.',
    JSON.stringify(payload, null, 2),
  ].join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      assessments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            itemId: { type: Type.STRING },
            priority: { type: Type.NUMBER },
            redundancyScore: { type: Type.NUMBER },
            clusterId: { type: Type.STRING },
            similarItemIds: { type: Type.ARRAY, items: { type: Type.STRING } },
            reason: { type: Type.STRING },
          },
          required: [
            'itemId',
            'priority',
            'redundancyScore',
            'clusterId',
            'similarItemIds',
            'reason',
          ],
        },
      },
    },
    required: ['assessments'],
  };

  const result = await runStructuredStage<RawTriageResponse>({
    stage: 'triage_batch',
    pool: params.pool,
    systemInstruction,
    contents,
  });

  if (!result.ok || !result.value || !Array.isArray(result.value.assessments)) {
    return {
      ok: false,
      assessments: params.items.map(deterministicAssessment),
      usedFallback: true,
      aiWarning: result.status,
    };
  }

  const suppliedIds = new Set(params.items.map((item) => item.itemId));
  const seen = new Set<string>();
  const assessments: import('../src/types.js').TriageAssessment[] = [];

  for (const raw of result.value.assessments) {
    if (!raw || typeof raw.itemId !== 'string') continue;
    const itemId = raw.itemId.trim();
    if (!suppliedIds.has(itemId) || seen.has(itemId)) continue;
    seen.add(itemId);
    const similarItemIds = Array.isArray(raw.similarItemIds)
      ? raw.similarItemIds.filter(
          (id): id is string => typeof id === 'string' && suppliedIds.has(id) && id !== itemId
        )
      : [];
    assessments.push({
      itemId,
      priority: clamp01(raw.priority, 0.5),
      redundancyScore: clamp01(raw.redundancyScore, 0),
      clusterId: slug(String(raw.clusterId ?? ''), `unique-${slug(itemId, itemId)}`),
      similarItemIds,
      reason:
        typeof raw.reason === 'string' && raw.reason.trim()
          ? raw.reason.trim().slice(0, 400)
          : 'No reason supplied by triage agent.',
    });
  }

  for (const item of params.items) {
    if (!seen.has(item.itemId)) assessments.push(deterministicAssessment(item));
  }

  return {
    ok: true,
    assessments,
    usedFallback: false,
    aiWarning: result.status,
  };
}
