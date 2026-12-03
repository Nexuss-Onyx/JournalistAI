/**
 * Pure utilities to normalize Telegram Premium custom emojis into standard Unicode emojis
 * or remove unmappable custom-emoji glyphs/placeholders cleanly so non-premium accounts
 * can retrieve, translate, audit, polish, and publish posts without failures or broken boxes.
 */

const INVALID_OR_PLACEHOLDER_RE =
  /[\uFFFC\uFFFD\u25A1\u25A2\u25AF\u2610\u2612\uE000-\uF8FF\u{F0000}-\u{10FFFD}]/u;

const REGIONAL_INDICATOR_PAIR_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const KEYCAP_EMOJI_RE = /^[#*0-9]\uFE0F?\u20E3$/u;
const STANDARD_EMOJI_CLUSTER_RE =
  /^(?:\p{Extended_Pictographic}(?:[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}\p{Extended_Pictographic}])*|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3)$/u;

const FIND_STANDARD_EMOJI_RE =
  /[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}\p{Extended_Pictographic}])*/gu;

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/**
 * Strips any unpaired UTF-16 high/low surrogates so JSON serialization, Gemini API,
 * and Telegram Bot API UTF-8 validation never fail on malformed custom-emoji slices.
 */
export function stripLoneSurrogates(input: string): string {
  if (!input) return '';
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    out += input[i];
  }
  return out;
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
      if (code >= 0xd800 && code <= 0xdfff) return '';
      try {
        return String.fromCodePoint(code);
      } catch {
        return '';
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
      if (code >= 0xd800 && code <= 0xdfff) return '';
      try {
        return String.fromCodePoint(code);
      } catch {
        return '';
      }
    });
}

function stripInvisibleEmojiArtifacts(input: string): string {
  // Remove text-presentation selector \uFE0E and zero-width/bidi format noise,
  // while keeping valid ZWJ (\u200D) and emoji variation selector (\uFE0F) when part of an emoji.
  return stripLoneSurrogates(input)
    .replace(/\uFE0E/g, '')
    .replace(/[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
}

/**
 * Returns true when the candidate string is a valid standard Unicode emoji cluster
 * (not a custom-emoji replacement box, PUA character, plain ASCII letter/digit, or garbage).
 */
export function isValidStandardEmoji(candidate: string): boolean {
  const cleaned = stripInvisibleEmojiArtifacts(candidate).trim();
  if (!cleaned || INVALID_OR_PLACEHOLDER_RE.test(cleaned)) {
    return false;
  }
  return (
    STANDARD_EMOJI_CLUSTER_RE.test(cleaned) ||
    REGIONAL_INDICATOR_PAIR_RE.test(cleaned) ||
    KEYCAP_EMOJI_RE.test(cleaned)
  );
}

/**
 * Extracts a normalized standard Unicode emoji from a custom-emoji fallback/alt string.
 * Returns null if the candidate contains no valid standard emoji (e.g. □, \uFFFC, PUA, "M", empty).
 */
export function extractStandardEmojiFromText(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  const cleaned = stripInvisibleEmojiArtifacts(candidate).trim();
  if (!cleaned) return null;

  if (isValidStandardEmoji(cleaned)) {
    return cleaned;
  }

  // If the fallback had stray placeholder boxes alongside an emoji (e.g. "\uFFFC🔥"),
  // extract the real standard Unicode emoji cluster if it's the only content.
  const withoutPlaceholders = cleaned
    .replace(/[\uFFFC\uFFFD\u25A1\u25A2\u25AF\u2610\u2612\uE000-\uF8FF\u{F0000}-\u{10FFFD}\u200D]/gu, '')
    .trim();

  if (withoutPlaceholders && isValidStandardEmoji(withoutPlaceholders)) {
    return withoutPlaceholders;
  }

  const matched = withoutPlaceholders.match(FIND_STANDARD_EMOJI_RE);
  if (matched && matched.length > 0 && withoutPlaceholders.replace(FIND_STANDARD_EMOJI_RE, '').trim() === '') {
    return matched.join('');
  }

  return null;
}

function shouldInsertSpaceAtRemoval(beforeChar: string, afterChar: string): boolean {
  if (!beforeChar || !afterChar) return false;
  return WORD_CHAR_RE.test(beforeChar) && WORD_CHAR_RE.test(afterChar);
}

/**
 * Normalizes Telegram web-preview HTML custom emoji tags (<tg-emoji>, <i class="emoji">,
 * <img class="emoji" alt="...">) into plain standard Unicode emojis or removes unmappable tags cleanly.
 */
export function normalizeTelegramHtmlCustomEmojis(rawHtml: string): string {
  if (!rawHtml) return '';

  const extractEmojiFromFragment = (attrs: string, innerHtml: string): string => {
    const dataEmojiMatch = attrs.match(/\b(?:data-emoji|alt|title)=["']([^"']+)["']/i);
    if (dataEmojiMatch?.[1]) {
      const fromAttr = extractStandardEmojiFromText(decodeBasicHtmlEntities(dataEmojiMatch[1]));
      if (fromAttr) return fromAttr;
    }

    const innerImgAltMatch = innerHtml.match(/<img\b[^>]*\balt=["']([^"']+)["'][^>]*>/i);
    if (innerImgAltMatch?.[1]) {
      const fromImgAlt = extractStandardEmojiFromText(decodeBasicHtmlEntities(innerImgAltMatch[1]));
      if (fromImgAlt) return fromImgAlt;
    }

    const innerPlain = decodeBasicHtmlEntities(innerHtml.replace(/<[^>]+>/g, ''));
    const fromInnerText = extractStandardEmojiFromText(innerPlain);
    if (fromInnerText) return fromInnerText;

    return '';
  };

  let out = rawHtml.replace(
    /<tg-emoji\b([^>]*)>([\s\S]*?)<\/tg-emoji>/gi,
    (_full, attrs: string, inner: string, offset: number, whole: string) => {
      const normalized = extractEmojiFromFragment(attrs || '', inner || '');
      if (normalized) return normalized;
      const before = offset > 0 ? whole[offset - 1] : '';
      const afterIdx = offset + _full.length;
      const after = afterIdx < whole.length ? whole[afterIdx] : '';
      return shouldInsertSpaceAtRemoval(before, after) ? ' ' : '';
    }
  );

  out = out.replace(
    /<i\b([^>]*\bclass=["'][^"']*\bemoji\b[^"']*["'][^>]*)>([\s\S]*?)<\/i>/gi,
    (_full, attrs: string, inner: string) => extractEmojiFromFragment(attrs || '', inner || '')
  );

  out = out.replace(
    /<img\b([^>]*\b(?:class=["'][^"']*\bemoji\b[^"']*["']|src=["'][^"']*\/emoji\/[^"']*["'])[^>]*)>/gi,
    (_full, attrs: string) => extractEmojiFromFragment(attrs || '', '')
  );

  return out;
}

/**
 * Normalizes any raw/translated/published string by converting or removing Telegram custom-emoji
 * artifacts (<tg-emoji>, \uFFFC, \uFFFD, Private Use Area glyphs, hollow replacement boxes,
 * orphaned ZWJ/format characters, and unpaired UTF-16 surrogates) while preserving all normal
 * Unicode emojis, bullets, punctuation, and line breaks.
 */
export function normalizeCustomEmojiText(input: string): string {
  if (!input) return '';

  let text = stripLoneSurrogates(input);
  if (/<(?:tg-emoji|i\b[^>]*\bemoji\b|img\b[^>]*\bemoji\b)/i.test(text)) {
    text = normalizeTelegramHtmlCustomEmojis(text);
  }

  text = stripInvisibleEmojiArtifacts(text)
    // If a custom-emoji placeholder/PUA glyph sits directly between two word characters, preserve word boundary space
    .replace(
      /([\p{L}\p{N}])[\uFFFC\uFFFD\u25A1\u25A2\u25AF\u2610\u2612\uE000-\uF8FF\u{F0000}-\u{10FFFD}]+([\p{L}\p{N}])/gu,
      '$1 $2'
    )
    // Remove PUA characters (often emitted by custom emoji packs/fonts) and Unicode replacement boxes
    .replace(/[\uFFFC\uFFFD\u25A1\u25A2\u25AF\u2610\u2612\uE000-\uF8FF\u{F0000}-\u{10FFFD}]/gu, '')
    // Remove orphaned ZWJ (\u200D) that are not joining two valid emoji/modifier/tag sequences
    .replace(/(^|\s)\u200D+|\u200D+(\s|$)/g, '$1$2')
    .replace(/([^\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F])\u200D/gu, '$1')
    .replace(/\u200D([^\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}])/gu, '$1')
    // Clean excess horizontal spacing introduced by stripped glyphs without damaging newlines
    .replace(/\r\n/g, '\n')
    .replace(/^[ \t]+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

export interface MtprotoCustomEmojiEntityInput {
  offset: number;
  length: number;
  documentId?: string;
}

/**
 * Replaces or removes MTProto `MessageEntityCustomEmoji` spans using exact UTF-16 offsets
 * on the untrimmed source message string before trimming or AI processing.
 */
export function replaceMtprotoCustomEmojiEntities(
  rawMessage: string,
  customEntities: readonly MtprotoCustomEmojiEntityInput[],
  resolvedAltByDocId?: ReadonlyMap<string, string>
): string {
  if (!rawMessage) return '';

  if (customEntities.length === 0) {
    return normalizeCustomEmojiText(rawMessage);
  }

  const validSpans = customEntities
    .filter(
      (ent) =>
        Number.isFinite(ent.offset) &&
        Number.isFinite(ent.length) &&
        ent.offset >= 0 &&
        ent.length > 0 &&
        ent.offset + ent.length <= rawMessage.length
    )
    .sort((a, b) => b.offset - a.offset);

  let text = rawMessage;
  let lastAppliedStart = text.length + 1;

  for (const span of validSpans) {
    const start = span.offset;
    const end = span.offset + span.length;
    // Skip overlapping spans
    if (end > lastAppliedStart) continue;
    lastAppliedStart = start;

    const slice = text.slice(start, end);
    let replacement = extractStandardEmojiFromText(slice);

    if (!replacement && span.documentId && resolvedAltByDocId) {
      const docAlt = resolvedAltByDocId.get(span.documentId);
      replacement = extractStandardEmojiFromText(docAlt);
    }

    if (replacement) {
      text = text.slice(0, start) + replacement + text.slice(end);
    } else {
      const beforeChar = start > 0 ? text[start - 1] : '';
      const afterChar = end < text.length ? text[end] : '';
      const spacer = shouldInsertSpaceAtRemoval(beforeChar, afterChar) ? ' ' : '';
      text = text.slice(0, start) + spacer + text.slice(end);
    }
  }

  return normalizeCustomEmojiText(text);
}
