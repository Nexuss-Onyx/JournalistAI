import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isThinkingUnsupportedError,
  type GeminiKeyPool,
  type GeminiPoolStatus,
} from './geminiKeyPool.js';
import {
  applyBottomWatermark,
  buildCoherenceAuditorSystemInstruction,
  normalizeWatermarkHandle,
  sanitizeProcessedAmharic,
} from './prompts.js';

export interface CoherenceAuditResult {
  ok: boolean;
  auditedAmharic: string;
  issuesFixed: string[];
  auditSummary: string;
  usedFallback?: boolean;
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

/**
 * Deterministic word-level grammar, spelling, archaic connector, and calque safety net.
 * Runs both as offline fallback when Gemini keys are unavailable/paused AND as a final
 * post-pass on AI-audited output so known mistakes never slip through.
 */
export function applyDeterministicCoherenceFixes(
  rawAmharic: string,
  options?: { preserveFormatting?: boolean; watermarkHandle?: string }
): string {
  let fixed = sanitizeProcessedAmharic(rawAmharic);
  if (!fixed) return '';

  fixed = fixed
    // Nicknames & literal hyphenated owner calques
    .replace(/ማንኩኒያኖቹ/g, 'ማንቹሪያኖቹ')
    .replace(/ማንኩኒያን/g, 'ማንቹሪያን')
    .replace(/አብሮ[-\s]ባለቤት/g, 'ተባባሪ ባለቤት')
    // Eliminate archaic connector "እነሆ" as a standalone word
    .replace(/(?<![\u1200-\u137F])እነሆ(?![\u1200-\u137F])[,፣]?\s*/g, 'ይኸው ')
    // Unnatural tactical/sports literal calques
    .replace(/የተከላካዮች\s+አራትዮሽ/g, 'አራቱ ተከላካዮች')
    .replace(/በክፉ\s+ሁኔታ/g, 'በአስከፊ ሁኔታ')
    .replace(/እብድ\s+ካምባክ/g, 'አስገራሚ ካምባክ')
    // Collapse doubled circular bullets
    .replace(/◍{2,}/g, '◍')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (options?.preserveFormatting && options?.watermarkHandle) {
    fixed = applyBottomWatermark(fixed, normalizeWatermarkHandle(options.watermarkHandle));
  }

  return fixed;
}

export async function runCoherenceAuditAgent(params: {
  pool: GeminiKeyPool;
  amharicText: string;
  sourceText?: string;
  englishText?: string;
  preserveFormatting?: boolean;
  watermarkHandle?: string;
}): Promise<CoherenceAuditResult> {
  const preserveFormatting = Boolean(params.preserveFormatting);
  const watermarkHandle = params.watermarkHandle
    ? normalizeWatermarkHandle(params.watermarkHandle)
    : undefined;

  const deterministicBaseline = applyDeterministicCoherenceFixes(params.amharicText || '', {
    preserveFormatting,
    watermarkHandle,
  });

  if (!deterministicBaseline) {
    return {
      ok: false,
      auditedAmharic: '',
      issuesFixed: [],
      auditSummary: 'Amharic draft is empty.',
      error: 'Amharic post text is required for coherence auditing.',
    };
  }

  if (!params.pool.hasKeys() || params.pool.isPaused()) {
    return {
      ok: true,
      auditedAmharic: deterministicBaseline,
      issuesFixed:
        deterministicBaseline !== (params.amharicText || '').trim()
          ? ['Applied deterministic spelling, calque, and connector fixes.']
          : [],
      auditSummary: params.pool.isPaused()
        ? 'Applied deterministic Amharic grammar & coherence checks while AI operations are paused.'
        : 'Applied deterministic Amharic grammar & coherence checks.',
      usedFallback: true,
      aiWarning: params.pool.getStatus(),
    };
  }

  const systemInstruction = buildCoherenceAuditorSystemInstruction(preserveFormatting);
  const cleanSource = (params.sourceText || '').trim();
  const cleanEnglish = (params.englishText || '').trim();

  const userPrompt = [
    'ISOLATED AMHARIC GRAMMAR, COHERENCE & NATURALNESS AUDIT — Inspect EVERY word, expression, connector, and sentence below:',
    'Checklist:',
    '1. Word & Nickname Accuracy: fix broken spellings/nicknames (`ማንኩኒያኖቹ` -> `ማንቹሪያኖቹ`, `አብሮ-ባለቤት` -> `ተባባሪ ባለቤት`, `አሰልቺ`/`ሰልጣኝ` -> `አሰልጣኝ`, `የአሸናፊዎች ውድድር` -> `ቻምፕየንስ ሊግ`), bad verb agreements, and stiff honorific plurals (`ቢያደርጉትም`, `ተናግረዋል`) on singular subjects -> casual singular (`ቢያደርገውም`, `ተናግሯል`).',
    '2. Zero Archaic / Stiff Copy-Paste Calques: remove `እነሆ` completely; rewrite awkward/vague calques (`ለመጀመር ያህል`, `የተከላካዮች አራትዮሽ`, `በክፉ ሁኔታ`, `እብድ ካምባክ`, confusing literal jokes/metaphors like `ነገሩ በራሱ አይሞቅም... መቀመጫ ካልተቃጠለ`) into natural, crystal-clear everyday Ethiopian Amharic. Keep direct 1st/2nd-person voice inside «...» quotes.',
    '3. Give Lifeless Short Posts Natural Expression: if the post reads dry or dead, sharpen it with lively everyday Ethiopian football phrasing and 1-2 fitting emojis—strictly WITHOUT inventing facts, players, or numbers.',
    '4. Strip Auto-Hashtags, Clean Bullets & Flag Nonsense: `#NEW`, `#UPDATE`, and `#ጥሩ_እይታ_ከቻናላችን_ተከታታይ` are NOT normal patterns — strip them unless the source explicitly demands them. Replace any `◍◍` with clean varied bullets (`•`, `—`, `▪`, `▸`, `-`, or single `◍`). If the draft is off-topic politics, sourceless blogger opinion, a stale live-match fragment, or incoherent holiday/engagement fluff (e.g. nonsensical poll questions), explicitly flag it in `auditSummary`.',
    preserveFormatting
      ? `5. Formatting Preservation: Keep clean \\n\\n paragraph breaks, bracketed source credit, and stacked ${watermarkHandle || '@united_editor'} bottom watermark intact.`
      : '5. Line Fidelity: Preserve paragraph/line flow cleanly without adding unnecessary padding or foreign filler.',
    `Amharic draft to audit:\n${deterministicBaseline}`,
    cleanEnglish && cleanEnglish !== deterministicBaseline
      ? `Verified English reference (to clarify vague idioms or double-check true intended meaning):\n${cleanEnglish}`
      : null,
    cleanSource && cleanSource !== deterministicBaseline && cleanSource !== cleanEnglish
      ? `Original source post (verify true intent and strip any ungrounded top hashtags not directly from the source):\n${cleanSource}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      auditedAmharic: {
        type: Type.STRING,
        description:
          'Complete grammatically sound, natural, lively, and coherent everyday Ethiopian Amharic version of the post with zero invented facts.',
      },
      issuesFixed: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description:
          'Brief list of grammar, spelling, archaic connector, calque, hashtag, or coherence issues repaired (empty if already spotless).',
      },
      auditSummary: {
        type: Type.STRING,
        description: 'Brief 1-sentence summary of what the coherence audit fixed or verified.',
      },
    },
    required: ['auditedAmharic', 'issuesFixed', 'auditSummary'],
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
      auditedAmharic?: string;
      issuesFixed?: unknown;
      auditSummary?: string;
    };

    const rawAudited =
      typeof parsed.auditedAmharic === 'string' ? parsed.auditedAmharic.trim() : '';
    if (!rawAudited) {
      throw new Error('Coherence auditor returned empty Amharic text.');
    }

    const auditedAmharic = applyDeterministicCoherenceFixes(rawAudited, {
      preserveFormatting,
      watermarkHandle,
    });
    if (!auditedAmharic) {
      throw new Error('Audited Amharic text became empty after safety normalization.');
    }

    const issuesFixed = Array.isArray(parsed.issuesFixed)
      ? parsed.issuesFixed.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0
        )
      : [];

    return {
      auditedAmharic,
      issuesFixed,
      auditSummary:
        typeof parsed.auditSummary === 'string' && parsed.auditSummary.trim()
          ? parsed.auditSummary.trim()
          : 'Verified word-level Amharic grammar, expression, and coherence.',
    };
  });

  if (!result.ok || !result.value) {
    return {
      ok: true,
      auditedAmharic: deterministicBaseline,
      issuesFixed:
        deterministicBaseline !== (params.amharicText || '').trim()
          ? ['Applied deterministic spelling, calque, and connector fixes.']
          : [],
      auditSummary: 'Applied deterministic Amharic grammar & coherence safety net (AI unavailable).',
      usedFallback: true,
      aiWarning: result.status,
    };
  }

  return {
    ok: true,
    auditedAmharic: result.value.auditedAmharic,
    issuesFixed: result.value.issuesFixed,
    auditSummary: result.value.auditSummary,
    usedFallback: false,
    aiWarning: result.status,
  };
}
