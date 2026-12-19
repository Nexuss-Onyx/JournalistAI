import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MtprotoUserIdentity } from './telegramClient.js';
import {
  createEmptyWorkspaceState,
  mergeWorkspaceStates,
  type SharedWorkspaceState,
} from '../src/utils/workspaceSync.js';
import {
  getCurrentWeekMemories,
  normalizeStoryMemoryRecord,
  type StoryMemoryRecord,
} from './storyMemory.js';
import {
  resolveVolumeStorageDir,
  diskStorage,
} from './diskStorage.js';

export const TELEGRAM_BACKUP_COOKIE_NAME = 'ja_tg_session';

export interface PersistedTelegramSessionState {
  runtimeSessionString: string | null;
  invalidatedSessionHashes: string[];
  sessionWiped: boolean;
  loggedOutManually: boolean;
  cachedOwnerProfile: MtprotoUserIdentity | null;
  updatedAt: number;
}

export interface PersistedAppState {
  version: 1;
  telegramSession: PersistedTelegramSessionState;
  workspace: SharedWorkspaceState;
  storyMemories?: StoryMemoryRecord[];
}

export function hashSessionString(session: string): string {
  const trimmed = session.trim();
  if (!trimmed) return '';
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

export function createEmptyTelegramSessionState(): PersistedTelegramSessionState {
  return {
    runtimeSessionString: null,
    invalidatedSessionHashes: [],
    sessionWiped: false,
    loggedOutManually: false,
    cachedOwnerProfile: null,
    updatedAt: 0,
  };
}

export function createEmptyPersistedAppState(): PersistedAppState {
  return {
    version: 1,
    telegramSession: createEmptyTelegramSessionState(),
    workspace: createEmptyWorkspaceState(),
    storyMemories: [],
  };
}

export function normalizePersistedAppState(raw: unknown): PersistedAppState {
  const base = createEmptyPersistedAppState();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const envelope = raw as Partial<PersistedAppState> & { appState?: Partial<PersistedAppState> };
  const obj: Partial<PersistedAppState> =
    envelope.appState && typeof envelope.appState === 'object' ? envelope.appState : envelope;
  const rawTg = obj.telegramSession;
  if (rawTg && typeof rawTg === 'object') {
    base.telegramSession = {
      runtimeSessionString:
        typeof rawTg.runtimeSessionString === 'string' && rawTg.runtimeSessionString.trim()
          ? rawTg.runtimeSessionString.trim()
          : null,
      invalidatedSessionHashes: Array.isArray(rawTg.invalidatedSessionHashes)
        ? Array.from(
            new Set(
              rawTg.invalidatedSessionHashes.filter(
                (h): h is string => typeof h === 'string' && h.trim().length > 0
              )
            )
          ).slice(-25)
        : [],
      sessionWiped: Boolean(rawTg.sessionWiped),
      loggedOutManually: Boolean(rawTg.loggedOutManually),
      cachedOwnerProfile:
        rawTg.cachedOwnerProfile &&
        typeof rawTg.cachedOwnerProfile === 'object' &&
        typeof rawTg.cachedOwnerProfile.id === 'string'
          ? rawTg.cachedOwnerProfile
          : null,
      updatedAt: typeof rawTg.updatedAt === 'number' ? rawTg.updatedAt : 0,
    };
  }

  const rawWs = obj.workspace;
  if (rawWs && typeof rawWs === 'object') {
    const emptyWs = createEmptyWorkspaceState();
    base.workspace = {
      admins: Array.isArray(rawWs.admins) ? rawWs.admins : emptyWs.admins,
      channels: Array.isArray(rawWs.channels) ? rawWs.channels : emptyWs.channels,
      posts: Array.isArray(rawWs.posts) ? rawWs.posts : emptyWs.posts,
      rawQueue: Array.isArray(rawWs.rawQueue) ? rawWs.rawQueue : emptyWs.rawQueue,
      drafts: Array.isArray(rawWs.drafts) ? rawWs.drafts : emptyWs.drafts,
      publisherConfig:
        rawWs.publisherConfig && typeof rawWs.publisherConfig === 'object'
          ? { ...emptyWs.publisherConfig, ...rawWs.publisherConfig }
          : emptyWs.publisherConfig,
      adminGroup:
        rawWs.adminGroup &&
        typeof rawWs.adminGroup === 'object' &&
        typeof rawWs.adminGroup.name === 'string'
          ? rawWs.adminGroup
          : emptyWs.adminGroup,
      groupMessages: Array.isArray(rawWs.groupMessages)
        ? rawWs.groupMessages
        : emptyWs.groupMessages,
      messagesByAdmin:
        rawWs.messagesByAdmin && typeof rawWs.messagesByAdmin === 'object'
          ? rawWs.messagesByAdmin
          : emptyWs.messagesByAdmin,
      pinnedByAdmin:
        rawWs.pinnedByAdmin && typeof rawWs.pinnedByAdmin === 'object'
          ? rawWs.pinnedByAdmin
          : emptyWs.pinnedByAdmin,
      deletedPostIds: Array.isArray(rawWs.deletedPostIds)
        ? Array.from(
            new Set(
              rawWs.deletedPostIds.filter(
                (id): id is string => typeof id === 'string' && id.trim().length > 0
              )
            )
          ).slice(-300)
        : emptyWs.deletedPostIds,
      deletedDraftIds: Array.isArray(rawWs.deletedDraftIds)
        ? Array.from(
            new Set(
              rawWs.deletedDraftIds.filter(
                (id): id is string => typeof id === 'string' && id.trim().length > 0
              )
            )
          ).slice(-300)
        : emptyWs.deletedDraftIds,
      ...(rawWs.agiState && typeof rawWs.agiState === 'object'
        ? { agiState: rawWs.agiState }
        : {}),
      updatedAt: typeof rawWs.updatedAt === 'number' ? rawWs.updatedAt : 0,
    };
  }

  if (Array.isArray(obj.storyMemories)) {
    const normalizedMemories = obj.storyMemories
      .map((item) => normalizeStoryMemoryRecord(item))
      .filter((item): item is StoryMemoryRecord => item !== null);
    base.storyMemories = getCurrentWeekMemories(normalizedMemories);
  }

  return base;
}

function resolveRemoteKvConfig(): { url: string; token: string; key: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ''
  ).trim();
  if (!url || !token) return null;
  const key = (process.env.JOURNALIST_KV_KEY || 'journalist_ai:state:v1').trim();
  return { url, token, key };
}

export function isRemoteKvConfigured(): boolean {
  return Boolean(resolveRemoteKvConfig());
}

function resolveCookieEncryptionKey(customSecret?: string): Buffer {
  const seed =
    customSecret ||
    process.env.SESSION_COOKIE_SECRET ||
    process.env.TELEGRAM_API_HASH ||
    process.env.API_HASH ||
    process.env.GEMINI_API_KEY ||
    'journalist-ai-server-session-key-v1';
  return crypto.createHash('sha256').update(`ja-cookie:${seed}`).digest();
}

export function encryptSessionBackupToken(sessionString: string, secretOverride?: string): string {
  const clean = sessionString.trim();
  if (!clean) return '';
  const key = resolveCookieEncryptionKey(secretOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSessionBackupToken(token: string | null | undefined, secretOverride?: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return null;
    const key = resolveCookieEncryptionKey(secretOverride);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8').trim();
    return decrypted || null;
  } catch {
    return null;
  }
}

export function extractCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) {
      const val = pair.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

function resolveDefaultStorePath(): string {
  if (process.env.JOURNALIST_STATE_FILE?.trim()) {
    return path.resolve(process.env.JOURNALIST_STATE_FILE.trim());
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'journalist-ai-state.json');
  }
  return path.join(resolveVolumeStorageDir(), 'journalist-state.json');
}

export class PersistentSessionStore {
  private filePath: string;
  private usesCustomFilePath: boolean;
  private state: PersistedAppState;
  private writeQueue: Promise<void> = Promise.resolve();
  private loaded = false;
  private remoteHydrationPromise: Promise<boolean> | null = null;
  private lastRemoteHydratedAt = 0;

  constructor(customFilePath?: string) {
    this.usesCustomFilePath = Boolean(customFilePath);
    this.filePath = customFilePath ? path.resolve(customFilePath) : resolveDefaultStorePath();
    this.state = createEmptyPersistedAppState();
  }

  getFilePath(): string {
    return this.filePath;
  }

  loadSync(): PersistedAppState {
    if (this.loaded) {
      return this.state;
    }
    this.loaded = true;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        if (raw.trim()) {
          this.state = normalizePersistedAppState(JSON.parse(raw));
        }
      }
    } catch {
      this.state = createEmptyPersistedAppState();
    }
    return this.state;
  }

  getState(): PersistedAppState {
    if (!this.loaded) {
      return this.loadSync();
    }
    return this.state;
  }

  async hydrateFromRemoteOnce(): Promise<boolean> {
    const kv = resolveRemoteKvConfig();
    if (Date.now() - this.lastRemoteHydratedAt < 20_000) {
      return false;
    }
    if (this.remoteHydrationPromise) {
      return this.remoteHydrationPromise;
    }
    this.remoteHydrationPromise = (async () => {
      try {
        let rawRemoteState: unknown = await diskStorage.loadAppState().catch(() => null);
        if (!rawRemoteState && kv) {
          const res = await fetch(`${kv.url}/get/${encodeURIComponent(kv.key)}`, {
            headers: { Authorization: `Bearer ${kv.token}` },
            signal: AbortSignal.timeout(2500),
          });
          if (res.ok) {
            const json = (await res.json()) as { result?: string | null };
            if (json?.result && typeof json.result === 'string') {
              rawRemoteState = JSON.parse(json.result);
            }
          }
        }

        this.lastRemoteHydratedAt = Date.now();
        if (!rawRemoteState) return false;

        const remote = normalizePersistedAppState(rawRemoteState);
        const local = this.getState();

        const useRemoteTg = remote.telegramSession.updatedAt > local.telegramSession.updatedAt;
        const mergedHashes = Array.from(
          new Set([
            ...local.telegramSession.invalidatedSessionHashes,
            ...remote.telegramSession.invalidatedSessionHashes,
          ])
        ).slice(-25);

        const nextTg = useRemoteTg
          ? {
              ...remote.telegramSession,
              invalidatedSessionHashes: mergedHashes,
            }
          : {
              ...local.telegramSession,
              runtimeSessionString:
                local.telegramSession.runtimeSessionString ||
                (!local.telegramSession.sessionWiped && !local.telegramSession.loggedOutManually
                  ? remote.telegramSession.runtimeSessionString
                  : null),
              invalidatedSessionHashes: mergedHashes,
            };

        const mergedWs =
          remote.workspace.updatedAt > local.workspace.updatedAt
            ? mergeWorkspaceStates(local.workspace, remote.workspace, {
                allowAdminsReplace: remote.workspace.admins.length > 0,
                preferIncomingCollections: true,
              })
            : local.workspace;

        const mergedMemories = getCurrentWeekMemories([
          ...(remote.storyMemories ?? []),
          ...(local.storyMemories ?? []),
        ]);

        this.state = {
          version: 1,
          telegramSession: nextTg,
          workspace: mergedWs,
          storyMemories: mergedMemories,
        };
        return true;
      } catch {
        return false;
      } finally {
        this.remoteHydrationPromise = null;
      }
    })();
    return this.remoteHydrationPromise;
  }

  private scheduleDiskWrite(): Promise<void> {
    const stateToPersist = this.state;
    const snapshot = JSON.stringify(stateToPersist);
    this.writeQueue = this.writeQueue
      .then(async () => {
        const tryWriteTo = async (targetPath: string) => {
          const dir = path.dirname(targetPath);
          await fs.promises.mkdir(dir, { recursive: true });
          const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
          await fs.promises.writeFile(tmpPath, snapshot, { encoding: 'utf-8', mode: 0o600 });
          await fs.promises.rename(tmpPath, targetPath);
        };

        if (this.usesCustomFilePath) {
          await tryWriteTo(this.filePath).catch(() => {});
        } else {
          const savedToDisk = await diskStorage.saveAppState(stateToPersist).catch(() => false);
          if (!savedToDisk) {
            const fallbackPath = path.join(os.tmpdir(), 'journalist-ai-state.json');
            this.filePath = fallbackPath;
            await tryWriteTo(fallbackPath).catch(() => {});
          }
        }

        const kv = resolveRemoteKvConfig();
        if (kv) {
          await fetch(`${kv.url}/set/${encodeURIComponent(kv.key)}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${kv.token}`,
              'Content-Type': 'text/plain; charset=utf-8',
            },
            body: snapshot,
            signal: AbortSignal.timeout(2500),
          }).catch(() => {});
        }
      })
      .catch(() => {});
    return this.writeQueue;
  }

  updateTelegramSession(
    updater: (prev: PersistedTelegramSessionState) => PersistedTelegramSessionState
  ): Promise<void> {
    const current = this.getState();
    this.state = {
      ...current,
      telegramSession: updater(current.telegramSession),
    };
    return this.scheduleDiskWrite();
  }

  updateWorkspace(workspace: SharedWorkspaceState): Promise<void> {
    const current = this.getState();
    this.state = {
      ...current,
      workspace,
    };
    return this.scheduleDiskWrite();
  }

  updateStoryMemories(storyMemories: StoryMemoryRecord[]): Promise<void> {
    const current = this.getState();
    this.state = {
      ...current,
      storyMemories: getCurrentWeekMemories(storyMemories),
    };
    return this.scheduleDiskWrite();
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }
}

export const sharedSessionStore = new PersistentSessionStore();
