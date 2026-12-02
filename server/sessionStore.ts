import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MtprotoUserIdentity } from './telegramClient.js';
import {
  createEmptyWorkspaceState,
  type SharedWorkspaceState,
} from '../src/utils/workspaceSync.js';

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
  };
}

export function normalizePersistedAppState(raw: unknown): PersistedAppState {
  const base = createEmptyPersistedAppState();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const obj = raw as Partial<PersistedAppState>;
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
      updatedAt: typeof rawWs.updatedAt === 'number' ? rawWs.updatedAt : 0,
    };
  }

  return base;
}

function resolveDefaultStorePath(): string {
  if (process.env.JOURNALIST_STATE_FILE?.trim()) {
    return path.resolve(process.env.JOURNALIST_STATE_FILE.trim());
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'journalist-ai-state.json');
  }
  return path.resolve(process.cwd(), '.data', 'journalist-state.json');
}

export class PersistentSessionStore {
  private filePath: string;
  private state: PersistedAppState;
  private writeQueue: Promise<void> = Promise.resolve();
  private loaded = false;

  constructor(customFilePath?: string) {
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

  private scheduleDiskWrite(): Promise<void> {
    const snapshot = JSON.stringify(this.state);
    this.writeQueue = this.writeQueue
      .then(async () => {
        const tryWriteTo = async (targetPath: string) => {
          const dir = path.dirname(targetPath);
          await fs.promises.mkdir(dir, { recursive: true });
          const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
          await fs.promises.writeFile(tmpPath, snapshot, { encoding: 'utf-8', mode: 0o600 });
          await fs.promises.rename(tmpPath, targetPath);
        };

        try {
          await tryWriteTo(this.filePath);
        } catch {
          const fallbackPath = path.join(os.tmpdir(), 'journalist-ai-state.json');
          if (fallbackPath !== this.filePath) {
            this.filePath = fallbackPath;
            await tryWriteTo(fallbackPath).catch(() => {});
          }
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

  async flush(): Promise<void> {
    await this.writeQueue;
  }
}

export const sharedSessionStore = new PersistentSessionStore();
