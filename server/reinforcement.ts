import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ReinforcementRule,
  ReinforcementScope,
  ReinforcementStage,
} from '../src/types.js';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildReinforceSystemInstruction,
  normalizeWatermarkHandle,
} from './prompts.js';

export const VALID_REINFORCEMENT_SCOPES = new Set<ReinforcementScope>([
  'word_ban',
  'term_fix',
  'grammar_tense',
  'tone_voice',
  'formatting',
  'filter_reject',
  'freshness',
  'general',
]);

export const VALID_REINFORCEMENT_STAGES = new Set<ReinforcementStage>([
  'translation',
  'coherence',
  'journalist',
  'pre_agi',
  'consistency',
  'agi_admin',
  'daily_greeting',
  'all',
]);

const MAX_REINFORCEMENT_RULES = 120;
const DEFAULT_RUNTIME_RULES_LIMIT = 24;

/**
 * Initial starting seed rules distilled from the workspace owner's founding feedback.
 * Admins grow, refine, or remove rules dynamically at runtime via `/reinforce`.
 */
export const SEED_REINFORCEMENT_RULES: ReadonlyArray<
  Omit<ReinforcementRule, 'id' | 'createdAt' | 'updatedAt' | 'active'>
> = [
  {
    header: 'Modern Natural Everyday Amharic',
    description: 'Keep every headline and sentence natural for modern Ethiopian football fans — never Bible-style or robotic.',
    content:
      'Use everyday spoken/written Amharic and crisp fan-friendly headers. Drop archaic `-ን` on questions (e.g., `አላቸው?` not `አላቸውን?`) and avoid `እነሆ`. Translate idioms by context (`ወደ ጫካው መልሱኝ` not `ጁንገሉ`; `ተጋጣሚህ` not `ከባላንጣህ`; `ካስተናገድክ` not `ከቀመስህ`; `ወደ ታችኛው ሊግ` not `ክፍል`; `ከ18 ዓመት በታች` without `የከፍተኛ`).',
    scope: 'grammar_tense',
    stages: ['translation', 'coherence', 'journalist', 'daily_greeting'],
    avoidPatterns: ['አላቸውን?', 'እነሆ', 'ጁንገሉ', 'ከባላንጣህ', 'ከቀመስህ', 'የከፍተኛ ከ18 ዓመት በታች'],
    preferPatterns: ['አላቸው?', 'ወደ ጫካው', 'ተጋጣሚህ', 'ካስተናገድክ'],
    isSeed: true,
  },
  {
    header: 'Accurate Football Terms, Names & Tense',
    description: 'Spell players, clubs, owners, venues, and football terms accurately in pure Ethiopic + English acronyms only.',
    content:
      'Use `ክሊኒካል` (clinical), `ክሮስ` / `ክሮስ ኳሶች` (crosses, never religious `መስቀል`), `ኮንሳ` (not `ኳንሳህ`), `ሪቻርልሰን` (not `ሪሻርሊሶን`), `ግሌዘሮች`, `INEOS`, `ማትያስ`, `በርናባው`, `ከቦርንማውዝ` (never mixed-script Arabic `وث`), present tense `ፈቃደኛ አይደለም`, and causative `ሊያወጣ` (cost).',
    scope: 'term_fix',
    stages: ['translation', 'coherence', 'journalist', 'pre_agi'],
    avoidPatterns: ['መስቀል ኳሶች', 'ኳንሳህ', 'ሪሻርሊሶን', 'ግላይዘሮች', 'በርናቤኡ', 'ፈቃደኛ አልሆነም'],
    preferPatterns: ['ክሮስ ኳሶች', 'ኮንሳ', 'ሪቻርልሰን', 'ግሌዘሮች', 'INEOS', 'በርናባው', 'ፈቃደኛ አይደለም', 'ሊያወጣ'],
    isSeed: true,
  },
  {
    header: 'Respectful Manchester United Family Voice',
    description: 'Write as a loyal Red speaking to the Man United family — never mock or laugh at our club.',
    content:
      'Present tough results, bad streaks, or rival criticism honestly and respectfully. Never start news with `🤣` or use `😂`, `😅`, `🤡`, or `💀` aimed at Manchester United.',
    scope: 'tone_voice',
    stages: ['translation', 'coherence', 'journalist', 'agi_admin', 'daily_greeting'],
    avoidPatterns: ['🤣', '😅'],
    isSeed: true,
  },
  {
    header: 'Editorial Filtering & No Auto-Hashtags',
    description: 'Do not publish off-topic politics, sourceless blogger opinions, stale live fragments, or template hashtags.',
    content:
      'Reject non-football politics, sourceless random blogger POVs, stale minute-by-minute match fragments after full-time, and senseless holiday fluff. Never slap `#NEW`, `#UPDATE`, or `#ጥሩ_እይታ` as automatic templates.',
    scope: 'filter_reject',
    stages: ['journalist', 'pre_agi', 'agi_admin'],
    avoidPatterns: ['#NEW', '#UPDATE', '#ጥሩ_እይታ'],
    isSeed: true,
  },
  {
    header: 'Today-Only Freshness & Zero Duplicate Posting',
    description: 'Post only today news (<24h & same EAT day), keep 7-day memory for dedup, and never post the same ID twice.',
    content:
      'Eligible publishing pool is strictly today (same Africa/Addis_Ababa calendar day & <24h), latest 200 sorted newest-first. Keep 7-day memory strictly to prevent repeats. Reject yesterday posts and >12h pre-match squads/lineups.',
    scope: 'freshness',
    stages: ['pre_agi', 'consistency', 'agi_admin'],
    isSeed: true,
  },
  {
    header: 'No Timestamps in Daily Greeting Summaries',
    description: 'Good Morning and Good Night posts must never include clock times or generic time-of-day labels.',
    content:
      'Write varied, natural greetings without repeating recent wording. Strip all timestamps and phrases like `በከሰአቱ`, `በጠዋቱ`, or `በምሽቱ`, weave today news into one coherent bullet list at night, and preserve all 5 exact promo links.',
    scope: 'formatting',
    stages: ['daily_greeting'],
    avoidPatterns: ['በከሰአቱ', 'በጠዋቱ ዜናችን', 'በምሽቱ ዜናችን'],
    isSeed: true,
  },
];

export interface NewReinforcementRuleInput {
  header: string;
  description: string;
  content: string;
  scope?: ReinforcementScope | string;
  stages?: Array<ReinforcementStage | string>;
  avoidPatterns?: string[];
  preferPatterns?: string[];
  sourcePostId?: string | null;
  sourceMessageId?: number | null;
  highlightedQuote?: string | null;
  createdByAdminId?: string | null;
}

export interface TelegramReinforcePayload {
  isReinforceCommand: boolean;
  feedbackText: string;
  chatId: string;
  userId: number | null;
  messageId: number | null;
  repliedPostText: string;
  highlightedQuote: string | null;
  targetChannelChatId: string | null;
  targetChannelMessageId: number | null;
  hasMedia: boolean;
  isGeneralFeedback: boolean;
}

export interface ReinforceAgentResult {
  ok: boolean;
  editedPostText: string | null;
  editSummary: string;
  rules: NewReinforcementRuleInput[];
  aiWarning?: GeminiPoolStatus;
  error?: string;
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

function normalizeScope(raw: unknown): ReinforcementScope {
  if (typeof raw === 'string' && VALID_REINFORCEMENT_SCOPES.has(raw as ReinforcementScope)) {
    return raw as ReinforcementScope;
  }
  return 'general';
}

function normalizeStages(raw: unknown): ReinforcementStage[] {
  if (!Array.isArray(raw)) return ['all'];
  const cleaned = raw
    .map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : ''))
    .filter((s): s is ReinforcementStage => VALID_REINFORCEMENT_STAGES.has(s as ReinforcementStage));
  if (cleaned.length === 0) return ['all'];
  return cleaned.includes('all') ? ['all'] : Array.from(new Set(cleaned));
}

function normalizeStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .slice(0, 12);
  return items.length > 0 ? Array.from(new Set(items)) : undefined;
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function sanitizeStoredRule(raw: unknown, fallbackTime = Date.now()): ReinforcementRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<ReinforcementRule>;
  const header = typeof obj.header === 'string' ? obj.header.trim() : '';
  const description = typeof obj.description === 'string' ? obj.description.trim() : '';
  const content = typeof obj.content === 'string' ? obj.content.trim() : '';
  if (!header || !content) return null;
  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `rf-${crypto.randomBytes(6).toString('hex')}`,
    header,
    description: description || header,
    content,
    scope: normalizeScope(obj.scope),
    stages: normalizeStages(obj.stages),
    ...(normalizeStringList(obj.avoidPatterns) ? { avoidPatterns: normalizeStringList(obj.avoidPatterns) } : {}),
    ...(normalizeStringList(obj.preferPatterns) ? { preferPatterns: normalizeStringList(obj.preferPatterns) } : {}),
    ...(obj.sourcePostId !== undefined ? { sourcePostId: obj.sourcePostId } : {}),
    ...(obj.sourceMessageId !== undefined ? { sourceMessageId: obj.sourceMessageId } : {}),
    ...(obj.highlightedQuote !== undefined ? { highlightedQuote: obj.highlightedQuote } : {}),
    ...(obj.createdByAdminId !== undefined ? { createdByAdminId: obj.createdByAdminId } : {}),
    createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : fallbackTime,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : fallbackTime,
    ...(obj.isSeed ? { isSeed: true } : {}),
    hitCount: typeof obj.hitCount === 'number' && Number.isFinite(obj.hitCount) ? obj.hitCount : 0,
    active: obj.active !== false,
  };
}

/**
 * Seeds starting rules ONLY when disk storage has not been initialized yet,
 * so explicitly deleted seed rules never resurrect across restarts.
 */
export function initializeReinforcementStore(
  loaded: { initialized: boolean; rules: unknown[] },
  nowMs = Date.now()
): { rules: ReinforcementRule[]; needsSave: boolean } {
  if (loaded.initialized) {
    const valid = loaded.rules
      .map((r) => sanitizeStoredRule(r, nowMs))
      .filter((r): r is ReinforcementRule => r !== null);
    return { rules: valid, needsSave: false };
  }

  const seeded: ReinforcementRule[] = SEED_REINFORCEMENT_RULES.map((seed, idx) => ({
    ...seed,
    id: `seed-${idx + 1}`,
    createdAt: nowMs,
    updatedAt: nowMs,
    hitCount: 0,
    active: true,
  }));
  return { rules: seeded, needsSave: true };
}

/**
 * Deduplicates and upserts structured reinforcement rules by normalized header key.
 * Preserves existing ID and hitCount when refining an existing rule.
 */
export function upsertReinforcementRules(
  existing: ReinforcementRule[],
  incoming: NewReinforcementRuleInput[],
  nowMs = Date.now()
): { rules: ReinforcementRule[]; addedCount: number; updatedCount: number; touched: ReinforcementRule[] } {
  const next = existing.map((r) => ({ ...r }));
  const keyToIndex = new Map<string, number>();
  next.forEach((rule, idx) => {
    keyToIndex.set(normalizeHeaderKey(rule.header), idx);
  });

  let addedCount = 0;
  let updatedCount = 0;
  const touched: ReinforcementRule[] = [];

  for (const item of incoming) {
    const header = (item.header || '').trim();
    const content = (item.content || '').trim();
    if (!header || !content) continue;
    const description = (item.description || header).trim();
    const key = normalizeHeaderKey(header);
    const existingIdx = keyToIndex.get(key);

    if (existingIdx !== undefined) {
      const prev = next[existingIdx];
      const mergedAvoid = Array.from(
        new Set([...(prev.avoidPatterns ?? []), ...(normalizeStringList(item.avoidPatterns) ?? [])])
      ).slice(0, 16);
      const mergedPrefer = Array.from(
        new Set([...(prev.preferPatterns ?? []), ...(normalizeStringList(item.preferPatterns) ?? [])])
      ).slice(0, 16);
      const updated: ReinforcementRule = {
        ...prev,
        header,
        description,
        content,
        scope: normalizeScope(item.scope ?? prev.scope),
        stages: normalizeStages(item.stages ?? prev.stages),
        ...(mergedAvoid.length > 0 ? { avoidPatterns: mergedAvoid } : {}),
        ...(mergedPrefer.length > 0 ? { preferPatterns: mergedPrefer } : {}),
        ...(item.highlightedQuote ? { highlightedQuote: item.highlightedQuote } : {}),
        ...(item.sourcePostId ? { sourcePostId: item.sourcePostId } : {}),
        ...(item.sourceMessageId ? { sourceMessageId: item.sourceMessageId } : {}),
        ...(item.createdByAdminId ? { createdByAdminId: item.createdByAdminId } : {}),
        updatedAt: nowMs,
        isSeed: false,
        active: true,
      };
      next[existingIdx] = updated;
      updatedCount += 1;
      touched.push(updated);
    } else {
      const created: ReinforcementRule = {
        id: `rf-${crypto.randomBytes(6).toString('hex')}`,
        header,
        description,
        content,
        scope: normalizeScope(item.scope),
        stages: normalizeStages(item.stages),
        ...(normalizeStringList(item.avoidPatterns) ? { avoidPatterns: normalizeStringList(item.avoidPatterns) } : {}),
        ...(normalizeStringList(item.preferPatterns) ? { preferPatterns: normalizeStringList(item.preferPatterns) } : {}),
        sourcePostId: item.sourcePostId ?? null,
        sourceMessageId: item.sourceMessageId ?? null,
        highlightedQuote: item.highlightedQuote ?? null,
        createdByAdminId: item.createdByAdminId ?? null,
        createdAt: nowMs,
        updatedAt: nowMs,
        hitCount: 0,
        active: true,
      };
      next.unshift(created);
      keyToIndex.set(key, 0);
      // Rebuild index map cleanly after unshift
      keyToIndex.clear();
      next.forEach((r, i) => keyToIndex.set(normalizeHeaderKey(r.header), i));
      addedCount += 1;
      touched.push(created);
    }
  }

  return {
    rules: next.slice(0, MAX_REINFORCEMENT_RULES),
    addedCount,
    updatedCount,
    touched,
  };
}

/**
 * Renders active reinforcement rules relevant to the given AI stage as a crisp
 * Header → Description → Content runtime instruction block.
 * Live admin `/reinforce` rules take priority ahead of starting seed rules.
 */
export function renderReinforcementPromptBlock(
  rules: ReadonlyArray<ReinforcementRule>,
  stage: ReinforcementStage,
  maxRules = DEFAULT_RUNTIME_RULES_LIMIT
): string {
  const relevant = rules
    .filter(
      (r) =>
        r.active &&
        (stage === 'all' || r.stages.includes('all') || r.stages.includes(stage))
    )
    .sort((a, b) => {
      if (Boolean(a.isSeed) !== Boolean(b.isSeed)) {
        return a.isSeed ? 1 : -1;
      }
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, maxRules);

  if (relevant.length === 0) return '';

  const lines: string[] = [
    '## Active Runtime Reinforcement Rules (MUST OBEY)',
    'Apply every rule below before generating your output:',
    '',
  ];

  for (const rule of relevant) {
    lines.push(`### ${rule.header}`);
    lines.push(`- **Description:** ${rule.description}`);
    lines.push(`- **Content:** ${rule.content}`);
    const details: string[] = [];
    if (rule.avoidPatterns && rule.avoidPatterns.length > 0) {
      details.push(`**Avoid:** ${rule.avoidPatterns.join(', ')}`);
    }
    if (rule.preferPatterns && rule.preferPatterns.length > 0) {
      details.push(`**Prefer:** ${rule.preferPatterns.join(', ')}`);
    }
    if (details.length > 0) {
      lines.push(`- ${details.join(' | ')}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

/**
 * Parses a Telegram Bot API Update for `/reinforce` (supporting both direct channel
 * replies, linked discussion-group comments referencing the original channel post,
 * and Telegram Quote & Reply `quote.text` highlights).
 */
export function parseTelegramReinforceUpdate(update: unknown): TelegramReinforcePayload {
  const empty: TelegramReinforcePayload = {
    isReinforceCommand: false,
    feedbackText: '',
    chatId: '',
    userId: null,
    messageId: null,
    repliedPostText: '',
    highlightedQuote: null,
    targetChannelChatId: null,
    targetChannelMessageId: null,
    hasMedia: false,
    isGeneralFeedback: true,
  };
  if (!update || typeof update !== 'object') return empty;
  const u = update as Record<string, unknown>;
  const msg = (u.message ?? u.channel_post ?? u.edited_message) as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== 'object') return empty;

  const rawText = typeof msg.text === 'string' ? msg.text : typeof msg.caption === 'string' ? msg.caption : '';
  const match = rawText.trim().match(/^\/reinforce(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!match) return empty;

  const feedbackText = (match[1] ?? '').trim();
  const chat = msg.chat as Record<string, unknown> | undefined;
  const from = msg.from as Record<string, unknown> | undefined;
  const reply = msg.reply_to_message as Record<string, unknown> | undefined;
  const quote = msg.quote as Record<string, unknown> | undefined;

  const chatId = chat?.id !== undefined ? String(chat.id) : '';
  const userId = typeof from?.id === 'number' ? from.id : null;
  const messageId = typeof msg.message_id === 'number' ? msg.message_id : null;

  const repliedPostText = reply
    ? String(reply.text ?? reply.caption ?? '').trim()
    : '';
  const highlightedQuote =
    quote && typeof quote.text === 'string' && quote.text.trim()
      ? quote.text.trim()
      : null;

  // Locate original channel post coordinates (supports discussion-group auto-forwards & direct channel replies)
  let targetChannelChatId: string | null = null;
  let targetChannelMessageId: number | null = null;
  if (reply) {
    const fwdOrigin = reply.forward_origin as Record<string, unknown> | undefined;
    const fwdChat =
      (reply.forward_from_chat as Record<string, unknown> | undefined) ??
      (fwdOrigin?.type === 'channel'
        ? (fwdOrigin.chat as Record<string, unknown> | undefined)
        : undefined);
    const fwdMsgId =
      typeof reply.forward_from_message_id === 'number'
        ? reply.forward_from_message_id
        : typeof fwdOrigin?.message_id === 'number'
          ? fwdOrigin.message_id
          : null;

    if (fwdChat?.id !== undefined && fwdMsgId !== null) {
      targetChannelChatId = String(fwdChat.id);
      targetChannelMessageId = fwdMsgId;
    } else if (chat?.type === 'channel' && typeof reply.message_id === 'number') {
      targetChannelChatId = chatId;
      targetChannelMessageId = reply.message_id;
    }
  }

  const hasMedia = Boolean(
    reply && (reply.photo || reply.video || reply.document || reply.animation)
  );

  return {
    isReinforceCommand: true,
    feedbackText,
    chatId,
    userId,
    messageId,
    repliedPostText,
    highlightedQuote,
    targetChannelChatId,
    targetChannelMessageId,
    hasMedia,
    isGeneralFeedback: !repliedPostText,
  };
}

/**
 * Executes the silent Reinforcement Agent:
 * 1) Produces the surgically edited channel post text (when a target post is supplied).
 * 2) Extracts 1+ atomic, grammar-corrected Header/Description/Content rules without losing intent.
 * Never produces any chat message back to the admin.
 */
export async function runReinforceAgent(params: {
  pool: GeminiKeyPool;
  feedbackText: string;
  repliedPostText?: string;
  highlightedQuote?: string | null;
  targetChannel?: string;
  existingRules?: ReadonlyArray<ReinforcementRule>;
}): Promise<ReinforceAgentResult> {
  const feedback = params.feedbackText.trim();
  if (!feedback) {
    return {
      ok: false,
      editedPostText: null,
      editSummary: '',
      rules: [],
      error: 'Feedback text after /reinforce is empty.',
    };
  }

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: false,
      editedPostText: null,
      editSummary: '',
      rules: [],
      aiWarning: params.pool.getStatus(),
      error: 'AI keys are unavailable or paused.',
    };
  }

  const repliedPost = (params.repliedPostText ?? '').trim();
  const isGeneral = !repliedPost;
  const handle = normalizeWatermarkHandle(params.targetChannel || '@united_editor');
  const systemInstruction = buildReinforceSystemInstruction(handle);

  const existingDigest = (params.existingRules ?? [])
    .slice(0, 30)
    .map((r) => `- [${r.scope}] ${r.header} (stages: ${r.stages.join(',')})`)
    .join('\n');

  const userPrompt = [
    `ADMIN /reinforce FEEDBACK (silent — DO NOT write any reply back to admin):`,
    feedback,
    ``,
    `METADATA:`,
    `- isGeneralFeedback: ${isGeneral}`,
    `- activeChannelWatermark: ${handle}`,
    params.highlightedQuote
      ? `- highlightedQuote (selected via Telegram Quote & Reply — PRIMARY EDIT TARGET):\n${params.highlightedQuote}`
      : `- highlightedQuote: none`,
    ``,
    repliedPost
      ? `REPLIED CHANNEL POST TEXT (edit surgically with high precision):\n${repliedPost}`
      : `REPLIED CHANNEL POST TEXT: none (return editedPostText: null)`,
    ``,
    existingDigest
      ? `EXISTING ACTIVE RULES (refine matching headers rather than duplicating):\n${existingDigest}`
      : `EXISTING ACTIVE RULES: none`,
    ``,
    `Return strict JSON with keys: editedPostText (string or null), editSummary (string), rules (array of { header, description, content, scope, stages, avoidPatterns?, preferPatterns? }).`,
  ].join('\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      editedPostText: {
        type: Type.STRING,
        nullable: true,
        description: 'Full corrected channel post text, or null if general feedback with no target post.',
      },
      editSummary: {
        type: Type.STRING,
        description: 'Concise internal log summary of what was edited (never sent to admin).',
      },
      rules: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            header: { type: Type.STRING },
            description: { type: Type.STRING },
            content: { type: Type.STRING },
            scope: { type: Type.STRING },
            stages: { type: Type.ARRAY, items: { type: Type.STRING } },
            avoidPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
            preferPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['header', 'description', 'content', 'scope', 'stages'],
        },
      },
    },
    required: ['editedPostText', 'editSummary', 'rules'],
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
    return JSON.parse((response.text ?? '{}').trim()) as {
      editedPostText?: string | null;
      editSummary?: string;
      rules?: NewReinforcementRuleInput[];
    };
  });

  if (!result.ok || !result.value) {
    return {
      ok: false,
      editedPostText: null,
      editSummary: '',
      rules: [],
      aiWarning: result.status,
      error: result.error,
    };
  }

  const parsed = result.value;
  let editedPostText: string | null = null;
  if (
    !isGeneral &&
    typeof parsed.editedPostText === 'string' &&
    parsed.editedPostText.trim().length > 0
  ) {
    editedPostText = applyBottomWatermark(parsed.editedPostText.trim(), handle);
  }

  const rules = Array.isArray(parsed.rules)
    ? parsed.rules
        .filter((r) => r && typeof r.header === 'string' && typeof r.content === 'string')
        .map((r) => ({
          header: r.header.trim(),
          description: (r.description || r.header).trim(),
          content: r.content.trim(),
          scope: normalizeScope(r.scope),
          stages: normalizeStages(r.stages),
          ...(normalizeStringList(r.avoidPatterns) ? { avoidPatterns: normalizeStringList(r.avoidPatterns) } : {}),
          ...(normalizeStringList(r.preferPatterns) ? { preferPatterns: normalizeStringList(r.preferPatterns) } : {}),
          highlightedQuote: params.highlightedQuote ?? null,
        }))
    : [];

  return {
    ok: true,
    editedPostText,
    editSummary: typeof parsed.editSummary === 'string' ? parsed.editSummary.trim() : '',
    rules,
    aiWarning: result.status,
  };
}
