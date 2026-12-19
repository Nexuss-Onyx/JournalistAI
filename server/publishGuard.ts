import crypto from 'node:crypto';
import type { DraftPost, MediaItem } from '../src/types.js';
import type { StoryMemoryRecord } from './storyMemory.js';

export type PublishClaimState = 'sending' | 'sent' | 'failed' | 'uncertain';

export interface PublishClaimRecord {
  state: PublishClaimState | string;
  claimed_at: number;
  message_id?: number | null;
}

export interface PublishGuardTarget {
  targetChannel: string;
  postIds?: Array<string | null | undefined>;
  text?: string | null;
  mediaItems?: MediaItem[];
}

export interface PublishAcquireResult {
  allowed: boolean;
  reason?: 'already_published' | 'in_flight' | 'cooldown';
  matchedKey?: string;
  messageId?: number | null;
  keys: string[];
}

const DEFAULT_STALE_SENDING_MS = 3 * 60_000;
const DEFAULT_FAILED_COOLDOWN_MS = 10 * 60_000;
const DEFAULT_UNCERTAIN_COOLDOWN_MS = 20 * 60_000;
const MAX_SENT_CLAIMS = 2_000;
const SENT_RETENTION_MS = 30 * 24 * 60 * 60_000;

export function normalizeChannelTarget(rawChannel?: string | null): string {
  const clean = (rawChannel || '')
    .trim()
    .replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!clean) return 'default';
  if (/^-?\d{6,20}$/.test(clean)) return clean;
  return clean.startsWith('@') ? clean : `@${clean}`;
}

export function normalizeClaimId(rawId?: string | null): string | null {
  if (typeof rawId !== 'string') return null;
  let clean = rawId.trim();
  if (!clean) return null;
  clean = clean.replace(/^(?:post|draft):/i, '').trim();
  // Normalize AGI-generated draft wrapper IDs ("draft-agi-<sourcePostId>") back to the canonical ID too
  if (/^draft-agi-/i.test(clean)) {
    const stripped = clean.replace(/^draft-agi-/i, '').trim();
    if (stripped) return stripped.toLowerCase();
  }
  return clean.toLowerCase() || null;
}

/**
 * Strips watermarks, invisible zero-width characters, emojis, whitespace, and punctuation
 * while keeping ALL Ethiopic letters, ASCII letters (lowercased), and digits intact.
 * Two identical posts wrapped with slightly different spacing/emojis hash identically,
 * while posts with different numbers/players produce distinct fingerprints.
 */
export function normalizeTextForPublishFingerprint(rawText?: string | null): string {
  if (!rawText) return '';
  let text = rawText.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
  // Drop trailing stacked @channel watermarks
  const lines = text.split(/\r?\n/);
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last || /^(?:@[a-zA-Z0-9_]{3,64}\s*)+$/.test(last)) {
      lines.pop();
      continue;
    }
    break;
  }
  text = lines.join('\n').replace(/(?:\s+@[a-zA-Z0-9_]{3,64})+\s*$/, '');
  // Strip inline URLs and bracketed channel handles only if trailing
  text = text.replace(/https?:\/\/\S+/gi, '');
  // Keep Ethiopic script letters, ASCII letters, and digits only
  const kept = text
    .toLowerCase()
    .match(/[\p{Script=Ethiopic}a-z0-9]+/gu);
  return kept ? kept.join('') : '';
}

export function computePublishFingerprint(
  rawText?: string | null,
  mediaItems?: MediaItem[]
): string | null {
  const normalizedBody = normalizeTextForPublishFingerprint(rawText);
  if (normalizedBody.length >= 12) {
    return crypto.createHash('sha256').update(normalizedBody).digest('hex').slice(0, 24);
  }
  // Short or pure-media posts: include normalized media URLs/refs alongside body text
  const mediaRefs = Array.isArray(mediaItems)
    ? mediaItems
        .map((m) => (m?.url || '').trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join('|')
    : '';
  const combined = `${normalizedBody}::${mediaRefs}`;
  if (normalizedBody.length >= 4 || mediaRefs.length >= 8) {
    return crypto.createHash('sha256').update(combined).digest('hex').slice(0, 24);
  }
  return null;
}

export function buildPublishClaimKeys(target: PublishGuardTarget): {
  channelKey: string;
  idKeys: string[];
  fpKey: string | null;
  allKeys: string[];
} {
  const channelKey = normalizeChannelTarget(target.targetChannel);
  const idSet = new Set<string>();
  for (const rawId of target.postIds ?? []) {
    const cleanRaw = typeof rawId === 'string' ? rawId.trim().replace(/^(?:post|draft):/i, '').toLowerCase() : '';
    if (cleanRaw) {
      idSet.add(`id:${channelKey}:${cleanRaw}`);
    }
    const canonical = normalizeClaimId(rawId);
    if (canonical) {
      idSet.add(`id:${channelKey}:${canonical}`);
    }
  }
  const fp = computePublishFingerprint(target.text, target.mediaItems);
  const fpKey = fp ? `fp:${channelKey}:${fp}` : null;
  const idKeys = Array.from(idSet);
  const allKeys = fpKey ? [...idKeys, fpKey] : [...idKeys];
  return { channelKey, idKeys, fpKey, allKeys };
}

export interface PublishGuardOptions {
  staleSendingMs?: number;
  failedCooldownMs?: number;
  uncertainCooldownMs?: number;
  onPersist?: (claims: Record<string, PublishClaimRecord>) => Promise<void> | void;
}

/**
 * Single-source-of-truth, race-safe idempotency guard for Telegram channel publishing.
 *
 * Guarantees:
 * - Every post has canonical ID claim keys (`id:<channel>:<id>`) AND a normalized content
 *   fingerprint claim key (`fp:<channel>:<sha256>`).
 * - `acquire()` runs synchronously before any `await`, eliminating concurrent send races.
 * - Once ANY matching key is `sent`, every subsequent send or schedule attempt is hard-rejected,
 *   even across restarts or when the model invents a new draft ID for the same post.
 */
export class PublishGuard {
  private claims = new Map<string, PublishClaimRecord>();
  private staleSendingMs: number;
  private failedCooldownMs: number;
  private uncertainCooldownMs: number;
  private onPersist?: (claims: Record<string, PublishClaimRecord>) => Promise<void> | void;

  constructor(options: PublishGuardOptions = {}) {
    this.staleSendingMs = options.staleSendingMs ?? DEFAULT_STALE_SENDING_MS;
    this.failedCooldownMs = options.failedCooldownMs ?? DEFAULT_FAILED_COOLDOWN_MS;
    this.uncertainCooldownMs = options.uncertainCooldownMs ?? DEFAULT_UNCERTAIN_COOLDOWN_MS;
    this.onPersist = options.onPersist;
  }

  hydrateFromClaims(rawClaims?: Record<string, PublishClaimRecord> | null): void {
    if (!rawClaims || typeof rawClaims !== 'object') return;
    for (const [key, rec] of Object.entries(rawClaims)) {
      if (!key || !rec || typeof rec.claimed_at !== 'number') continue;
      const existing = this.claims.get(key);
      // Never downgrade a `sent` claim
      if (existing?.state === 'sent' && rec.state !== 'sent') continue;
      if (!existing || rec.state === 'sent' || rec.claimed_at >= existing.claimed_at) {
        this.claims.set(key, {
          state: rec.state,
          claimed_at: rec.claimed_at,
          ...(rec.message_id !== undefined ? { message_id: rec.message_id } : {}),
        });
      }
    }
  }

  seedPublishedRecords(params: {
    targetChannel: string;
    drafts?: DraftPost[];
    memories?: StoryMemoryRecord[];
  }): number {
    let added = 0;
    const markSeed = (
      postIds: Array<string | null | undefined>,
      text: string | null | undefined,
      mediaItems: MediaItem[] | undefined,
      atMs: number,
      messageId?: number | null
    ) => {
      const { allKeys } = buildPublishClaimKeys({
        targetChannel: params.targetChannel,
        postIds,
        text,
        mediaItems,
      });
      for (const key of allKeys) {
        const existing = this.claims.get(key);
        if (existing?.state === 'sent') continue;
        this.claims.set(key, {
          state: 'sent',
          claimed_at: atMs > 0 ? atMs : Date.now(),
          message_id: messageId ?? null,
        });
        added += 1;
      }
    };

    for (const draft of params.drafts ?? []) {
      if (draft.status !== 'published') continue;
      const at = draft.publishedAt ?? draft.updatedAt ?? Date.now();
      markSeed(
        [draft.id, draft.sourcePostId],
        draft.amharicText || draft.sourceText,
        draft.mediaItems,
        at,
        draft.telegramMessageId ?? null
      );
    }

    for (const mem of params.memories ?? []) {
      if (!mem.publishedToChannel) continue;
      const at = mem.originalPostRef?.publishedAtMs ?? mem.postedAtMs ?? mem.createdAt ?? Date.now();
      markSeed(
        [mem.postId, mem.originalPostRef?.postId],
        mem.amharicText || mem.originalText,
        undefined,
        at,
        mem.originalPostRef?.publishedTelegramMessageId ?? null
      );
    }

    if (added > 0) {
      this.pruneAndPersist();
    }
    return added;
  }

  private evaluateKeys(
    keys: string[],
    nowMs: number
  ): { blocked: boolean; reason?: 'already_published' | 'in_flight' | 'cooldown'; matchedKey?: string; messageId?: number | null } {
    for (const key of keys) {
      const rec = this.claims.get(key);
      if (!rec) continue;
      if (rec.state === 'sent') {
        return {
          blocked: true,
          reason: 'already_published',
          matchedKey: key,
          messageId: rec.message_id ?? null,
        };
      }
      const age = nowMs - rec.claimed_at;
      if (rec.state === 'sending' && age < this.staleSendingMs) {
        return {
          blocked: true,
          reason: 'in_flight',
          matchedKey: key,
        };
      }
      if (rec.state === 'uncertain' && age < this.uncertainCooldownMs) {
        return {
          blocked: true,
          reason: 'cooldown',
          matchedKey: key,
        };
      }
      if (rec.state === 'failed' && age < this.failedCooldownMs) {
        return {
          blocked: true,
          reason: 'cooldown',
          matchedKey: key,
        };
      }
    }
    return { blocked: false };
  }

  isAlreadyPublished(target: PublishGuardTarget, nowMs = Date.now()): {
    blocked: boolean;
    reason?: 'already_published' | 'in_flight' | 'cooldown';
    matchedKey?: string;
    messageId?: number | null;
  } {
    const { allKeys } = buildPublishClaimKeys(target);
    if (allKeys.length === 0) return { blocked: false };
    return this.evaluateKeys(allKeys, nowMs);
  }

  /**
   * Synchronously verifies and claims all ID + content fingerprint keys for a single send attempt.
   */
  acquire(target: PublishGuardTarget, nowMs = Date.now()): PublishAcquireResult {
    const { allKeys } = buildPublishClaimKeys(target);
    if (allKeys.length === 0) {
      return { allowed: true, keys: [] };
    }
    const check = this.evaluateKeys(allKeys, nowMs);
    if (check.blocked) {
      return {
        allowed: false,
        reason: check.reason,
        matchedKey: check.matchedKey,
        messageId: check.messageId,
        keys: allKeys,
      };
    }

    for (const key of allKeys) {
      this.claims.set(key, {
        state: 'sending',
        claimed_at: nowMs,
      });
    }
    this.pruneAndPersist(nowMs);
    return { allowed: true, keys: allKeys };
  }

  markSent(keys: string[], messageId?: number | null, nowMs = Date.now()): void {
    if (keys.length === 0) return;
    for (const key of keys) {
      this.claims.set(key, {
        state: 'sent',
        claimed_at: nowMs,
        message_id: messageId ?? null,
      });
    }
    this.pruneAndPersist(nowMs);
  }

  markFailed(
    keys: string[],
    options: { uncertain?: boolean } = {},
    nowMs = Date.now()
  ): void {
    if (keys.length === 0) return;
    const nextState: PublishClaimState = options.uncertain ? 'uncertain' : 'failed';
    for (const key of keys) {
      const existing = this.claims.get(key);
      // Never downgrade an already-sent claim
      if (existing?.state === 'sent') continue;
      this.claims.set(key, {
        state: nextState,
        claimed_at: nowMs,
      });
    }
    this.pruneAndPersist(nowMs);
  }

  getPublishedSetsForChannel(targetChannel: string, nowMs = Date.now()): {
    publishedIds: Set<string>;
    publishedFingerprints: Set<string>;
  } {
    const channelKey = normalizeChannelTarget(targetChannel);
    const idPrefix = `id:${channelKey}:`;
    const fpPrefix = `fp:${channelKey}:`;
    const publishedIds = new Set<string>();
    const publishedFingerprints = new Set<string>();

    for (const [key, rec] of this.claims.entries()) {
      const activeLock =
        rec.state === 'sent' ||
        (rec.state === 'sending' && nowMs - rec.claimed_at < this.staleSendingMs) ||
        (rec.state === 'uncertain' && nowMs - rec.claimed_at < this.uncertainCooldownMs);
      if (!activeLock) continue;
      if (key.startsWith(idPrefix)) {
        publishedIds.add(key.slice(idPrefix.length));
      } else if (key.startsWith(fpPrefix)) {
        publishedFingerprints.add(key.slice(fpPrefix.length));
      }
    }

    return { publishedIds, publishedFingerprints };
  }

  exportSnapshot(): Record<string, PublishClaimRecord> {
    return Object.fromEntries(this.claims.entries());
  }

  private pruneAndPersist(nowMs = Date.now()): void {
    const sentEntries: Array<[string, PublishClaimRecord]> = [];
    for (const [key, rec] of this.claims.entries()) {
      if (rec.state === 'sent') {
        if (nowMs - rec.claimed_at > SENT_RETENTION_MS) {
          this.claims.delete(key);
        } else {
          sentEntries.push([key, rec]);
        }
      } else if (
        (rec.state === 'failed' || rec.state === 'uncertain') &&
        nowMs - rec.claimed_at > 24 * 60 * 60_000
      ) {
        this.claims.delete(key);
      }
    }

    if (sentEntries.length > MAX_SENT_CLAIMS) {
      sentEntries.sort((a, b) => a[1].claimed_at - b[1].claimed_at);
      const dropCount = sentEntries.length - MAX_SENT_CLAIMS;
      for (let i = 0; i < dropCount; i += 1) {
        this.claims.delete(sentEntries[i][0]);
      }
    }

    if (this.onPersist) {
      void Promise.resolve(this.onPersist(this.exportSnapshot())).catch(() => {});
    }
  }
}

export function isAmbiguousTelegramFailure(errorMessage?: string | null): boolean {
  if (!errorMessage) return false;
  return /timeout|timed out|aborted|abort|network|econnreset|socket|fetch failed|502|503|504/i.test(
    errorMessage
  );
}
