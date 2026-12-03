import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface LoadedEditorialPrompts {
  systemPrompt: string;
  translationSkill: string;
}

const FALLBACK_SYSTEM_PROMPT =
  'You are a strict bilingual Ethiopian sports translator-journalist. Translate word by word and line by line preserving every line break, exact meaning, and natural everyday Amharic tone (more natural than formal, without altering any expression or adding inferences). Keep direct quoted speech in exact 1st/2nd person inside quotes—never convert direct quotes into 3rd-person indirect speech. Always put spaces between first and last names (e.g. ማውሪሲዮ ፖቼቲኖ, ፋብሪዝዮ ሮማኖ) and never stutter or invent names.';

const FALLBACK_TRANSLATION_SKILL =
  'Always transliterate Champions League as ቻምፕየንስ ሊግ (never የአሸናፊዎች ውድድር), Premier League as ፕሪምየር ሊግ, Ballon d Or as ባሎን ዶር, Penalty as ፔናልቲ, Hat-trick as ሃት-ትሪክ, Clean sheet as ክሊን ሺት, Offside as ኦፍሳይድ, and VAR as ቫር. Preserve line-by-line structure, exact direct quotes, and proper spaces between names.';

let cachedPrompts: LoadedEditorialPrompts | null = null;

function resolvePromptFile(fileName: string): string | null {
  const candidates = [
    path.resolve(__dirname, '../prompts', fileName),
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
      guidance: `Source is short (<= 160 chars). ${lineRule} Match the exact brevity, expression, and directness in natural everyday Amharic.`,
    };
  }
  if (len <= 450) {
    return {
      tier: 'medium',
      guidance: `Source is medium length (161-450 chars). ${lineRule} Translate every detail faithfully in natural Amharic without summarizing or retransforming meaning.`,
    };
  }
  return {
    tier: 'long',
    guidance: `Source is detailed (> 450 chars). ${lineRule} Translate every sentence, quote, stat, and line completely in natural Amharic with zero omissions or invented context.`,
  };
}

export function buildTranslationSystemInstruction(): string {
  const { systemPrompt, translationSkill } = loadEditorialPrompts();
  return `${systemPrompt}\n\n---\n\n${translationSkill}`;
}

export function buildAdjustmentSystemInstruction(): string {
  const base = buildTranslationSystemInstruction();
  return `${base}\n\n---\n\n## Editorial Revision Mode\n\nWhen revising an existing Amharic post (or translating an un-translated dispatch on request), strictly preserve verified facts, names (properly spaced), numbers, line-by-line structure, and direct-speech person inside quotes unless the editor explicitly asks to change them. Apply ONLY the editor's exact instruction in natural everyday Amharic without adding inferences, and return a brief 1-sentence editorNote confirming the edit.`;
}

export function sanitizeProcessedAmharic(rawOutput: string): string {
  return rawOutput
    .replace(/^```(?:json|markdown|text|amharic)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/የአሸናፊዎች\s+ውድድር/g, 'ቻምፕየንስ ሊግ')
    .replace(/መተየብ\s+ትግበራ\s+ራስገዝ/g, '')
    .replace(/ፋብሪዝዮ\s+ፓብሪዝዮ(?:\s+ሮማኖ)?/g, 'ፋብሪዝዮ ሮማኖ')
    .replace(/ፋብሪዝዮሮማኖ/g, 'ፋብሪዝዮ ሮማኖ')
    .replace(/(?:ማ(?:ው|ኡ|ዉ)?ሪሲዮፖቼቲኖ|ማ\u10e3\u10e0\u09bf\u09b8\u09bfዮ\s*ፖቼቲኖ)/g, 'ማውሪሲዮ ፖቼቲኖ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeTextCacheKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function createBoundedTranslationCache(maxEntries = 500) {
  const store = new Map<string, string>();
  return {
    get(sourceText: string): string | undefined {
      const key = normalizeTextCacheKey(sourceText);
      const hit = store.get(key);
      if (hit !== undefined) {
        // Refresh insertion order
        store.delete(key);
        store.set(key, hit);
      }
      return hit;
    },
    set(sourceText: string, processedAmharic: string): void {
      const key = normalizeTextCacheKey(sourceText);
      if (!key || !processedAmharic.trim()) return;
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, processedAmharic.trim());
    },
    get size(): number {
      return store.size;
    },
  };
}
