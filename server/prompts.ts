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
  'You are a senior Ethiopian sports and football journalist. First normalize any foreign or mixed language text into natural English, then translate into natural everyday Ethiopian Amharic using sports transliteration for English football terms like Champions League -> ቻምፕየንስ ሊግ.';

const FALLBACK_TRANSLATION_SKILL =
  'Always transliterate Champions League as ቻምፕየንስ ሊግ (never የአሸናፊዎች ውድድር), Premier League as ፕሪምየር ሊግ, Ballon d Or as ባሎን ዶር, Penalty as ፔናልቲ, Hat-trick as ሃት-ትሪክ, Clean sheet as ክሊን ሺት, Offside as ኦፍሳይድ, and VAR as ቫር. Match tone and length to the original football story.';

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
  if (len <= 160) {
    return {
      tier: 'short',
      guidance:
        'Source is short (<= 160 chars). Keep the Amharic post tight and punchy in 1-2 short sentences matching the original brevity.',
    };
  }
  if (len <= 450) {
    return {
      tier: 'medium',
      guidance:
        'Source is medium length (161-450 chars). Write 1 crisp, flowing sports-feed paragraph matching the original detail level.',
    };
  }
  return {
    tier: 'long',
    guidance:
      'Source is detailed (> 450 chars). Write 2 balanced, engaging paragraphs preserving all scores, stats, quotes, and key details proportionally.',
  };
}

export function buildTranslationSystemInstruction(): string {
  const { systemPrompt, translationSkill } = loadEditorialPrompts();
  return `${systemPrompt}\n\n---\n\n${translationSkill}`;
}

export function buildAdjustmentSystemInstruction(): string {
  const base = buildTranslationSystemInstruction();
  return `${base}\n\n---\n\n## Editorial Revision Mode\n\nWhen revising an existing Amharic post (or translating an un-translated dispatch on request), strictly preserve verified facts, names, and numbers, follow the editor's exact instruction, keep the sports journalist tone and transliteration rules above, and return a brief 1-sentence editorNote confirming the change.`;
}

export function sanitizeProcessedAmharic(rawOutput: string): string {
  return rawOutput
    .replace(/^```(?:json|markdown|text|amharic)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/የአሸናፊዎች\s+ውድድር/g, 'ቻምፕየንስ ሊግ')
    .replace(/መተየብ\s+ትግበራ\s+ራስገዝ/g, '')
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
