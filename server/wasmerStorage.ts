import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { ComposerSessionDraft } from '../src/types.js';
import type { PersistedAppState } from './sessionStore.js';
import { getCurrentWeekMemories, type StoryMemoryRecord } from './storyMemory.js';

const { Pool } = pg;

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

export interface PgConnectionConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  isLocalHost: boolean;
}

export function resolvePostgresConfig(
  env: NodeJS.ProcessEnv = process.env
): PgConnectionConfig | null {
  const connectionString = (env.DATABASE_URL || '').trim();
  if (connectionString) {
    const isLocalHost =
      /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(connectionString);
    return { connectionString, isLocalHost };
  }

  const host = (env.DB_HOST || env.PGHOST || '').trim();
  const database = (env.DB_NAME || env.PGDATABASE || '').trim();
  const user = (env.DB_USERNAME || env.PGUSER || '').trim();
  const password = (env.DB_PASSWORD || env.PGPASSWORD || '').trim();
  const portRaw = (env.DB_PORT || env.PGPORT || '5432').trim();
  const port = Number.parseInt(portRaw, 10);

  if (!host || !database || !user) {
    return null;
  }

  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 5432,
    database,
    user,
    password,
    isLocalHost,
  };
}

export function isWasmerPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(resolvePostgresConfig(env));
}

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
    // Fallback to local workspace .data directory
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

function resolveClientSessionsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveVolumeStorageDir(env), 'client-sessions.json');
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

class WasmerStorageBackend {
  private pool: pg.Pool | null = null;
  private poolInitPromise: Promise<pg.Pool | null> | null = null;
  private lastPoolAttemptAt = 0;
  private lastPgError: string | null = null;
  private pgConnected = false;
  private diskSessionsCache: Map<string, ClientSessionRecord> | null = null;
  private diskSessionsWriteQueue: Promise<void> = Promise.resolve();

  private createPoolInstance(cfg: PgConnectionConfig, useSsl: boolean): pg.Pool {
    const sslOption = useSsl ? { rejectUnauthorized: false } : false;
    if (cfg.connectionString) {
      return new Pool({
        connectionString: cfg.connectionString,
        ssl: sslOption,
        max: 5,
        idleTimeoutMillis: 15_000,
        connectionTimeoutMillis: 4_500,
      });
    }
    return new Pool({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: sslOption,
      max: 5,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 4_500,
    });
  }

  private async ensureTables(pool: pg.Pool): Promise<void> {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ja_app_state (
        id TEXT PRIMARY KEY,
        telegram_session_json JSONB NOT NULL,
        workspace_json JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ja_story_memories (
        id TEXT PRIMARY KEY,
        post_id TEXT,
        story_key TEXT NOT NULL,
        story_thread_id TEXT NOT NULL,
        channel_handle TEXT NOT NULL,
        posted_at_ms BIGINT NOT NULL,
        published_to_channel BOOLEAN NOT NULL DEFAULT FALSE,
        record_json JSONB NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ja_story_memories_created_at
        ON ja_story_memories (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ja_story_memories_thread
        ON ja_story_memories (story_thread_id);

      CREATE TABLE IF NOT EXISTS ja_client_sessions (
        session_id TEXT PRIMARY KEY,
        invite_code TEXT NOT NULL,
        role TEXT NOT NULL,
        admin_id TEXT,
        dark_mode BOOLEAN NOT NULL DEFAULT TRUE,
        composer_json JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ja_media_objects (
        file_name TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at BIGINT NOT NULL
      );
    `);
  }

  async getPool(): Promise<pg.Pool | null> {
    if (this.pool) {
      return this.pool;
    }
    const cfg = resolvePostgresConfig();
    if (!cfg) {
      return null;
    }
    if (this.poolInitPromise) {
      return this.poolInitPromise;
    }
    const now = Date.now();
    if (now - this.lastPoolAttemptAt < 10_000) {
      return null;
    }
    this.lastPoolAttemptAt = now;

    this.poolInitPromise = (async () => {
      const preferSsl =
        process.env.DB_SSL === 'true'
          ? true
          : process.env.DB_SSL === 'false'
            ? false
            : !cfg.isLocalHost;

      const tryModes = preferSsl ? [true, false] : [false, true];
      for (const sslMode of tryModes) {
        const candidate = this.createPoolInstance(cfg, sslMode);
        try {
          await candidate.query('SELECT 1');
          await this.ensureTables(candidate);
          candidate.on('error', (err) => {
            this.lastPgError = err instanceof Error ? err.message : String(err);
          });
          this.pool = candidate;
          this.pgConnected = true;
          this.lastPgError = null;
          return candidate;
        } catch (err) {
          this.lastPgError = err instanceof Error ? err.message : String(err);
          await candidate.end().catch(() => {});
        }
      }
      this.pgConnected = false;
      return null;
    })().finally(() => {
      this.poolInitPromise = null;
    });

    return this.poolInitPromise;
  }

  getStatus(): {
    postgresConfigured: boolean;
    postgresConnected: boolean;
    lastPostgresError: string | null;
    volumeDir: string;
    mediaDir: string;
  } {
    return {
      postgresConfigured: isWasmerPostgresConfigured(),
      postgresConnected: this.pgConnected,
      lastPostgresError: this.lastPgError,
      volumeDir: resolveVolumeStorageDir(),
      mediaDir: resolveMediaStorageDir(),
    };
  }

  async loadAppStateFromPostgres(): Promise<Partial<PersistedAppState> | null> {
    const pool = await this.getPool();
    if (!pool) return null;
    try {
      const [appRes, memRes] = await Promise.all([
        pool.query<{
          telegram_session_json: unknown;
          workspace_json: unknown;
        }>(
          `SELECT telegram_session_json, workspace_json FROM ja_app_state WHERE id = 'default' LIMIT 1`
        ),
        pool.query<{ record_json: unknown }>(
          `SELECT record_json FROM ja_story_memories WHERE created_at >= $1 ORDER BY created_at DESC LIMIT 500`,
          [Date.now() - 7 * 24 * 60 * 60 * 1000]
        ),
      ]);

      const row = appRes.rows[0];
      const memories = memRes.rows
        .map((r) => r.record_json as StoryMemoryRecord)
        .filter(Boolean);

      if (!row && memories.length === 0) {
        return null;
      }

      return {
        version: 1,
        ...(row
          ? {
              telegramSession: row.telegram_session_json as PersistedAppState['telegramSession'],
              workspace: row.workspace_json as PersistedAppState['workspace'],
            }
          : {}),
        ...(memories.length > 0 ? { storyMemories: memories } : {}),
      };
    } catch (err) {
      this.lastPgError = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  async saveAppStateToPostgres(state: PersistedAppState): Promise<boolean> {
    const pool = await this.getPool();
    if (!pool) return false;
    const client = await pool.connect().catch(() => null);
    if (!client) return false;

    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO ja_app_state (id, telegram_session_json, workspace_json, updated_at)
         VALUES ('default', $1::jsonb, $2::jsonb, $3)
         ON CONFLICT (id) DO UPDATE SET
           telegram_session_json = EXCLUDED.telegram_session_json,
           workspace_json = EXCLUDED.workspace_json,
           updated_at = EXCLUDED.updated_at`,
        [
          JSON.stringify(state.telegramSession),
          JSON.stringify(state.workspace),
          Math.max(state.workspace.updatedAt || 0, state.telegramSession.updatedAt || 0, Date.now()),
        ]
      );

      const weekMemories = getCurrentWeekMemories(state.storyMemories ?? []);
      const activeIds = weekMemories.map((m) => m.id);

      if (activeIds.length > 0) {
        await client.query(
          `DELETE FROM ja_story_memories WHERE NOT (id = ANY($1::text[]))`,
          [activeIds]
        );
        for (const mem of weekMemories) {
          await client.query(
            `INSERT INTO ja_story_memories (
               id, post_id, story_key, story_thread_id, channel_handle,
               posted_at_ms, published_to_channel, record_json, created_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
             ON CONFLICT (id) DO UPDATE SET
               post_id = EXCLUDED.post_id,
               story_key = EXCLUDED.story_key,
               story_thread_id = EXCLUDED.story_thread_id,
               channel_handle = EXCLUDED.channel_handle,
               posted_at_ms = EXCLUDED.posted_at_ms,
               published_to_channel = EXCLUDED.published_to_channel,
               record_json = EXCLUDED.record_json,
               created_at = EXCLUDED.created_at`,
            [
              mem.id,
              mem.postId ?? null,
              mem.storyKey,
              mem.storyThreadId,
              mem.channelHandle,
              Math.floor(mem.postedAtMs ?? mem.createdAt),
              Boolean(mem.publishedToChannel),
              JSON.stringify(mem),
              Math.floor(mem.createdAt),
            ]
          );
        }
      } else {
        await client.query(`DELETE FROM ja_story_memories`);
      }

      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      this.lastPgError = err instanceof Error ? err.message : String(err);
      return false;
    } finally {
      client.release();
    }
  }

  private loadDiskClientSessions(): Map<string, ClientSessionRecord> {
    if (this.diskSessionsCache) {
      return this.diskSessionsCache;
    }
    const map = new Map<string, ClientSessionRecord>();
    try {
      const filePath = resolveClientSessionsFilePath();
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        if (raw.trim()) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object') {
            for (const [sid, val] of Object.entries(parsed)) {
              const norm = normalizeClientSessionRecord(sid, val);
              if (norm) map.set(sid, norm);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt disk sessions file
    }
    this.diskSessionsCache = map;
    return map;
  }

  private flushDiskClientSessions(): Promise<void> {
    const map = this.loadDiskClientSessions();
    const entries = Array.from(map.entries())
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 200);
    const snapshot = JSON.stringify(Object.fromEntries(entries));
    const targetPath = resolveClientSessionsFilePath();

    this.diskSessionsWriteQueue = this.diskSessionsWriteQueue
      .then(async () => {
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        const tmp = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
        await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 });
        await fs.promises.rename(tmp, targetPath);
      })
      .catch(() => {});
    return this.diskSessionsWriteQueue;
  }

  async getClientSession(sessionId: string): Promise<ClientSessionRecord | null> {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;

    const pool = await this.getPool();
    if (pool) {
      try {
        const res = await pool.query<{
          session_id: string;
          invite_code: string;
          role: string;
          admin_id: string | null;
          dark_mode: boolean;
          composer_json: unknown;
          updated_at: string | number;
        }>(
          `SELECT session_id, invite_code, role, admin_id, dark_mode, composer_json, updated_at
           FROM ja_client_sessions WHERE session_id = $1 LIMIT 1`,
          [cleanId]
        );
        const row = res.rows[0];
        if (row) {
          const rec = normalizeClientSessionRecord(row.session_id, {
            inviteCode: row.invite_code,
            role: row.role,
            adminId: row.admin_id ?? undefined,
            darkMode: row.dark_mode,
            composerDraft: row.composer_json,
            updatedAt: Number(row.updated_at),
          });
          if (rec) {
            this.loadDiskClientSessions().set(cleanId, rec);
            return rec;
          }
        }
      } catch (err) {
        this.lastPgError = err instanceof Error ? err.message : String(err);
      }
    }

    return this.loadDiskClientSessions().get(cleanId) ?? null;
  }

  async upsertClientSession(record: ClientSessionRecord): Promise<ClientSessionRecord> {
    const normalized: ClientSessionRecord = {
      ...record,
      composerDraft: normalizeComposerDraft(record.composerDraft),
      updatedAt: Date.now(),
    };

    const diskMap = this.loadDiskClientSessions();
    diskMap.set(normalized.sessionId, normalized);
    await this.flushDiskClientSessions();

    const pool = await this.getPool();
    if (pool) {
      await pool
        .query(
          `INSERT INTO ja_client_sessions (
             session_id, invite_code, role, admin_id, dark_mode, composer_json, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
           ON CONFLICT (session_id) DO UPDATE SET
             invite_code = EXCLUDED.invite_code,
             role = EXCLUDED.role,
             admin_id = EXCLUDED.admin_id,
             dark_mode = EXCLUDED.dark_mode,
             composer_json = EXCLUDED.composer_json,
             updated_at = EXCLUDED.updated_at`,
          [
            normalized.sessionId,
            normalized.inviteCode,
            normalized.role,
            normalized.adminId ?? null,
            normalized.darkMode,
            JSON.stringify(normalized.composerDraft),
            normalized.updatedAt,
          ]
        )
        .catch((err) => {
          this.lastPgError = err instanceof Error ? err.message : String(err);
        });
    }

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

    const diskMap = this.loadDiskClientSessions();
    diskMap.delete(cleanId);
    await this.flushDiskClientSessions();

    const pool = await this.getPool();
    if (pool) {
      await pool
        .query(`DELETE FROM ja_client_sessions WHERE session_id = $1`, [cleanId])
        .catch(() => {});
    }
  }

  async saveMediaBuffer(params: {
    buffer: Buffer;
    mimeType: string;
    originalName?: string;
  }): Promise<{ fileName: string; url: string; mimeType: string; sizeBytes: number }> {
    const mediaDir = resolveMediaStorageDir();
    await fs.promises.mkdir(mediaDir, { recursive: true });
    const ext = extensionForMime(params.mimeType, params.originalName);
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
    const fileName = `m-${id}${ext}`;
    const filePath = path.join(mediaDir, fileName);
    await fs.promises.writeFile(filePath, params.buffer, { mode: 0o600 });

    const pool = await this.getPool();
    if (pool) {
      await pool
        .query(
          `INSERT INTO ja_media_objects (file_name, mime_type, size_bytes, created_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (file_name) DO UPDATE SET
             mime_type = EXCLUDED.mime_type,
             size_bytes = EXCLUDED.size_bytes`,
          [fileName, params.mimeType, params.buffer.length, Date.now()]
        )
        .catch(() => {});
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
    const mediaDir = resolveMediaStorageDir();
    const filePath = path.join(mediaDir, cleanName);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const buffer = await fs.promises.readFile(filePath);
    return {
      buffer,
      mimeType: mimeForExtension(cleanName),
    };
  }
}

export const wasmerStorage = new WasmerStorageBackend();
