import { GoogleGenAI, Type } from '@google/genai';
import type { GeminiKeyPool, GeminiPoolStatus } from './geminiKeyPool.js';

export type PublisherToolName = 'publish_post' | 'schedule_draft' | 'draft_post';

export interface RunPublisherAgentInput {
  pool: GeminiKeyPool;
  amharicText: string;
  sourceText: string;
  instruction: string;
  autonomousPostEnabled: boolean;
  hasTargetChannel: boolean;
  averageViews: number;
  postViewsCount: number;
  pendingDraftsCount: number;
  defaultGapMinutes: number;
  preserveAmharicText?: boolean;
}

export interface RunPublisherAgentResult {
  ok: boolean;
  tool: PublisherToolName;
  downgradedFromPublish: boolean;
  amharicText: string;
  gapMinutes: number;
  prioritizeByViews: boolean;
  reason: string;
  error?: string;
  aiWarning?: GeminiPoolStatus;
}

function clampGapMinutes(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return Math.max(15, Math.min(720, Math.round(fallback)));
  return Math.max(15, Math.min(720, Math.round(num)));
}

function parseGapFromInstruction(instruction: string, fallback: number): number {
  const hoursMatch = instruction.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)\b/i);
  if (hoursMatch) {
    return clampGapMinutes(Number(hoursMatch[1]) * 60, fallback);
  }
  const minutesMatch = instruction.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
  if (minutesMatch) {
    return clampGapMinutes(Number(minutesMatch[1]), fallback);
  }
  return clampGapMinutes(fallback, 120);
}

function deterministicRouting(input: RunPublisherAgentInput): RunPublisherAgentResult {
  const normalizedInstruction = (input.instruction || '').trim().toLowerCase();
  const wantsPublish = /\b(publish|post now|send now|go live|immediate)\b/i.test(
    normalizedInstruction
  );
  const wantsSchedule = /\b(schedule|queue|later|gap|minute|hour|average views)\b/i.test(
    normalizedInstruction
  );
  const prioritizeByViews =
    /average views|high views|popular|viral|top/i.test(normalizedInstruction) ||
    (input.averageViews > 0 && input.postViewsCount >= input.averageViews * 1.2);
  const gapMinutes = parseGapFromInstruction(normalizedInstruction, input.defaultGapMinutes);

  let tool: PublisherToolName = 'draft_post';
  let downgradedFromPublish = false;
  let reason = 'Saved to Drafts for editorial review.';

  if (wantsPublish) {
    if (input.autonomousPostEnabled && input.hasTargetChannel) {
      tool = 'publish_post';
      reason = 'Instruction requested immediate publishing to the connected channel.';
    } else {
      tool = 'draft_post';
      downgradedFromPublish = true;
      reason = !input.autonomousPostEnabled
        ? 'Autonomous posting is disabled; kept safely in Drafts.'
        : 'Target Telegram channel or bot token is not configured; kept safely in Drafts.';
    }
  } else if (wantsSchedule || input.pendingDraftsCount > 0) {
    tool = 'schedule_draft';
    reason = `Scheduled with a ${gapMinutes}-minute gap${prioritizeByViews ? ' prioritizing higher views' : ''}.`;
  }

  return {
    ok: true,
    tool,
    downgradedFromPublish,
    amharicText: input.amharicText.trim(),
    gapMinutes,
    prioritizeByViews,
    reason,
    aiWarning: input.pool.getStatus(),
  };
}

/**
 * Decides how to route an approved Amharic post (publish now, schedule draft,
 * or save to drafts) using Gemini tool-decision JSON with a safe deterministic
 * fallback when AI keys are unavailable or paused.
 */
export async function runPublisherAgent(
  input: RunPublisherAgentInput
): Promise<RunPublisherAgentResult> {
  const baseText = (input.amharicText || '').trim();
  if (!baseText) {
    return {
      ok: false,
      tool: 'draft_post',
      downgradedFromPublish: false,
      amharicText: '',
      gapMinutes: clampGapMinutes(input.defaultGapMinutes, 120),
      prioritizeByViews: false,
      reason: 'Missing Amharic text.',
      error: 'Missing Amharic text.',
      aiWarning: input.pool.getStatus(),
    };
  }

  const fallback = deterministicRouting(input);
  const status = input.pool.getStatus();
  if (!status.configured || status.paused) {
    return fallback;
  }

  const systemInstruction = [
    'You are the editorial routing agent for an Amharic Telegram newsroom.',
    'Choose exactly one tool: "publish_post", "schedule_draft", or "draft_post".',
    'Never pick "publish_post" unless autonomousPostEnabled is true AND hasTargetChannel is true.',
    'If preserveAmharicText is true, return amharicText verbatim without editing.',
    'Return compact JSON matching the schema.',
  ].join('\n');

  const prompt = JSON.stringify({
    instruction: input.instruction,
    autonomousPostEnabled: input.autonomousPostEnabled,
    hasTargetChannel: input.hasTargetChannel,
    averageViews: input.averageViews,
    postViewsCount: input.postViewsCount,
    pendingDraftsCount: input.pendingDraftsCount,
    defaultGapMinutes: input.defaultGapMinutes,
    preserveAmharicText: Boolean(input.preserveAmharicText),
    sourceText: input.sourceText.slice(0, 1200),
    amharicText: baseText.slice(0, 2000),
  });

  const aiRes = await input.pool.executeWithFallback(async (apiKey) => {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: input.pool.getModel(),
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            tool: {
              type: Type.STRING,
              enum: ['publish_post', 'schedule_draft', 'draft_post'],
            },
            amharicText: { type: Type.STRING },
            gapMinutes: { type: Type.NUMBER },
            prioritizeByViews: { type: Type.BOOLEAN },
            reason: { type: Type.STRING },
          },
          required: ['tool', 'gapMinutes', 'prioritizeByViews', 'reason'],
        },
      },
    });
    return response.text ?? '';
  });

  if (!aiRes.ok || !aiRes.value) {
    return { ...fallback, aiWarning: aiRes.status };
  }

  try {
    const parsed = JSON.parse(aiRes.value) as {
      tool?: string;
      amharicText?: string;
      gapMinutes?: number;
      prioritizeByViews?: boolean;
      reason?: string;
    };

    const requestedTool: PublisherToolName =
      parsed.tool === 'publish_post' || parsed.tool === 'schedule_draft'
        ? parsed.tool
        : 'draft_post';
    const canPublish = input.autonomousPostEnabled && input.hasTargetChannel;
    const downgradedFromPublish = requestedTool === 'publish_post' && !canPublish;
    const tool: PublisherToolName = downgradedFromPublish ? 'draft_post' : requestedTool;
    const nextText =
      input.preserveAmharicText || !parsed.amharicText?.trim()
        ? baseText
        : parsed.amharicText.trim();

    return {
      ok: true,
      tool,
      downgradedFromPublish,
      amharicText: nextText,
      gapMinutes: clampGapMinutes(parsed.gapMinutes, fallback.gapMinutes),
      prioritizeByViews:
        typeof parsed.prioritizeByViews === 'boolean'
          ? parsed.prioritizeByViews
          : fallback.prioritizeByViews,
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : fallback.reason,
      aiWarning: aiRes.status,
    };
  } catch {
    return { ...fallback, aiWarning: aiRes.status };
  }
}
