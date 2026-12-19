import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ComposerSessionDraft } from '../src/types.js';
import { mergeWorkspaceStates, type SharedWorkspaceState } from '../src/utils/workspaceSync.js';
import type { PersistedAppState } from './sessionStore.js';
import { getCurrentWeekMemories, type StoryMemoryRecord } from './storyMemory.js';

export const CLIENT_SESSION_COOKIE_NAME = 'ja_client_sid';

export interface ClientSessionRecord {
  sessionId: string;
  inviteCode: string;
  role: 'owner' | 'admin';
  adminId?: string;
  darkMode: boolean;
  composerDraft: ComposerSessionDraft;
  updatedAt: number;
}

export const DEFAULT_COMPOSER_DRAFT: ComposerSessionDraft = {
  editingDraftId: null,
  sourceText: '',
  amharicText: '',
  sourceName: '',
  sourceHandle: '',
  mediaItems: [],
  stage: 'compose',
};

export function resolveVolumeStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitDir = (env.WASMER_STORAGE_DIR || env.DATA_DIR || '').trim();
  if (explicitDir) {
    return path.resolve(explicitDir);
  }
  const stateFile = (env.JOURNALIST_STATE_FILE || '').trim();
  if (stateFile) {
    return path.dirname(path.resolve(stateFile));
  }
  try {
    if (fs.existsSync('/data')) {
      return '/data';
    }
  } catch {
  }
  return path.resolve(process.cwd(), '.data');
}

export function resolveMediaStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitMedia = (env.WASMER_MEDIA_DIR || '').trim();
  if (explicitMedia) {
    return path.resolve(explicitMedia);
  }
  return path.join(resolveVolumeStorageDir(env), 'media');
}

function resolveDataFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.JOURNALIST_STATE_FILE || '').trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  return path.join(resolveVolumeStorageDir(env), 'journalist-state.json');
}

function normalizeComposerDraft(raw: unknown): ComposerSessionDraft {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_COMPOSER_DRAFT, mediaItems: [] };
  }
  const obj = raw as Partial<ComposerSessionDraft>;
  return {
    editingDraftId:
      typeof obj.editingDraftId === 'string' && obj.editingDraftId.trim()
        ? obj.editingDraftId.trim()
        : null,
    sourceText: typeof obj.sourceText === 'string' ? obj.sourceText : '',
    amharicText: typeof obj.amharicText === 'string' ? obj.amharicText : '',
    sourceName: typeof obj.sourceName === 'string' ? obj.sourceName : '',
    sourceHandle: typeof obj.sourceHandle === 'string' ? obj.sourceHandle : '',
    mediaItems: Array.isArray(obj.mediaItems) ? obj.mediaItems : [],
    stage: obj.stage === 'review' ? 'review' : 'compose',
  };
}

export function normalizeClientSessionRecord(
  sessionId: string,
  raw: unknown
): ClientSessionRecord | null {
  if (!raw || typeof raw !== 'object' || !sessionId.trim()) return null;
  const obj = raw as Partial<ClientSessionRecord>;
  const inviteCode = typeof obj.inviteCode === 'string' ? obj.inviteCode.trim() : '';
  const role = obj.role === 'owner' || obj.role === 'admin' ? obj.role : null;
  if (!inviteCode || !role) return null;
  return {
    sessionId: sessionId.trim(),
    inviteCode,
    role,
    ...(typeof obj.adminId === 'string' && obj.adminId.trim()
      ? { adminId: obj.adminId.trim() }
      : {}),
    darkMode: obj.darkMode !== false,
    composerDraft: normalizeComposerDraft(obj.composerDraft),
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
  };
}

function extensionForMime(mimeType: string, fallbackName?: string): string {
  const cleanMime = mimeType.toLowerCase().split(';')[0].trim();
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/svg+xml': '.svg',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
  };
  if (map[cleanMime]) return map[cleanMime];
  if (fallbackName) {
    const ext = path.extname(fallbackName).toLowerCase();
    if (/^\.[a-z0-9]{1,6}$/.test(ext)) return ext;
  }
  return cleanMime.startsWith('video/') ? '.mp4' : '.jpg';
}

export function mimeForExtension(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
  };
  return map[ext] || 'application/octet-stream';
}

interface PersistedDataFile {
  version: number;
  updatedAt: number;
  appState?: PersistedAppState;
  lastPublishedAt?: number;
  publishClaims?: Record<
    string,
    { state: string; claimed_at: number; message_id?: number | null }
  >;
  clientSessions?: Record<string, ClientSessionRecord>;
  mediaObjects?: Record<
    string,
    { mime_type: string; size_bytes: number; created_at: number }
  >;
}

class DiskStorageBackend {
  private filePath: string;
  private mediaDir: string;
  private lastDiskError: string | null = null;
  private clientSessionsCache: Map<string, ClientSessionRecord> | null = null;
  private clientSessionsWriteQueue: Promise<void> = Promise.resolve();
  private dataWriteQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.filePath = resolveDataFilePath();
    this.mediaDir = resolveMediaStorageDir();
  }

  private readFileSync(): PersistedDataFile | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      if (!raw.trim()) return null;
      return JSON.parse(raw) as PersistedDataFile;
    } catch {
      return null;
    }
  }

  private async writeFileAtomic(snapshot: string): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 });
    await fs.promises.rename(tmp, this.filePath);
  }

  private loadClientSessionsFromFile(): Map<string, ClientSessionRecord> {
    if (this.clientSessionsCache) return this.clientSessionsCache;
    const map = new Map<string, ClientSessionRecord>();
    const data = this.readFileSync();
    const sessions = data?.clientSessions;
    if (sessions && typeof sessions === 'object') {
      for (const [sessionId, raw] of Object.entries(sessions)) {
        const rec = normalizeClientSessionRecord(sessionId, raw);
        if (rec) map.set(sessionId, rec);
      }
    }
    try {
      const sidecar = path.join(path.dirname(this.filePath), 'client-sessions.json');
      if (fs.existsSync(sidecar)) {
        const rawSidecar = fs.readFileSync(sidecar, 'utf-8');
        if (rawSidecar.trim()) {
          const parsedSidecar = JSON.parse(rawSidecar) as Record<string, unknown>;
          if (parsedSidecar && typeof parsedSidecar === 'object') {
            for (const [sessionId, raw] of Object.entries(parsedSidecar)) {
              const rec = normalizeClientSessionRecord(sessionId, raw);
              if (rec) map.set(sessionId, rec);
            }
          }
        }
      }
    } catch {
      // Sidecar read is best-effort.
    }
    this.clientSessionsCache = map;
    return map;
  }

  private flushClientSessions(): Promise<void> {
    const map = this.loadClientSessionsFromFile();
    const entries = Array.from(map.entries())
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 200);
    const snapshot = JSON.stringify(Object.fromEntries(entries));

    this.clientSessionsWriteQueue = this.clientSessionsWriteQueue
      .then(async () => {
        await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
        const tmp = `${path.join(
          path.dirname(this.filePath),
          'client-sessions'
        )}.${process.pid}.${Date.now()}.tmp`;
        const target = path.join(path.dirname(this.filePath), 'client-sessions.json');
        await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 });
        await fs.promises.rename(tmp, target);
      })
      .catch(() => {});
    return this.clientSessionsWriteQueue;
  }

  private async persistDataFile(data: PersistedDataFile): Promise<void> {
    this.dataWriteQueue = this.dataWriteQueue.then(async () => {
      const snapshot = JSON.stringify(data, null, 2);
      await this.writeFileAtomic(snapshot);
    });
    return this.dataWriteQueue;
  }

  getStatus(): {
    diskConfigured: boolean;
    diskConnected: boolean;
    lastDiskError: string | null;
    volumeDir: string;
    mediaDir: string;
    dataPath: string;
  } {
    let connected = false;
    let error: string | null = null;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.accessSync(this.filePath, fs.constants.R_OK | fs.constants.W_OK);
      connected = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.writeFileSync(this.filePath, '{}', { encoding: 'utf-8', mode: 0o600 });
        connected = true;
      } catch (err2) {
        error = err2 instanceof Error ? err2.message : String(err2);
      }
    }
    return {
      diskConfigured: true,
      diskConnected: connected,
      lastDiskError: error,
      volumeDir: resolveVolumeStorageDir(),
      mediaDir: resolveMediaStorageDir(),
      dataPath: this.filePath,
    };
  }

  async loadAppState(): Promise<Partial<PersistedAppState> | null> {
    try {
      const data = this.readFileSync();
      const appState = data?.appState ?? null;
      const memories: StoryMemoryRecord[] = [];
      if (appState?.storyMemories?.length) {
        const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const filtered = appState.storyMemories.filter(
          (m) => typeof m.createdAt === 'number' && m.createdAt >= cutoff
        );
      }
      if (!appState) return null;
      return {
        version: 1,
        ...(appState.telegramSession ? { telegramSession: appState.telegramSession } : {}),
        ...(appState.workspace ? { workspace: appState.workspace } : {}),
        ...(appState.storyMemories?.length ? { storyMemories: appState.storyMemories } : {}),
      };
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  async saveAppState(state: PersistedAppState): Promise<boolean> {
    try {
      const existing = this.readFileSync();
      const existingAppState = existing?.appState;

      const dbWorkspace = existingAppState?.workspace
        ? existingAppState.workspace
        : undefined;
      const mergedWorkspace =
        dbWorkspace && typeof dbWorkspace === 'object'
          ? mergeWorkspaceStates(dbWorkspace, state.workspace, {
              allowAdminsReplace: false,
              preferIncomingCollections: true,
            })
          : state.workspace;

      const dbTelegram = existingAppState?.telegramSession
        ? (existingAppState.telegramSession as PersistedAppState['telegramSession'])
        : undefined;
      const mergedTelegram =
        dbTelegram &&
        typeof dbTelegram === 'object' &&
        (dbTelegram.updatedAt ?? 0) > (state.telegramSession.updatedAt ?? 0)
          ? dbTelegram
          : state.telegramSession;

      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const existingMemories = existingAppState?.storyMemories ?? [];
      const dbMemories = existingMemories.filter(Boolean) as StoryMemoryRecord[];
      const weekMemories = getCurrentWeekMemories([
        ...(state.storyMemories ?? []),
        ...dbMemories,
      ]);

      const next: PersistedDataFile = {
        version: 1,
        updatedAt: Math.max(
          mergedWorkspace.updatedAt || 0,
          mergedTelegram.updatedAt || 0,
          Date.now()
        ),
        appState: {
          version: 1,
          telegramSession: mergedTelegram,
          workspace: mergedWorkspace,
          storyMemories: weekMemories,
        },
        lastPublishedAt: Math.max(
          existing?.lastPublishedAt ?? 0,
          mergedWorkspace.publisherConfig.lastPublishedAt ?? 0
        ),
        publishClaims: existing?.publishClaims ?? {},
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects: existing?.mediaObjects ?? {},
      };

      await this.persistDataFile(next);
      return true;
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  async loadPublishedWatermark(): Promise<number> {
    try {
      const data = this.readFileSync();
      const workspaceValue = Number(
        data?.appState?.workspace?.publisherConfig?.lastPublishedAt ?? 0
      );
      const claims = data?.publishClaims ?? {};
      let claimValue = 0;
      for (const c of Object.values(claims)) {
        if (c.state === 'sent' && typeof c.claimed_at === 'number') {
          claimValue = Math.max(claimValue, c.claimed_at);
        }
      }
      const value = Math.max(
        Number.isFinite(workspaceValue) ? workspaceValue : 0,
        claimValue
      );
      return value > 0 ? value : 0;
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return 0;
    }
  }

  async setPublishedWatermark(lastPublishedAt: number): Promise<void> {
    if (!(lastPublishedAt > 0)) return;
    try {
      const existing = this.readFileSync();
      const next: PersistedDataFile = {
        version: 1,
        updatedAt: Date.now(),
        appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
        lastPublishedAt,
        publishClaims: existing?.publishClaims ?? {},
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects: existing?.mediaObjects ?? {},
      };
      if (next.appState?.workspace) {
        next.appState.workspace.publisherConfig.lastPublishedAt = lastPublishedAt;
        next.appState.workspace.updatedAt = Date.now();
      }
      await this.persistDataFile(next);
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  loadPublishClaims(): Record<
    string,
    { state: string; claimed_at: number; message_id?: number | null }
  > {
    try {
      const data = this.readFileSync();
      return data?.publishClaims && typeof data.publishClaims === 'object'
        ? { ...data.publishClaims }
        : {};
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return {};
    }
  }

  async savePublishClaims(
    claims: Record<
      string,
      { state: string; claimed_at: number; message_id?: number | null }
    >
  ): Promise<void> {
    try {
      const existing = this.readFileSync();
      const next: PersistedDataFile = {
        version: 1,
        updatedAt: Date.now(),
        appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
        lastPublishedAt: existing?.lastPublishedAt ?? 0,
        publishClaims: claims,
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects: existing?.mediaObjects ?? {},
      };
      await this.persistDataFile(next);
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  async tryClaimPublish(
    claimKey: string,
    options: { staleMs?: number; retryMs?: number } = {}
  ): Promise<{ claimed: boolean; alreadySent: boolean }> {
    const staleMs = options.staleMs ?? 180_000;
    const retryMs = options.retryMs ?? 600_000;
    const now = Date.now();
    const identity = claimKey.includes(':') ? claimKey.slice(claimKey.indexOf(':') + 1) : claimKey;

    try {
      const existing = this.readFileSync();
      const claims = existing?.publishClaims ?? {};

      for (const [key, c] of Object.entries(claims)) {
        if (key !== claimKey && !key.endsWith(`:${identity}`)) continue;
        if (c.state === 'sent') {
          return { claimed: false, alreadySent: true };
        }
        if (c.state === 'sending' && typeof c.claimed_at === 'number' && now - c.claimed_at < staleMs) {
          return { claimed: false, alreadySent: false };
        }
        if (
          (c.state === 'failed' || c.state === 'uncertain') &&
          typeof c.claimed_at === 'number' &&
          now - c.claimed_at < retryMs
        ) {
          return { claimed: false, alreadySent: false };
        }
      }

      const nextClaims: Record<string, { state: string; claimed_at: number; message_id?: number | null }> = {
        ...claims,
        [claimKey]: { state: 'sending', claimed_at: now },
      };

      const next: PersistedDataFile = {
        version: 1,
        updatedAt: now,
        appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
        lastPublishedAt: existing?.lastPublishedAt ?? 0,
        publishClaims: nextClaims,
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects: existing?.mediaObjects ?? {},
      };
      await this.persistDataFile(next);

      return { claimed: true, alreadySent: false };
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return { claimed: false, alreadySent: false };
    }
  }

  async markPublishClaimSent(claimKey: string, messageId?: number | null): Promise<void> {
    try {
      const existing = this.readFileSync();
      const claims = { ...(existing?.publishClaims ?? {}) };
      claims[claimKey] = { state: 'sent', claimed_at: Date.now(), message_id: messageId ?? null };
      const next: PersistedDataFile = {
        version: 1,
        updatedAt: Date.now(),
        appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
        lastPublishedAt: existing?.lastPublishedAt ?? 0,
        publishClaims: claims,
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects: existing?.mediaObjects ?? {},
      };
      await this.persistDataFile(next);
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  async markPublishClaimFailed(claimKey: string): Promise<void> {
    try {
      const existing = this.readFileSync();
      const claims = { ...(existing?.publishClaims ?? {}) };
      const cur = claims[claimKey];
      if (cur && cur.state === 'sending') {
        claims[claimKey] = { ...cur, state: 'failed', claimed_at: Date.now() };
        const next: PersistedDataFile = {
          version: 1,
          updatedAt: Date.now(),
          appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
          lastPublishedAt: existing?.lastPublishedAt ?? 0,
          publishClaims: claims,
          clientSessions: existing?.clientSessions ?? {},
          mediaObjects: existing?.mediaObjects ?? {},
        };
        await this.persistDataFile(next);
      }
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  async getClientSession(sessionId: string): Promise<ClientSessionRecord | null> {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    const map = this.loadClientSessionsFromFile();
    const rec = map.get(cleanId);
    if (rec) return rec;
    return null;
  }

  async upsertClientSession(record: ClientSessionRecord): Promise<ClientSessionRecord> {
    const normalized: ClientSessionRecord = {
      ...record,
      composerDraft: normalizeComposerDraft(record.composerDraft),
      updatedAt: Date.now(),
    };
    const map = this.loadClientSessionsFromFile();
    map.set(normalized.sessionId, normalized);
    await this.flushClientSessions();
    return normalized;
  }

  async updateClientPreferences(
    sessionId: string,
    patch: { darkMode?: boolean; composerDraft?: ComposerSessionDraft }
  ): Promise<ClientSessionRecord | null> {
    const existing = await this.getClientSession(sessionId);
    if (!existing) return null;
    const updated: ClientSessionRecord = {
      ...existing,
      ...(typeof patch.darkMode === 'boolean' ? { darkMode: patch.darkMode } : {}),
      ...(patch.composerDraft !== undefined
        ? { composerDraft: normalizeComposerDraft(patch.composerDraft) }
        : {}),
      updatedAt: Date.now(),
    };
    return this.upsertClientSession(updated);
  }

  async deleteClientSession(sessionId: string): Promise<void> {
    const cleanId = sessionId.trim();
    if (!cleanId) return;
    const map = this.loadClientSessionsFromFile();
    map.delete(cleanId);
    await this.flushClientSessions();
  }

  async saveMediaBuffer(params: {
    buffer: Buffer;
    mimeType: string;
    originalName?: string;
  }): Promise<{ fileName: string; url: string; mimeType: string; sizeBytes: number }> {
    await fs.promises.mkdir(this.mediaDir, { recursive: true });
    const ext = extensionForMime(params.mimeType, params.originalName);
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
    const fileName = `m-${id}${ext}`;
    const filePath = path.join(this.mediaDir, fileName);
    await fs.promises.writeFile(filePath, params.buffer, { mode: 0o600 });

    try {
      const existing = this.readFileSync();
      const mediaObjects = { ...(existing?.mediaObjects ?? {}) };
      mediaObjects[fileName] = {
        mime_type: params.mimeType,
        size_bytes: params.buffer.length,
        created_at: Date.now(),
      };
      const next: PersistedDataFile = {
        version: 1,
        updatedAt: Date.now(),
        appState: existing?.appState ?? createEmptyPersistedAppStateInline(),
        lastPublishedAt: existing?.lastPublishedAt ?? 0,
        publishClaims: existing?.publishClaims ?? {},
        clientSessions: existing?.clientSessions ?? {},
        mediaObjects,
      };
      await this.persistDataFile(next);
    } catch {
      // Media record is advisory; file write already succeeded.
    }

    return {
      fileName,
      url: `/api/media/stored/${encodeURIComponent(fileName)}`,
      mimeType: params.mimeType,
      sizeBytes: params.buffer.length,
    };
  }

  async readMediaFile(
    rawFileName: string
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const cleanName = path.basename((rawFileName || '').trim());
    if (!cleanName || !/^[a-zA-Z0-9._-]+$/.test(cleanName)) {
      return null;
    }
    const filePath = path.join(this.mediaDir, cleanName);
    try {
      if (!fs.existsSync(filePath)) return null;
      const buffer = await fs.promises.readFile(filePath);
      return { buffer, mimeType: mimeForExtension(cleanName) };
    } catch {
      return null;
    }
  }

  private getReinforcementFilePath(): string {
    return path.join(path.dirname(this.filePath), 'reinforcement-rules.json');
  }

  loadReinforcementRules(): { initialized: boolean; rules: unknown[] } {
    try {
      const target = this.getReinforcementFilePath();
      if (!fs.existsSync(target)) {
        return { initialized: false, rules: [] };
      }
      const raw = fs.readFileSync(target, 'utf-8');
      if (!raw.trim()) return { initialized: false, rules: [] };
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return { initialized: true, rules: parsed };
      }
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { rules?: unknown[] }).rules)) {
        return {
          initialized: true,
          rules: (parsed as { rules: unknown[] }).rules,
        };
      }
      return { initialized: false, rules: [] };
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return { initialized: false, rules: [] };
    }
  }

  async saveReinforcementRules(rules: unknown[]): Promise<void> {
    const target = this.getReinforcementFilePath();
    const dir = path.dirname(target);
    const snapshot = JSON.stringify(
      { version: 1, updatedAt: Date.now(), rules },
      null,
      2
    );
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 });
      await fs.promises.rename(tmp, target);
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  private getAgiReflectionsFilePath(): string {
    return path.join(path.dirname(this.filePath), 'agi-reflections.json');
  }

  loadAgiReflections(): unknown[] {
    try {
      const target = this.getAgiReflectionsFilePath();
      if (!fs.existsSync(target)) return [];
      const raw = fs.readFileSync(target, 'utf-8');
      if (!raw.trim()) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed;
      if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { reflections?: unknown[] }).reflections)
      ) {
        return (parsed as { reflections: unknown[] }).reflections;
      }
      return [];
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
      return [];
    }
  }

  async saveAgiReflections(reflections: unknown[]): Promise<void> {
    const target = this.getAgiReflectionsFilePath();
    const dir = path.dirname(target);
    const snapshot = JSON.stringify(
      { version: 1, updatedAt: Date.now(), reflections },
      null,
      2
    );
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 });
      await fs.promises.rename(tmp, target);
    } catch (err) {
      this.lastDiskError = err instanceof Error ? err.message : String(err);
    }
  }

  close(): void {
    // No native handle to close.
  }
}

function createEmptyPersistedAppStateInline(): PersistedAppState {
  return {
    version: 1,
    telegramSession: {
      runtimeSessionString: null,
      invalidatedSessionHashes: [],
      sessionWiped: false,
      loggedOutManually: false,
      cachedOwnerProfile: null,
      updatedAt: 0,
    },
    workspace: {
      admins: [],
      channels: [],
      posts: [],
      rawQueue: [],
      triagedQueue: [],
      lastTriageAt: 0,
      drafts: [],
      publisherConfig: {
        targetChannel: '@united_editor',
        channelTitle: '@united_editor',
        channelVerified: false,
        botIsAdmin: false,
        scheduleInstruction: '',
        defaultGapMinutes: 15,
        workingHoursStartHour: 8,
        workingHoursEndHour: 23,
        workingTimezone: 'Africa/Addis_Ababa',
        lastPublishedAt: 0,
        autonomousPostEnabled: false,
      },
      adminGroup: { name: 'Admins Group', avatarUrl: null, pinnedMessage: null },
      groupMessages: [],
      messagesByAdmin: {},
      pinnedByAdmin: {},
      deletedPostIds: [],
      deletedDraftIds: [],
      updatedAt: 0,
    },
    storyMemories: [],
  };
}

export const diskStorage = new DiskStorageBackend();
