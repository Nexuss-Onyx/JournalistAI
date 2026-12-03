import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import {
  GEMINI_TEXT_MODEL,
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import { guardAgentToolExecution, parseScheduleInstruction } from '../src/utils/publishingLogic.js';

export type AgentToolName = 'draft_post' | 'schedule_draft' | 'publish_post';

export interface AgentToolDecision {
  ok: boolean;
  tool: AgentToolName;
  downgradedFromPublish: boolean;
  amharicText: string;
  gapMinutes: number;
  prioritizeByViews: boolean;
  reason: string;
  aiWarning?: GeminiPoolStatus;
  error?: string;
}

const DRAFT_POST_DECLARATION: FunctionDeclaration = {
  name: 'draft_post',
  description:
    'Keep the post in Drafts without modifying live channel feed yet, so admins can review or send it directly later.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      amharicText: {
        type: Type.STRING,
        description: 'Ready Amharic text to store in Drafts.',
      },
      reason: {
        type: Type.STRING,
        description: 'Brief explanation for keeping in Drafts.',
      },
    },
    required: ['amharicText', 'reason'],
  },
};

const SCHEDULE_DRAFT_DECLARATION: FunctionDeclaration = {
  name: 'schedule_draft',
  description:
    'Keep the post in Drafts and schedule it into the logical publishing queue paced by hour gaps or average view count per admin instructions.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      amharicText: {
        type: Type.STRING,
        description: 'Amharic text to save and schedule in Drafts.',
      },
      gapMinutes: {
        type: Type.NUMBER,
        description: 'Spacing between scheduled channel posts in minutes (e.g. 120 for 2 hours).',
      },
      prioritizeByViews: {
        type: Type.BOOLEAN,
        description:
          'True if posts meeting or exceeding average views should be prioritized earlier in the logical queue.',
      },
      reason: {
        type: Type.STRING,
        description: 'Brief note explaining the logical order and schedule pacing.',
      },
    },
    required: ['amharicText', 'gapMinutes', 'prioritizeByViews', 'reason'],
  },
};

const PUBLISH_POST_DECLARATION: FunctionDeclaration = {
  name: 'publish_post',
  description:
    'Publish the post directly and autonomously to the destination Telegram channel. ONLY call this tool when autonomousPostEnabled is true.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      amharicText: {
        type: Type.STRING,
        description: 'Final Amharic post text to publish directly to the Telegram channel.',
      },
      reason: {
        type: Type.STRING,
        description: 'Brief reason why this story was published autonomously.',
      },
    },
    required: ['amharicText', 'reason'],
  },
};

export const AGENT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  DRAFT_POST_DECLARATION,
  SCHEDULE_DRAFT_DECLARATION,
  PUBLISH_POST_DECLARATION,
];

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

export async function runPublisherAgent(params: {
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
}): Promise<AgentToolDecision> {
  const effectiveText = params.amharicText.trim() || params.sourceText.trim();
  const parsedHint = parseScheduleInstruction(params.instruction, params.defaultGapMinutes);

  if (!effectiveText) {
    return {
      ok: false,
      tool: 'draft_post',
      downgradedFromPublish: false,
      amharicText: '',
      gapMinutes: parsedHint.gapMinutes,
      prioritizeByViews: parsedHint.prioritizeByViews,
      reason: 'Post content is empty.',
      error: 'Post text is required.',
    };
  }

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    // Deterministic fallback if no Gemini key is configured or AI operations are paused
    const fallbackTool: AgentToolName = params.instruction.trim()
      ? 'schedule_draft'
      : params.autonomousPostEnabled && params.hasTargetChannel && !params.pool.isPaused()
        ? 'publish_post'
        : 'draft_post';
    const guarded = guardAgentToolExecution({
      requestedTool: fallbackTool,
      autonomousPostEnabled: params.autonomousPostEnabled,
      hasTargetChannel: params.hasTargetChannel,
    });
    return {
      ok: true,
      tool: guarded.effectiveTool,
      downgradedFromPublish: guarded.downgradedFromPublish,
      amharicText: effectiveText,
      gapMinutes: parsedHint.gapMinutes,
      prioritizeByViews: parsedHint.prioritizeByViews,
      reason: params.pool.isPaused()
        ? 'Saved in Drafts because AI operations are paused.'
        : guarded.reason ||
          (guarded.effectiveTool === 'schedule_draft'
            ? `Scheduled in logical queue (${parsedHint.gapMinutes}m gap).`
            : 'Kept in Drafts for admin review.'),
      aiWarning: params.pool.getStatus(),
    };
  }

  const systemInstruction = [
    'You are the publishing tool router for an Ethiopian football Telegram editorial desk.',
    'You have exactly 3 tools: `draft_post`, `schedule_draft`, and `publish_post`.',
    'STRICT RULES:',
    '1. Before modifying or sending externally, default to keeping dispatches in Drafts via `draft_post` or `schedule_draft`.',
    '2. You are ONLY allowed to call `publish_post` when `autonomousPostEnabled` is strictly `true` AND `hasTargetChannel` is `true` AND the admin instruction does NOT ask to hold/schedule it.',
    '3. When `autonomousPostEnabled` is `false`, NEVER call `publish_post`. Use `schedule_draft` if pacing/scheduling/hour-gaps/average-views are requested, or `draft_post` otherwise.',
    '4. Always return a single tool call with clean Amharic text preserved.',
  ].join('\n');

  const prompt = [
    `Admin settings:`,
    `- autonomousPostEnabled: ${params.autonomousPostEnabled}`,
    `- hasTargetChannel: ${params.hasTargetChannel}`,
    `- defaultGapMinutes: ${params.defaultGapMinutes}`,
    `- feedAverageViews: ${params.averageViews}`,
    `- postViewsCount: ${params.postViewsCount}`,
    `- pendingDraftsInQueue: ${params.pendingDraftsCount}`,
    `Admin pacing / routing instruction:\n${params.instruction.trim() || 'Follow workspace defaults.'}`,
    `Post Amharic text:\n${effectiveText}`,
    params.sourceText.trim() && params.sourceText.trim() !== effectiveText
      ? `Original source text:\n${params.sourceText.trim()}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const result = await params.pool.executeWithFallback(async (apiKey, _keyIndex, reportUsage) => {
    const ai = createAiClient(apiKey);
    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          tools: [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }],
        },
      });
    } catch (err) {
      if (!isThinkingUnsupportedError(err)) {
        throw err;
      }
      response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }],
        },
      });
    }

    reportUsage({ tokens: response.usageMetadata?.totalTokenCount ?? 0 });

    const call = response.functionCalls?.[0];
    if (!call || !call.name) {
      return {
        requestedTool: (params.instruction.trim() ? 'schedule_draft' : 'draft_post') as AgentToolName,
        amharicText: effectiveText,
        gapMinutes: parsedHint.gapMinutes,
        prioritizeByViews: parsedHint.prioritizeByViews,
        reason: 'Queued via editorial Draft safeguard.',
      };
    }

    const args = (call.args ?? {}) as Record<string, unknown>;
    const rawName = call.name;
    const requestedTool: AgentToolName =
      rawName === 'publish_post' || rawName === 'schedule_draft' || rawName === 'draft_post'
        ? rawName
        : 'draft_post';

    const returnedText =
      !params.preserveAmharicText &&
      typeof args.amharicText === 'string' &&
      args.amharicText.trim()
        ? args.amharicText.trim()
        : effectiveText;
    const returnedGap =
      typeof args.gapMinutes === 'number' && Number.isFinite(args.gapMinutes) && args.gapMinutes >= 1
        ? Math.min(10080, Math.round(args.gapMinutes))
        : parsedHint.gapMinutes;
    const returnedPrioritize =
      typeof args.prioritizeByViews === 'boolean'
        ? args.prioritizeByViews
        : parsedHint.prioritizeByViews;
    const returnedReason =
      typeof args.reason === 'string' && args.reason.trim()
        ? args.reason.trim()
        : 'Processed by AI publishing agent.';

    return {
      requestedTool,
      amharicText: returnedText,
      gapMinutes: returnedGap,
      prioritizeByViews: returnedPrioritize,
      reason: returnedReason,
    };
  });

  if (!result.ok || !result.value) {
    // Safe fallback to Draft/Schedule if keys failed, while surfacing aiWarning
    const fallbackTool: AgentToolName = params.instruction.trim() ? 'schedule_draft' : 'draft_post';
    return {
      ok: true,
      tool: fallbackTool,
      downgradedFromPublish: false,
      amharicText: effectiveText,
      gapMinutes: parsedHint.gapMinutes,
      prioritizeByViews: parsedHint.prioritizeByViews,
      reason: 'Saved to Drafts safely while AI keys were unavailable.',
      aiWarning: result.status,
    };
  }

  const guarded = guardAgentToolExecution({
    requestedTool: result.value.requestedTool,
    autonomousPostEnabled: params.autonomousPostEnabled,
    hasTargetChannel: params.hasTargetChannel,
  });

  return {
    ok: true,
    tool: guarded.effectiveTool,
    downgradedFromPublish: guarded.downgradedFromPublish,
    amharicText: result.value.amharicText,
    gapMinutes: result.value.gapMinutes,
    prioritizeByViews: result.value.prioritizeByViews,
    reason: guarded.reason || result.value.reason,
    aiWarning: result.status,
  };
}
