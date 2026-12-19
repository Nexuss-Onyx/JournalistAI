import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildFinalJournalistSystemInstruction,
  detectUnexpectedScriptChars,
  normalizeWatermarkHandle,
  sanitizeProcessedAmharic,
  type UnexpectedScriptWarning,
} from './prompts.js';
import type { PolisherMode } from './consistencyAgent.js';
import {
  applyDeterministicCoherenceFixes,
  runCoherenceAuditAgent,
} from './coherenceAgent.js';

export type JournalistArchetype =
  | 'breaking_short'
  | 'summary_headline'
  | 'update_transfer'
  | 'bullet_list'
  | 'tactical_analysis'
  | 'milestone_emoji'
  | 'match_report'
  | 'quote_spotlight';

export interface FinalJournalistResult {
  ok: boolean;
  polishedText: string;
  archetype: JournalistArchetype;
  editSummary: string;
  usedFallback?: boolean;
  scriptWarning?: UnexpectedScriptWarning;
  aiWarning?: GeminiPoolStatus;
  error?: string;
}

const VALID_ARCHETYPES = new Set<JournalistArchetype>([
  'breaking_short',
  'summary_headline',
  'update_transfer',
  'bullet_list',
  'tactical_analysis',
  'milestone_emoji',
  'match_report',
  'quote_spotlight',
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

function normalizeArchetype(raw: unknown): JournalistArchetype {
  if (typeof raw === 'string' && VALID_ARCHETYPES.has(raw as JournalistArchetype)) {
    return raw as JournalistArchetype;
  }
  return 'summary_headline';
}

/**
 * Safe deterministic spacing & watermark formatter used when Gemini keys are missing or paused.
 * Preserves 100% of sentences and meaning while breaking dense walls into scannable paragraphs
 * and appending the bottom double watermark.
 */
export function formatDeterministicHumanPost(
  rawAmharic: string,
  watermarkHandle = '@united_editor'
): string {
  const cleaned = applyDeterministicCoherenceFixes(rawAmharic);
  if (!cleaned) return '';

  const paragraphs = cleaned.split(/\n{2,}/);
  const paced: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    // Preserve multi-line bullet blocks cleanly
    const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
    const looksLikeBulletGroup = lines.some((l) => /^[-•◍*]\s+/.test(l));
    if (looksLikeBulletGroup) {
      paced.push(lines.join('\n'));
      continue;
    }

    // Break dense 3+ sentence blocks into readable 1-2 sentence Telegram beats
    const joined = lines.join(' ');
    const sentences = joined
      .split(/(?<=[።!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length <= 2) {
      paced.push(joined);
    } else {
      for (let i = 0; i < sentences.length; i += 2) {
        const chunk = sentences.slice(i, i + 2).join(' ');
        if (chunk) paced.push(chunk);
      }
    }
  }

  return applyBottomWatermark(paced.join('\n\n'), watermarkHandle);
}

export async function runFinalJournalistAgent(params: {
  pool: GeminiKeyPool;
  amharicText: string;
  sourceText?: string;
  instruction?: string;
  watermarkHandle?: string;
  polisherMode?: PolisherMode;
  polisherDirective?: string;
  skipCoherenceAudit?: boolean;
}): Promise<FinalJournalistResult> {
  const inputAmharic = sanitizeProcessedAmharic(params.amharicText || '');
  const sourceText = (params.sourceText || '').trim();
  const handle = normalizeWatermarkHandle(params.watermarkHandle);

  if (!inputAmharic && !sourceText) {
    return {
      ok: false,
      polishedText: '',
      archetype: 'summary_headline',
      editSummary: 'Post text is empty.',
      error: 'Amharic or source post text is required.',
    };
  }

  const fallbackText = inputAmharic || sourceText;

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    const fallbackPolished = formatDeterministicHumanPost(fallbackText, handle);
    const scriptCheck = detectUnexpectedScriptChars(fallbackPolished);
    return {
      ok: true,
      polishedText: fallbackPolished,
      archetype: 'summary_headline',
      editSummary: params.pool.isPaused()
        ? `Formatted with clean paragraph pacing and ${handle} watermark while AI operations are paused.`
        : `Formatted with clean paragraph pacing and ${handle} watermark.`,
      usedFallback: true,
      ...(scriptCheck.hasWarning ? { scriptWarning: scriptCheck } : {}),
      aiWarning: params.pool.getStatus(),
    };
  }

  const systemInstruction = buildFinalJournalistSystemInstruction(handle);
  const userPrompt = [
    'ISOLATED FINAL JOURNALIST STAGE — Transform this AI Amharic draft into a polished human Telegram football post:',
    'Strict Rules:',
    '1. Preserve 100% of facts, numbers, player/coach/club/journalist names, direct quotes, and exact meaning—ZERO invented facts and ZERO omitted clauses.',
    '2. Choose the best Telegram archetype for this story (breaking_short, summary_headline, update_transfer, bullet_list, tactical_analysis, milestone_emoji, match_report, or quote_spotlight).',
    '3. Apply clean Enter / blank-line (\\n\\n) spacing between distinct beats or bullet points so it reads effortlessly on Telegram mobile.',
    '4. Use double exclamation (!!) minimally (max 1-2 places on headline or closer). NEVER add `#NEW`, `#UPDATE`, or `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ` as polish templates or archetype patterns — only preserve a rare tag if the original source text itself explicitly contains it. Vary clean list bullets (•, —, ▪, ▸, 🔹, -, 1., or single ◍ — NEVER ◍◍). Give flat short posts natural life & 1-2 restrained emojis without inventing facts, never laugh at Manchester United, and NEVER use እነሆ, ማንኩኒያኖቹ (always ማንቹሪያኖቹ), or አብሮ-ባለቤት (always ተባባሪ ባለቤት).',
    '5. Strip any old foreign channel handles at the bottom and finish cleanly with a blank line + double watermark.',
    params.polisherMode && params.polisherMode !== 'standard' && params.polisherMode !== 'none'
      ? `UPSTREAM CONSISTENCY AGENT DIRECTIVE (Mode: ${params.polisherMode}):\n${
          params.polisherDirective?.trim() ||
          (params.polisherMode === 'confirm_short'
            ? '2nd independent source confirms an already-posted story. Output an ultra-short confirmation (e.g., "...ም አረጋግጦታል !!") instead of repeating the full background.'
            : params.polisherMode === 'confirm_with_new_detail'
              ? '2nd source confirms core story and adds new detail. Briefly confirm and highlight only the new statement/detail.'
              : 'Coherent follow-up part of an ongoing coach speech or story thread.')
        }`
      : null,
    params.instruction?.trim()
      ? `Editor style preference:\n${params.instruction.trim()}`
      : null,
    `AI-translated Amharic input:\n${inputAmharic || '(not yet translated — draft carefully in natural human Amharic from source below)'}`,
    sourceText && sourceText !== inputAmharic
      ? `Reference source text (strictly for fact & meaning verification—do NOT revert output back into foreign language):\n${sourceText}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      postArchetype: {
        type: Type.STRING,
        description:
          'One of: breaking_short, summary_headline, update_transfer, bullet_list, tactical_analysis, milestone_emoji, match_report, quote_spotlight.',
      },
      polishedText: {
        type: Type.STRING,
        description:
          `Complete, natural human Amharic Telegram post with \\n\\n spacing, preserved meaning, minimal formatting, and stacked ${handle} watermark at bottom.`,
      },
      editSummary: {
        type: Type.STRING,
        description: 'Brief 1-sentence summary of the formatting and humanization applied.',
      },
    },
    required: ['postArchetype', 'polishedText', 'editSummary'],
  };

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
      postArchetype?: string;
      polishedText?: string;
      editSummary?: string;
    };

    const rawPolished = typeof parsed.polishedText === 'string' ? parsed.polishedText.trim() : '';
    if (!rawPolished) {
      throw new Error('Final journalist agent returned empty text.');
    }

    const polishedText = applyBottomWatermark(rawPolished, handle);
    if (!polishedText) {
      throw new Error('Polished post became empty after sanitization.');
    }

    return {
      polishedText,
      archetype: normalizeArchetype(parsed.postArchetype),
      editSummary:
        typeof parsed.editSummary === 'string' && parsed.editSummary.trim()
          ? parsed.editSummary.trim()
          : `Polished into human Telegram format for ${handle}.`,
    };
  });

  if (!result.ok || !result.value) {
    const fallbackPolished = formatDeterministicHumanPost(fallbackText, handle);
    const scriptCheck = detectUnexpectedScriptChars(fallbackPolished);
    return {
      ok: true,
      polishedText: fallbackPolished,
      archetype: 'summary_headline',
      editSummary: `Applied clean Telegram spacing & ${handle} watermark (AI unavailable).`,
      usedFallback: true,
      ...(scriptCheck.hasWarning ? { scriptWarning: scriptCheck } : {}),
      aiWarning: result.status,
    };
  }

  if (params.skipCoherenceAudit) {
    const safePolished =
      applyDeterministicCoherenceFixes(result.value.polishedText, {
        preserveFormatting: true,
        watermarkHandle: handle,
      }) || result.value.polishedText;
    const scriptCheck = detectUnexpectedScriptChars(safePolished);
    return {
      ok: true,
      polishedText: safePolished,
      archetype: result.value.archetype,
      editSummary: result.value.editSummary,
      usedFallback: false,
      ...(scriptCheck.hasWarning ? { scriptWarning: scriptCheck } : {}),
      aiWarning: result.status,
    };
  }

  const audited = await runCoherenceAuditAgent({
    pool: params.pool,
    amharicText: result.value.polishedText,
    sourceText,
    preserveFormatting: true,
    watermarkHandle: handle,
  });

  let finalPolishedText =
    audited.ok && audited.auditedAmharic ? audited.auditedAmharic : result.value.polishedText;
  let editSummary =
    audited.issuesFixed.length > 0
      ? `${result.value.editSummary} (Coherence audit: ${audited.auditSummary})`
      : result.value.editSummary;

  // Non-blocking warning check for letters outside English (ASCII Latin) and Amharic (Ethiopic).
  // If unexpected script letters remain, perform ONE warning resend to clean them up without blocking.
  let scriptCheck = detectUnexpectedScriptChars(finalPolishedText);
  if (scriptCheck.hasWarning && params.pool.hasKeys() && !params.pool.isPaused()) {
    const resendPrompt = [
      `WARNING — NON-ENGLISH / NON-AMHARIC SCRIPT DETECTED: ${scriptCheck.message}`,
      'Rewrite the post below so every word uses ONLY natural Amharic (Ethiopic) or standard English ASCII letters (acronyms like INEOS, VAR, U18, xT are allowed).',
      'Preserve 100% of facts, spacing, quotes, and stacked bottom watermark. Do NOT add auto-hashtags.',
      `Current post:\n${finalPolishedText}`,
      sourceText ? `Original source reference:\n${sourceText}` : null,
    ]
      .filter(Boolean)
      .join('\n\n');

    const resendResult = await params.pool.executeWithFallback(
      async (apiKey, _keyIndex, reportUsage) => {
        const ai = createAiClient(apiKey);
        const resendResponse = await ai.models.generateContent({
          model: params.pool.getModel(),
          contents: resendPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
          },
        });
        reportUsage({ tokens: resendResponse.usageMetadata?.totalTokenCount ?? 0 });
        const parsed = JSON.parse((resendResponse.text ?? '{}').trim()) as {
          polishedText?: string;
        };
        const rawResent =
          typeof parsed.polishedText === 'string' ? parsed.polishedText.trim() : '';
        if (!rawResent) {
          throw new Error('Warning resend returned empty text.');
        }
        return applyDeterministicCoherenceFixes(rawResent, {
          preserveFormatting: true,
          watermarkHandle: handle,
        });
      }
    );

    if (resendResult.ok && resendResult.value) {
      finalPolishedText = resendResult.value;
      const recheck = detectUnexpectedScriptChars(finalPolishedText);
      editSummary = recheck.hasWarning
        ? `${editSummary} (Script warning resend ran; ${recheck.unexpectedCount} non-EN/AM letter(s) remain)`
        : `${editSummary} (Script warning resend cleaned non-EN/AM letters)`;
      scriptCheck = recheck;
    }
  }

  return {
    ok: true,
    polishedText: finalPolishedText,
    archetype: result.value.archetype,
    editSummary,
    usedFallback: false,
    ...(scriptCheck.hasWarning ? { scriptWarning: scriptCheck } : {}),
    aiWarning: audited.aiWarning ?? result.status,
  };
}
