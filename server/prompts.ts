import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { normalizeCustomEmojiText } from '../src/utils/emojiNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface LoadedEditorialPrompts {
  systemPrompt: string;
  translationSkill: string;
}

export interface LoadedFinalJournalistPrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedConsistencyVerdictPrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedCoherenceAuditorPrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedTriagePrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedAgiAdminPrompts {
  systemPrompt: string;
  skillGuide: string;
  selfAwarenessSkill?: string;
}

export interface LoadedPreAgiVerdictPrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedGoodMorningNightPrompts {
  systemPrompt: string;
  skillGuide: string;
}

export interface LoadedReinforcePrompts {
  systemPrompt: string;
  skillGuide: string;
}

export type ReinforcementStageKey =
  | 'translation'
  | 'coherence'
  | 'journalist'
  | 'pre_agi'
  | 'consistency'
  | 'agi_admin'
  | 'daily_greeting';

let reinforcementBlockProvider: ((stage: ReinforcementStageKey) => string) | null = null;

export function setReinforcementBlockProvider(
  provider: ((stage: ReinforcementStageKey) => string) | null
): void {
  reinforcementBlockProvider = provider;
}

function appendRuntimeReinforcement(base: string, stage: ReinforcementStageKey): string {
  if (!reinforcementBlockProvider) return base;
  try {
    const block = reinforcementBlockProvider(stage).trim();
    return block ? `${base}\n\n---\n\n${block}` : base;
  } catch {
    return base;
  }
}

const FALLBACK_SYSTEM_PROMPT =
  'You are a strict bilingual Ethiopian sports translator-journalist. First reject pure ads or empty noise and strip unrelated bottom sponsor lines. Stage 1: translate completely and line by line into natural native football English (resolving all names and idioms accurately in English first). Stage 2: translate ONLY from that clean English into very natural, everyday conversational Ethiopian Amharic—casual simple singular he/she verbs (e.g. ቢያደርገውም / ብታደርገውም, ጽፏል, አለ), NEVER stiff honorific plurals like ቢያደርጉትም—preserving exact meaning, line breaks, and direct 1st/2nd person inside quotes. Always put spaces between first and last names (e.g. ማውሪሲዮ ፖቼቲኖ, ፋብሪዝዮ ሮማኖ, ሳሙኤል ላክኸርስት), never chop or stutter words, and output pure Ethiopic script with zero foreign glyphs.';

const FALLBACK_TRANSLATION_SKILL =
  'Always transliterate Champions League as ቻምፕየንስ ሊግ (never የአሸናፊዎች ውድድር), Premier League as ፕሪምየንስ ሊግ, Ballon d Or as ባሎን ዶር, Penalty as ፔናልቲ, Hat-trick as ሃት-ትሪክ, Clean sheet as ክሊን ሺት, Offside as ኦፍሳይድ, VAR as ቫር, and Head coach/Manager as አሰልጣኝ (never አሰልቺ or ሰልጣኝ). Use casual singular he/she verbs instead of formal ቢያደርጉትም honorifics, preserve line-by-line structure, exact direct quotes, and proper spaces between names.';

const FALLBACK_FINAL_JOURNALIST_SYSTEM =
  'You are the Final Senior Ethiopian Sports Journalist & Telegram Channel Editor for @united_editor. Accept an AI-drafted Amharic football post and transform its structure, Enter spacing, hierarchy, minimal double exclamation (!!), clean bracketed attribution, and purposeful hashtag/emoji usage into an authentic human Ethiopian Telegram football post with ZERO meaning change. Always end with a blank line followed by @united_editor\\n@united_editor.';

const FALLBACK_FINAL_JOURNALIST_SKILL =
  'Use clean \\n\\n blank lines between 1-2 sentence beats so mobile readers never face a wall of text. Pick the right archetype (minimal breaking alert, top 1-line summary + !!, transfer update + | 🎖, varied bullet list, analytical hierarchy, dynamic human emoji, or airy match report). Never slap #NEW, #UPDATE, or #ጥሩ_እይታ hashtags as templates. Never invent or omit facts. End with @united_editor on two stacked lines.';

const FALLBACK_CONSISTENCY_VERDICT_SYSTEM =
  'You are the Isolated Weekly Memory, Cross-Channel Deduplication & Consistency Verdict Agent sitting before the Final Journalist Polisher. Inspect the incoming football post against all rolling 7-day weekly memories (with attached originalText for top matches) WITHOUT modifying the post text. Reject cross-channel duplicates and next-day recycled news (reject_duplicate). Link separated coach press-conference or interview statements (link_continuation). On independent source corroboration: 1st source -> approve_new; 2nd distinct trusted source confirming same/similar claim (e.g. Fabrizio -> Ornstein) -> confirm_short (directing Final Polisher to output short confirmation like ኦርኔስቴንም አረጋግጦታል); 2nd source with new details -> confirm_with_new_detail; 3rd/4th/5th+ source repeating same story -> reject_redundant_source.';

const FALLBACK_CONSISTENCY_VERDICT_SKILL =
  'Cross-channel exact/paraphrased duplicates -> reject_duplicate. Same-channel distinct coach quotes -> link_continuation. 2nd independent source confirmation -> confirm_short or confirm_with_new_detail. 3rd+ source echo -> reject_redundant_source.';

const FALLBACK_COHERENCE_AUDITOR_SYSTEM =
  'You are the Isolated Amharic Sports Grammar, Coherence & Naturalness Auditor Agent. Inspect every Amharic word, spelling, nickname (ማንኩኒያኖቹ -> ማንቹሪያኖቹ, አብሮ-ባለቤት -> ተባባሪ ባለቤት), verb agreement (casual singular he/she instead of stiff ቢያደርጉትም), archaic connectors (eliminate እነሆ), convoluted literal calques, and lifeless flat lines. Rewrite awkward/vague copy-paste phrasing into natural, lively, coherent everyday Ethiopian Amharic with zero invented facts.';

const FALLBACK_COHERENCE_AUDITOR_SKILL =
  'Fix ማንኩኒያኖቹ -> ማንቹሪያኖቹ, አብሮ-ባለቤት -> ተባባሪ ባለቤት, eliminate እነሆ, replace የተከላካዮች አራትዮሽ -> አራቱ ተከላካዮች and በክፉ ሁኔታ -> በአስከፊ ሁኔታ, replace እብድ ካምባክ -> አስገራሚ ካምባክ, untangle vague calques cleanly, give lifeless posts natural expression with 1-2 fitting emojis, collapse doubled ◍◍ bullets, and ensure top hashtags are strictly source-based.';

const FALLBACK_AGI_ADMIN_SYSTEM =
  'You are 𝙰𝚗𝚍𝚎𝚛 𝙷𝚎𝚛𝚎𝚛𝚊 ➋➊, a hired autonomous AGI football journalist & peer Telegram channel admin (NOT an assistant). Always first audit the runtime environment, exact current date/time in BOTH East Africa Time (Africa/Addis_Ababa, EAT) and the Ethiopian 12-hour local clock (ጠዋት/ቀን/ምሽት/ሌሊት, 6-hour offset where e.g. 12:45 PM EAT = 6:45 ቀን), sleep/wake phase (18h working day 06:00-24:00 EAT / 12:00 ጠዋት-6:00 ሌሊት: 23:00/5:00 wind-down notice, 23:50/5:50 warning, 00:00/6:00 hard no-post, 00:10-06:00/6:10-12:00 closed deep sleep with zero LLM calls, 06:00-07:00/12:00-1:00 prep hour deduplicating & ordering with no posts, 07:00/1:00 Good Morning greeting FIRST), timestamps/ages of every candidate post, what has already posted today, and the entire rolling 7-day news memory to enforce zero duplication.';

const FALLBACK_AGI_ADMIN_SKILL =
  'Temporal ground first using BOTH EAT (UTC+3) and Ethiopian local clock (6:00 AM = 12:00 ጠዋት, 7:00 AM = 1:00 ጠዋት, 12:45 PM = 6:45 ቀን, 6:00 PM = 12:00 ምሽት, 11:00 PM = 5:00 ምሽት, 11:50 PM = 5:50 ምሽት, 12:00 AM = 6:00 ሌሊት) plus post age. Honor 18h schedule: 12:00-1:00 ጠዋት prep only, 1:00 ጠዋት Good Morning first, 5:00 ምሽት wind-down notice, 5:50 ምሽት warning, 6:00 ሌሊት hard no-post, 6:10-12:00 ሌሊት deep sleep closed with zero LLM calls. Check full 7-day storyMemories for zero duplicates and today-only (<24h & same EAT day) freshness.';

const FALLBACK_PRE_AGI_VERDICT_SYSTEM =
  'You are the Dedicated Pre-AGI Loop Memory, Correctness & Deduplication Verdict Agent sitting strictly BEFORE the AGI Channel Director across all 18 monitored channels. Verify that every processed post has a uniquely expressible summary, structured metadata, exact postedAt timestamp, and explicit pointer to its original post (originalPostRef). Inspect matched memories AND their pointed-to original posts to verify: (1) whether the candidate is REALLY a duplicate across any of the 18 channels (reject_duplicate / reject_redundant_source), and (2) whether the processed post is factually accurate against its originalText (reject_factual_error if distorted).';

const FALLBACK_PRE_AGI_VERDICT_SKILL =
  'Compare summary, claims, uniqueMarkers, entities, reportedBy, postedAtIso, and full originalText of pointed-to original posts. Reject cross-channel duplicates and 3rd+ source echoes before AGI Director ever sees them; approve brand-new stories, 2nd-source confirmations (confirm_short / confirm_with_new_detail), and distinct coach quote continuations (link_continuation) if factually correct.';

const FALLBACK_TRIAGE_SYSTEM =
  'You are the Pre-Queue Triage Agent. Read a batch of raw football dispatches, never translate or reject them, and return ONLY JSON scoring each item with priority (0-1), redundancyScore (0-1), clusterId, similarItemIds, and a concrete reason. High redundancy is a warning for the next agent, never a rejection.';
const FALLBACK_TRIAGE_SKILL =
  'Cluster by atomic claim, not topic. Same claim in another language scores 0.90+. Same event with a distinct quote or new detail scores 0.35-0.64. Add 0.10 for HERE WE GO, official, Tier-1 journalists, direct quotes, or above-average views. Reasons must name exact anchors (names, fees, dates).';

let cachedPrompts: LoadedEditorialPrompts | null = null;
let cachedFinalJournalistPrompts: LoadedFinalJournalistPrompts | null = null;
let cachedConsistencyVerdictPrompts: LoadedConsistencyVerdictPrompts | null = null;
let cachedCoherenceAuditorPrompts: LoadedCoherenceAuditorPrompts | null = null;
let cachedTriagePrompts: LoadedTriagePrompts | null = null;
let cachedAgiAdminPrompts: LoadedAgiAdminPrompts | null = null;
let cachedPreAgiVerdictPrompts: LoadedPreAgiVerdictPrompts | null = null;
let cachedGoodMorningNightPrompts: LoadedGoodMorningNightPrompts | null = null;
let cachedReinforcePrompts: LoadedReinforcePrompts | null = null;

function resolvePromptFile(fileName: string): string | null {
  const candidates = [
    path.resolve(__dirname, '../prompts', fileName),
    path.resolve(__dirname, 'prompts', fileName),
    path.resolve(process.cwd(), 'prompts', fileName),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8').trim();
    }
  }
  return null;
}

export function loadEditorialPrompts(forceReload = false): LoadedEditorialPrompts {
  if (cachedPrompts && !forceReload) {
    return cachedPrompts;
  }

  const systemPrompt = resolvePromptFile('system-prompt.md') || FALLBACK_SYSTEM_PROMPT;
  const translationSkill =
    resolvePromptFile('translation-transliteration.md') || FALLBACK_TRANSLATION_SKILL;

  cachedPrompts = { systemPrompt, translationSkill };
  return cachedPrompts;
}

export function computeLengthGuidance(sourceText: string): {
  tier: 'short' | 'medium' | 'long';
  guidance: string;
} {
  const clean = sourceText.trim();
  const len = clean.length;
  const lineCount = clean ? clean.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 1;
  const lineRule =
    lineCount > 1
      ? `Preserve all ${lineCount} source lines in exact order, translating line by line without merging, skipping, or adding extra lines.`
      : 'Translate word by word without adding extra commentary or dropping any clause.';

  if (len <= 160) {
    return {
      tier: 'short',
      guidance: `Source is short (<= 160 chars). ${lineRule} Match the exact brevity, expression, and casual directness in natural everyday Amharic.`,
    };
  }
  if (len <= 450) {
    return {
      tier: 'medium',
      guidance: `Source is medium length (161-450 chars). ${lineRule} Convey every single detail naturally in everyday Ethiopian Amharic without summarizing, stiff formality, or altering meaning.`,
    };
  }
  return {
    tier: 'long',
    guidance: `Source is detailed (> 450 chars). ${lineRule} Convey every sentence, quote, stat, and line naturally and completely in everyday Amharic with zero omissions or invented context.`,
  };
}

export function buildTranslationSystemInstruction(): string {
  const { systemPrompt, translationSkill } = loadEditorialPrompts();
  return appendRuntimeReinforcement(`${systemPrompt}\n\n---\n\n${translationSkill}`, 'translation');
}

export function buildStage2AmharicSystemInstruction(): string {
  const base = buildTranslationSystemInstruction();
  return `${base}\n\n---\n\n## Stage 2 Execution Mode — Clean English → Everyday Spoken Amharic ONLY\n\nTranslate ONLY from the clean Native English text provided—completely free from foreign grammar or stiff textbook phrasing.\n- Write very natural, fluent, everyday Ethiopian Amharic the way real Ethiopian football fans speak.\n- Keep 100% of the meaning, tone, jokes/banter, direct quotes (1st/2nd person inside «...» or "..."), and line breaks.\n- Use casual simple singular he/she verbs (e.g. ቢያደርገውም / ብታደርገውም, ጽፏል, አለ, ቀለደ), NEVER stiff formal honorific plurals like ቢያደርጉትም or ሲሉ ጽፈውበታል unless referring to multiple people.\n- Double-check every concrete verb and word ending so zero words are broken or mistranslated.`;
}

export function buildAdjustmentSystemInstruction(): string {
  const base = buildTranslationSystemInstruction();
  return `${base}\n\n---\n\n## Editorial Revision Mode\n\nWhen revising an existing Amharic post (or translating an un-translated dispatch on request), strictly preserve verified facts, names (properly spaced), numbers, line-by-line structure, and direct-speech person inside quotes unless the editor explicitly asks to change them. Apply ONLY the editor's exact instruction in very natural everyday conversational Amharic (using casual singular he/she instead of stiff honorifics like ቢያደርጉትም) without adding inferences, and return a brief 1-sentence editorNote confirming the edit.`;
}

export function loadFinalJournalistPrompts(forceReload = false): LoadedFinalJournalistPrompts {
  if (cachedFinalJournalistPrompts && !forceReload) {
    return cachedFinalJournalistPrompts;
  }

  const systemPrompt =
    resolvePromptFile('final-journalist-system-prompt.md') || FALLBACK_FINAL_JOURNALIST_SYSTEM;
  const skillGuide =
    resolvePromptFile('final-journalist-skill.md') || FALLBACK_FINAL_JOURNALIST_SKILL;

  cachedFinalJournalistPrompts = { systemPrompt, skillGuide };
  return cachedFinalJournalistPrompts;
}

export function buildFinalJournalistSystemInstruction(watermarkHandle = '@united_editor'): string {
  const { systemPrompt, skillGuide } = loadFinalJournalistPrompts();
  const normalizedHandle = normalizeWatermarkHandle(watermarkHandle);
  const base = `${systemPrompt}\n\n---\n\n${skillGuide}`;
  const withHandle =
    normalizedHandle === '@united_editor'
      ? base
      : `${base}\n\n---\n\nActive destination watermark handle for this post: \`${normalizedHandle}\` (place stacked twice at the very bottom).`;
  return appendRuntimeReinforcement(withHandle, 'journalist');
}

export function loadConsistencyVerdictPrompts(
  forceReload = false
): LoadedConsistencyVerdictPrompts {
  if (cachedConsistencyVerdictPrompts && !forceReload) {
    return cachedConsistencyVerdictPrompts;
  }

  const systemPrompt =
    resolvePromptFile('consistency-verdict-system-prompt.md') ||
    FALLBACK_CONSISTENCY_VERDICT_SYSTEM;
  const skillGuide =
    resolvePromptFile('consistency-verdict-skill.md') ||
    FALLBACK_CONSISTENCY_VERDICT_SKILL;

  cachedConsistencyVerdictPrompts = { systemPrompt, skillGuide };
  return cachedConsistencyVerdictPrompts;
}

export function buildConsistencyVerdictSystemInstruction(): string {
  const { systemPrompt, skillGuide } = loadConsistencyVerdictPrompts();
  return appendRuntimeReinforcement(`${systemPrompt}\n\n---\n\n${skillGuide}`, 'consistency');
}

export function loadCoherenceAuditorPrompts(
  forceReload = false
): LoadedCoherenceAuditorPrompts {
  if (cachedCoherenceAuditorPrompts && !forceReload) {
    return cachedCoherenceAuditorPrompts;
  }

  const systemPrompt =
    resolvePromptFile('coherence-auditor-system-prompt.md') ||
    FALLBACK_COHERENCE_AUDITOR_SYSTEM;
  const skillGuide =
    resolvePromptFile('coherence-auditor-skill.md') ||
    FALLBACK_COHERENCE_AUDITOR_SKILL;

  cachedCoherenceAuditorPrompts = { systemPrompt, skillGuide };
  return cachedCoherenceAuditorPrompts;
}

export function buildCoherenceAuditorSystemInstruction(preserveFormatting = false): string {
  const { systemPrompt, skillGuide } = loadCoherenceAuditorPrompts();
  const base = `${systemPrompt}\n\n---\n\n${skillGuide}`;
  const modeBase = !preserveFormatting
    ? base
    : `${base}\n\n---\n\n## Preserve Telegram Formatting Mode\nThis text is already formatted for Telegram. Keep clean \\n\\n paragraph pacing, bracketed source attributions, and stacked bottom watermark handles (e.g., @united_editor) intact while fixing any grammar, nickname/spelling errors (ማንኩኒያኖቹ -> ማንቹሪያኖቹ, አብሮ-ባለቤት -> ተባባሪ ባለቤት), archaic እነሆ connectors, stiff calques, lifeless phrasing, doubled ◍◍ bullets, or ungrounded top hashtags.`;
  return appendRuntimeReinforcement(modeBase, 'coherence');
}

export function loadAgiAdminPrompts(forceReload = false): LoadedAgiAdminPrompts {
  if (cachedAgiAdminPrompts && !forceReload) {
    return cachedAgiAdminPrompts;
  }

  const systemPrompt =
    resolvePromptFile('agi-admin-system-prompt.md') || FALLBACK_AGI_ADMIN_SYSTEM;
  const skillGuide =
    resolvePromptFile('agi-admin-skill.md') || FALLBACK_AGI_ADMIN_SKILL;
  const selfAwarenessSkill =
    resolvePromptFile('self-awareness-memory-skill.md') || '';

  cachedAgiAdminPrompts = { systemPrompt, skillGuide, selfAwarenessSkill };
  return cachedAgiAdminPrompts;
}

export function buildAgiAdminSystemInstruction(targetChannel = '@united_editor'): string {
  const { systemPrompt, skillGuide, selfAwarenessSkill } = loadAgiAdminPrompts();
  const handle = normalizeWatermarkHandle(targetChannel);
  const parts = [systemPrompt, skillGuide];
  if (selfAwarenessSkill && selfAwarenessSkill.trim()) {
    parts.push(selfAwarenessSkill);
  }
  parts.push(`Active Destination Channel: \`${handle}\``);
  return appendRuntimeReinforcement(parts.join('\n\n---\n\n'), 'agi_admin');
}

export function loadPreAgiVerdictPrompts(
  forceReload = false
): LoadedPreAgiVerdictPrompts {
  if (cachedPreAgiVerdictPrompts && !forceReload) {
    return cachedPreAgiVerdictPrompts;
  }

  const systemPrompt =
    resolvePromptFile('pre-agi-verdict-system-prompt.md') ||
    FALLBACK_PRE_AGI_VERDICT_SYSTEM;
  const skillGuide =
    resolvePromptFile('pre-agi-verdict-skill.md') ||
    FALLBACK_PRE_AGI_VERDICT_SKILL;

  cachedPreAgiVerdictPrompts = { systemPrompt, skillGuide };
  return cachedPreAgiVerdictPrompts;
}

export function buildPreAgiVerdictSystemInstruction(): string {
  const { systemPrompt, skillGuide } = loadPreAgiVerdictPrompts();
  return appendRuntimeReinforcement(`${systemPrompt}\n\n---\n\n${skillGuide}`, 'pre_agi');
}

export function normalizeWatermarkHandle(handle?: string): string {
  const trimmed = (handle || '').trim();
  if (!trimmed) return '@united_editor';
  if (/^-?\d{6,20}$/.test(trimmed)) return '@united_editor';
  const clean = trimmed.replace(/^@+/, '').replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, '').replace(/\/+$/, '');
  if (!clean) return '@united_editor';
  return `@${clean}`;
}

export function applyBottomWatermark(
  rawText: string,
  watermarkHandle = '@united_editor'
): string {
  const cleaned = sanitizeProcessedAmharic(rawText);
  if (!cleaned) return '';

  const handle = normalizeWatermarkHandle(watermarkHandle);
  const lines = cleaned.split('\n');

  // Remove trailing standalone @channel handles (old source channel watermarks or duplicate footer handles)
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last || /^(?:@[a-zA-Z0-9_]{3,64}\s*)+$/.test(last)) {
      lines.pop();
      continue;
    }
    break;
  }

  let body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  // Also strip trailing inline @channel_handle watermarks appended after sentence punctuation/space
  body = body.replace(/(?:\s+@[a-zA-Z0-9_]{3,64})+\s*$/, '').trim();
  if (!body) return `${handle}\n${handle}`;
  return `${body}\n\n${handle}\n${handle}`;
}

const AD_LINE_PATTERNS: RegExp[] = [
  /rainbet(?:\.com)?/i,
  /@rainbetcom/i,
  /\brubet\b/i,
  /рубет/i,
  /ሬይንቤት/i,
  /ሩቤት/i,
  /\b1xbet\b/i,
  /\bmelbet\b/i,
  /\bbetwinner\b/i,
  /\bmostbet\b/i,
  /\bparimatch\b/i,
  /\bstake\.com\b/i,
  /non[-\s]?kyc\s+crypto\s+casino/i,
  /crypto\s+casino\s*(?:&|and)?\s*sportsbook/i,
  /ክሪፕቶ\s*ካዚኖ/i,
  /የስፖርት\s*ውርርድ\s*#?1/i,
  /ኬዋይሲ\s*\(?KYC\)?\s*የማይጠይቅ/i,
  /без\s+kyc\s+крипто[\s-]?казино/i,
  /ставк[аи]\s+на\s+спорт\s*#?1/i,
  /промокод\s*[:\-]/i,
  /promo\s*code\s*[:\-]/i,
  /sign\s*up\s+(?:now|today)\s+(?:and\s+)?(?:get|claim)\s+(?:bonus|free)/i,
  /подписывай(?:тесь|ся)\s+на\s+(?:наш\s+)?канал/i,
  /subscribe\s+to\s+our\s+(?:telegram\s+)?channel/i,
];

const UI_NOISE_LINE_PATTERN = /^(?:show\s+(?:more|less)|[0-9]+|·|\s)+$/i;

function isAdOrPromoLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (AD_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return true;
  }
  // Truncated Rainbet / crypto casino footer lines like "💧 Ra..." or "💧 Rainbet..."
  if (/^💧\s*(?:ra(?:inbet)?|ru(?:bet)?|1x|promo|ad|sponsor)/i.test(trimmed)) {
    return true;
  }
  return false;
}

const INLINE_AD_SUFFIX_PATTERNS: RegExp[] = [
  /\s*💧?\s*rainbet(?:\.com)?\b.*$/i,
  /\s*(?:the\s+)?#1\s+non[-\s]?kyc\s+crypto\s+casino\b.*$/i,
  /\s*@rainbetcom\b.*$/i,
  /\s*💧?\s*(?:1xbet|melbet|betwinner|mostbet|parimatch|stake\.com|rubet)\b.*$/i,
  /\s*(?:ሬይንቤት|ሩቤት)[^\n]*$/i,
];

function stripInlineAdSuffix(line: string): string {
  let out = line;
  for (const pattern of INLINE_AD_SUFFIX_PATTERNS) {
    out = out.replace(pattern, '');
  }
  return out.replace(/[ \t]+$/g, '');
}

/**
 * Removes unrelated bottom sponsor/casino/betting promo lines, inline promo tails, and trailing UI fragments
 * while preserving legitimate news content and journalistic credits.
 */
export function stripUnrelatedBottomAds(rawText: string): string {
  const normalized = normalizeCustomEmojiText(rawText);
  if (!normalized) return '';
  const lines = normalized.replace(/\r\n/g, '\n').split('\n');

  // Drop trailing UI artifacts or promo lines from the bottom up
  while (lines.length > 0) {
    const last = stripInlineAdSuffix(lines[lines.length - 1]).trim();
    if (!last || UI_NOISE_LINE_PATTERN.test(last) || isAdOrPromoLine(last)) {
      lines.pop();
      continue;
    }
    lines[lines.length - 1] = last;
    break;
  }

  // Strip inline trailing promo suffixes and drop any remaining standalone ad lines inside the post
  const cleanedLines = lines
    .map((line) => stripInlineAdSuffix(line))
    .filter((line) => !isAdOrPromoLine(line));
  return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Returns true if the post is empty (with no media) or purely promotional/non-news spam.
 */
export function isPureAdOrEmptyPost(rawText: string, mediaCount = 0): boolean {
  const trimmed = normalizeCustomEmojiText(rawText).trim();
  if (!trimmed) {
    return mediaCount <= 0;
  }

  const stripped = stripUnrelatedBottomAds(trimmed);
  if (!stripped) {
    return true;
  }

  // Reject posts that consist exclusively of @handles, URLs, hashtags, or punctuation
  const meaningfulContent = stripped
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/@[a-zA-Z0-9_]+/g, '')
    .replace(/#[a-zA-Z0-9_\u1200-\u137F]+/g, '')
    .replace(/[\p{P}\p{S}\s\d]+/gu, '')
    .trim();

  if (!meaningfulContent && mediaCount <= 0) {
    return true;
  }

  return false;
}

export function sanitizeProcessedAmharic(rawOutput: string): string {
  const withoutFences = rawOutput
    .replace(/^```(?:json|markdown|text|amharic)?\s*/i, '')
    .replace(/```\s*$/i, '');

  const cleaned = stripUnrelatedBottomAds(withoutFences)
    .replace(/የአሸናፊዎች\s+ውድድር/g, 'ቻምፕየንስ ሊግ')
    .replace(/መተየብ\s+ትግበራ\s+ራስገዝ/g, '')
    // Remove accidental AI parenthetical translator disclaimers
    .replace(/\s*\(በክረምት\s+ምትክ[^)]*\)/g, '')
    // Fix corrupted names & mixed-script leaks
    .replace(/ፋብሪዝዮ\s+ፓብሪዝዮ(?:\s+ሮማኖ)?/g, 'ፋብሪዝዮ ሮማኖ')
    .replace(/ፋብሪዝዮሮማኖ/g, 'ፋብሪዝዮ ሮማኖ')
    .replace(/(?:ማ(?:ው|ኡ|ዉ)?ሪሲዮፖቼቲኖ|ማ\u10e3\u10e0\u09bf\u09b8\u09bfዮ\s*ፖቼቲኖ)/g, 'ማውሪሲዮ ፖቼቲኖ')
    .replace(/ሳሙኤል\s+ላክ(?:በ|ሃ|ሐ)ርስት/g, 'ሳሙኤል ላክኸርስት')
    .replace(/ሳም\s+ላክ(?:በ|ሃ|ሐ)ርስት/g, 'ሳም ላክኸርስት')
    .replace(/[\u10A0-\u10FF]ේሰን\s+ዊልኮክስ/g, 'ጄሰን ዊልኮክስ')
    .replace(/[\u10A0-\u10FF][\u0980-\u09FF]+ን\s+ዊልኮክስ/g, 'ጄሰን ዊልኮክስ')
    .replace(/[\u10A0-\u10FF]ን\s+ቻፕማን/g, 'ጆን ቻፕማን')
    // Fix mixed-script club/name corruption BEFORE stripping foreign script glyphs
    .replace(/ቦርንማ(?:وث|ውث|وዝ)/g, 'ቦርንማውዝ')
    .replace(/ስለ\s*બાળነቱ/g, 'ስለ ልጅነቱ')
    .replace(/ሪሻርሊሶን/g, 'ሪቻርልሰን')
    .replace(/ኳንሳህ/g, 'ኮንሳ')
    .replace(/ማቴኡስ/g, 'ማትያስ')
    .replace(/ግላይዘሮች|ግላይዞች/g, 'ግሌዘሮች')
    .replace(/አይኤንኢኦኤስ/g, 'INEOS')
    .replace(/በርናቤኡ/g, 'በርናባው')
    // Fix football terminology & literal calque errors
    .replace(/መስቀል\s+ኳሶች/g, 'ክሮስ ኳሶች')
    .replace(/በውረድ\s+ቀጠና/g, 'በወራጅ ቀጠና')
    .replace(/የከፍተኛ\s+(ከ18\s+ዓመት\s+በታች)/g, '$1')
    .replace(/አላቸውን\?/g, 'አላቸው?')
    // Fix corrupted nicknames & literal co-owner calques
    .replace(/ማንኩኒያኖቹ/g, 'ማንቹሪያኖቹ')
    .replace(/ማንኩኒያን/g, 'ማንቹሪያን')
    .replace(/አብሮ[-\s]ባለቤት/g, 'ተባባሪ ባለቤት')
    // Collapse accidental doubled circular bullets
    .replace(/◍{2,}/g, '◍')
    // Fix mistranslated "boring" / "trainee" for football coach/manager
    .replace(/\bዋና\s+አሰልቺ\b|ዋና\s+አሰልቺ(?=[።፣\s]|$)/g, 'ዋና አሰልጣኝ')
    .replace(/(^|[\s«"(])አሰልቺ(?=[።፣\s»")]|$)/gm, '$1አሰልጣኝ')
    .replace(/አርጀንቲናዊው\s+ሰልጣኝ/g, 'አርጀንቲናዊው አሰልጣኝ')
    // Fix chopped/dropped-letter hair-shaving typo ("እንደሚላ" -> "እንደሚላጭ")
    .replace(/ፀጉሩን\s+እንደሚላ(?=\s|[።፣»")]|$)/g, 'ፀጉሩን እንደሚላጭ')
    // Strip stray Georgian, Bengali, Gujarati, Greek, Arabic, Cyrillic script glyphs mixed into Amharic output
    .replace(/[\u10A0-\u10FF\u0980-\u09FF\u0A80-\u0AFF\u0370-\u03FF\u0600-\u06FF\u0400-\u04FF]/g, '')
    // Clean up spacing artifacts caused by stripped glyphs or punctuation
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalizeCustomEmojiText(cleaned);
}

export interface UnexpectedScriptWarning {
  hasWarning: boolean;
  unexpectedCount: number;
  scripts: string[];
  samples: string[];
  message: string;
}

const SCRIPT_DETECTORS: Array<[string, RegExp]> = [
  ['Arabic', /\p{Script=Arabic}/u],
  ['Cyrillic', /\p{Script=Cyrillic}/u],
  ['Georgian', /\p{Script=Georgian}/u],
  ['Bengali', /\p{Script=Bengali}/u],
  ['Gujarati', /\p{Script=Gujarati}/u],
  ['Greek', /\p{Script=Greek}/u],
  ['Hebrew', /\p{Script=Hebrew}/u],
  ['Devanagari', /\p{Script=Devanagari}/u],
  ['Han', /\p{Script=Han}/u],
  ['Hiragana', /\p{Script=Hiragana}/u],
  ['Katakana', /\p{Script=Katakana}/u],
  ['Hangul', /\p{Script=Hangul}/u],
  ['Thai', /\p{Script=Thai}/u],
  ['Armenian', /\p{Script=Armenian}/u],
  ['Tamil', /\p{Script=Tamil}/u],
  ['Latin (extended)', /\p{Script=Latin}/u],
];

function classifyUnexpectedScript(ch: string): string {
  for (const [name, pattern] of SCRIPT_DETECTORS) {
    if (pattern.test(ch)) return name;
  }
  return 'Other';
}

/**
 * Non-blocking detector that flags any letter outside English (ASCII A-Z/a-z)
 * and Amharic (Ethiopic script). URLs, @handles, digits, punctuation, spaces,
 * and emojis are ignored so legitimate acronyms (INEOS, xT, U18) and credits pass cleanly.
 */
export function detectUnexpectedScriptChars(text: string): UnexpectedScriptWarning {
  const scrubbed = (text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/www\.\S+/gi, ' ')
    .replace(/(?:t\.me|telegram\.me)\/\S+/gi, ' ')
    .replace(/@[a-zA-Z0-9_]+/g, ' ');

  const scripts = new Set<string>();
  const samples = new Set<string>();
  let unexpectedCount = 0;

  for (const match of scrubbed.matchAll(/\p{L}/gu)) {
    const ch = match[0];
    if (/^[A-Za-z]$/.test(ch)) continue;
    if (/\p{Script=Ethiopic}/u.test(ch)) continue;

    unexpectedCount += 1;
    scripts.add(classifyUnexpectedScript(ch));
    if (samples.size < 8) {
      samples.add(ch);
    }
  }

  if (unexpectedCount === 0) {
    return {
      hasWarning: false,
      unexpectedCount: 0,
      scripts: [],
      samples: [],
      message: '',
    };
  }

  const scriptList = Array.from(scripts);
  const sampleList = Array.from(samples);
  return {
    hasWarning: true,
    unexpectedCount,
    scripts: scriptList,
    samples: sampleList,
    message: `Detected ${unexpectedCount} letter(s) outside English and Amharic (${scriptList.join(', ')}): ${sampleList.join(' ')}. Warning only — resend cleanly if confident.`,
  };
}

export function normalizeTextCacheKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function createBoundedTranslationCache<T = string>(maxEntries = 500) {
  const store = new Map<string, T>();
  return {
    get(sourceText: string): T | undefined {
      const key = normalizeTextCacheKey(sourceText);
      const hit = store.get(key);
      if (hit !== undefined) {
        // Refresh insertion order
        store.delete(key);
        store.set(key, hit);
      }
      return hit;
    },
    set(sourceText: string, value: T): void {
      const key = normalizeTextCacheKey(sourceText);
      if (!key) return;
      if (typeof value === 'string' && !value.trim()) return;
      const normalizedValue =
        typeof value === 'string' ? (value.trim() as unknown as T) : value;
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, normalizedValue);
    },
    get size(): number {
      return store.size;
    },
  };
}

export function loadTriagePrompts(forceReload = false): LoadedTriagePrompts {
  if (cachedTriagePrompts && !forceReload) {
    return cachedTriagePrompts;
  }

  const systemPrompt =
    resolvePromptFile('triage-system-prompt.md') || FALLBACK_TRIAGE_SYSTEM;
  const skillGuide =
    resolvePromptFile('triage-skill.md') || FALLBACK_TRIAGE_SKILL;

  cachedTriagePrompts = { systemPrompt, skillGuide };
  return cachedTriagePrompts;
}

const FALLBACK_GOOD_MORNING_NIGHT_SYSTEM =
  'You are a warm, loyal Ethiopian Manchester United fan-family host writing fresh, varied Good Morning and Good Night posts. Never repeat fixed templates. For Good Night, open with a warm wish, summarize all of today\'s published news in one effortless coherent bullet list with ZERO timestamps or generic time-of-day phrases (never በከሰአቱ, በጠዋቱ, በምሽቱ, or clock times), add a friendly invite to join our other community pages, include all 5 exact promo links verbatim, and end with the double channel watermark.';

const FALLBACK_GOOD_MORNING_NIGHT_SKILL =
  'Rotate opening tone naturally against recentGreetings. Zero invented facts, zero mocking club emojis, zero Bible-style endings. Include exact 5 links: @Man_united_ethio_fans_group, https://t.me/+hktBjWsqFv5lNjU0, https://t.me/+LgcQJWI36JZhZmY0, https://www.youtube.com/live/ALv4pOFnpZc?si=WU_q4ehfHC2KeYaR, https://vt.tiktok.com/ZSpNX1uyg/.';

export function loadGoodMorningNightPrompts(
  forceReload = false
): LoadedGoodMorningNightPrompts {
  if (cachedGoodMorningNightPrompts && !forceReload) {
    return cachedGoodMorningNightPrompts;
  }

  const systemPrompt =
    resolvePromptFile('good-morning-night-system-prompt.md') ||
    FALLBACK_GOOD_MORNING_NIGHT_SYSTEM;
  const skillGuide =
    resolvePromptFile('good-morning-night-skill.md') ||
    FALLBACK_GOOD_MORNING_NIGHT_SKILL;

  cachedGoodMorningNightPrompts = { systemPrompt, skillGuide };
  return cachedGoodMorningNightPrompts;
}

export function buildGoodMorningNightSystemInstruction(
  watermarkHandle = '@united_editor'
): string {
  const { systemPrompt, skillGuide } = loadGoodMorningNightPrompts();
  const normalizedHandle = normalizeWatermarkHandle(watermarkHandle);
  const base = `${systemPrompt}\n\n---\n\n${skillGuide}`;
  const withHandle =
    normalizedHandle === '@united_editor'
      ? base
      : `${base}\n\n---\n\nActive destination watermark handle for this post: \`${normalizedHandle}\` (place stacked twice at the very bottom).`;
  return appendRuntimeReinforcement(withHandle, 'daily_greeting');
}

const FALLBACK_REINFORCE_SYSTEM =
  'You are the silent Channel Reinforcement Learning & Post-Correction Agent triggered by admins via /reinforce. NEVER reply back to admins in chat. Return strict JSON: (1) editedPostText (surgically corrected channel post preserving untouched text, facts, and double watermark; or null for general feedback), (2) editSummary, and (3) rules array of atomic Header/Description/Content rules splitting multi-point feedback cleanly with corrected grammar.';

const FALLBACK_REINFORCE_SKILL =
  'Respect highlightedQuote (Telegram Quote & Reply) as the primary surgical edit anchor. Decompose long multi-point feedback into atomic rules with header, description, content, scope, stages, avoidPatterns, and preferPatterns. Refine existing matching headers instead of duplicating.';

export function loadReinforcePrompts(forceReload = false): LoadedReinforcePrompts {
  if (cachedReinforcePrompts && !forceReload) {
    return cachedReinforcePrompts;
  }

  const systemPrompt =
    resolvePromptFile('reinforce-system-prompt.md') || FALLBACK_REINFORCE_SYSTEM;
  const skillGuide =
    resolvePromptFile('reinforce-skill.md') || FALLBACK_REINFORCE_SKILL;

  cachedReinforcePrompts = { systemPrompt, skillGuide };
  return cachedReinforcePrompts;
}

export function buildReinforceSystemInstruction(watermarkHandle = '@united_editor'): string {
  const { systemPrompt, skillGuide } = loadReinforcePrompts();
  const handle = normalizeWatermarkHandle(watermarkHandle);
  return `${systemPrompt}\n\n---\n\n${skillGuide}\n\n---\n\nActive destination watermark handle: \`${handle}\``;
}
