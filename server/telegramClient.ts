import crypto from 'node:crypto';
import { Api, TelegramClient, sessions } from 'telegram';
import { Logger, LogLevel } from 'telegram/extensions/Logger.js';
import { computeCheck } from 'telegram/Password.js';
import type { MediaItem, PulledTelegramPost } from '../src/types.js';
import {
  extractStandardEmojiFromText,
  normalizeCustomEmojiText,
  replaceMtprotoCustomEmojiEntities,
  type MtprotoCustomEmojiEntityInput,
} from '../src/utils/emojiNormalizer.js';
import { formatRelativeTimeLabel } from '../src/utils/telegramPollParser.js';
import {
  isPermanentTelegramAuthError,
  resolveEffectiveTelegramSession,
} from '../src/utils/workspaceSync.js';
import {
  hashSessionString,
  isRemoteKvConfigured,
  sharedSessionStore,
} from './sessionStore.js';

const { StringSession } = sessions;
const IS_SERVERLESS = Boolean(process.env.VERCEL);

const MAX_CUSTOM_EMOJI_CACHE = 1_000;
const customEmojiAltCache = new Map<string, string>();

function setCachedCustomEmojiAlt(docId: string, alt: string): void {
  if (!docId) return;
  if (customEmojiAltCache.has(docId)) {
    customEmojiAltCache.delete(docId);
  } else if (customEmojiAltCache.size >= MAX_CUSTOM_EMOJI_CACHE) {
    const oldest = customEmojiAltCache.keys().next().value;
    if (oldest !== undefined) customEmojiAltCache.delete(oldest);
  }
  customEmojiAltCache.set(docId, alt);
}

async function resolveMtprotoCustomEmojiAlts(
  client: TelegramClient,
  messages: Api.Message[]
): Promise<void> {
  const missingByKey = new Map<string, Api.MessageEntityCustomEmoji['documentId']>();
  for (const msg of messages) {
    if (!(msg instanceof Api.Message) || !Array.isArray(msg.entities)) continue;
    const rawMsg = typeof msg.message === 'string' ? msg.message : '';
    for (const ent of msg.entities) {
      if (
        !(ent instanceof Api.MessageEntityCustomEmoji) ||
        typeof ent.offset !== 'number' ||
        typeof ent.length !== 'number' ||
        ent.documentId === undefined
      ) {
        continue;
      }
      const slice =
        ent.offset >= 0 && ent.length > 0 && ent.offset + ent.length <= rawMsg.length
          ? rawMsg.slice(ent.offset, ent.offset + ent.length)
          : '';
      // Skip RPC if message text already holds a valid standard Unicode emoji fallback
      if (extractStandardEmojiFromText(slice)) continue;
      const docKey = String(ent.documentId);
      if (!customEmojiAltCache.has(docKey) && !missingByKey.has(docKey)) {
        missingByKey.set(docKey, ent.documentId);
      }
    }
  }

  if (missingByKey.size === 0) return;

  const missingIds = Array.from(missingByKey.entries());
  const BATCH_SIZE = 50;
  for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
    const batch = missingIds.slice(i, i + BATCH_SIZE);
    try {
      const docs = await withTimeout(
        client.invoke(
          new Api.messages.GetCustomEmojiDocuments({
            documentId: batch.map(([, id]) => id),
          })
        ),
        2_500,
        'getCustomEmojiDocuments'
      );
      const returnedDocs = Array.isArray(docs) ? docs : [];
      for (const doc of returnedDocs) {
        if (!(doc instanceof Api.Document)) continue;
        const attrs = Array.isArray(doc.attributes) ? doc.attributes : [];
        const customAttr = attrs.find(
          (attr): attr is Api.DocumentAttributeCustomEmoji =>
            attr instanceof Api.DocumentAttributeCustomEmoji
        );
        const docKey = String(doc.id);
        const altEmoji = extractStandardEmojiFromText(customAttr?.alt) ?? '';
        setCachedCustomEmojiAlt(docKey, altEmoji);
      }
      // Cache empty alt for any requested ID not returned so we don't keep retrying it
      for (const [docKey] of batch) {
        if (!customEmojiAltCache.has(docKey)) {
          setCachedCustomEmojiAlt(docKey, '');
        }
      }
    } catch {
      // Safe fallback: if Telegram refuses or times out, placeholder stripping still handles it cleanly
      break;
    }
  }
}

function extractErrorCodeOrMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err || '');
  const errMsg =
    'errorMessage' in err && typeof err.errorMessage === 'string' ? err.errorMessage : '';
  const msg = 'message' in err && typeof err.message === 'string' ? err.message : '';
  return errMsg || msg;
}

function isClientHealthy(client: TelegramClient | null | undefined): client is TelegramClient {
  if (!client || !client.connected) return false;
  const internal = client as unknown as {
    _destroyed?: boolean;
    _sender?: { isReconnecting?: boolean; userDisconnected?: boolean };
  };
  if (internal._destroyed) return false;
  if (internal._sender?.isReconnecting || internal._sender?.userDisconnected) return false;
  return true;
}

function isIgnorableTypeNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err && typeof err.name === 'string' ? err.name : '';
  const msg = 'message' in err && typeof err.message === 'string' ? err.message : '';
  return (
    name === 'TypeNotFoundError' ||
    msg.includes('Could not find a matching Constructor ID for the TLObject')
  );
}

async function destroyClientSafe(client: TelegramClient | null | undefined): Promise<void> {
  if (!client) return;
  try {
    client.onError = async () => {};
    await client.destroy();
  } catch {
    await client.disconnect().catch(() => {});
  }
}

function recordInvalidatedSession(sessionValue: string | null | undefined) {
  const trimmed = (sessionValue || '').trim();
  if (!trimmed) return;
  const hashed = hashSessionString(trimmed);
  if (hashed && !invalidatedSessionHashes.includes(hashed)) {
    invalidatedSessionHashes = [...invalidatedSessionHashes.slice(-24), hashed];
  }
}

function persistTelegramSessionToStore() {
  void sharedSessionStore.updateTelegramSession((prev) => ({
    ...prev,
    runtimeSessionString,
    invalidatedSessionHashes,
    sessionWiped,
    loggedOutManually,
    cachedOwnerProfile,
    updatedAt: Date.now(),
  }));
}

function configureGramClient(client: TelegramClient): TelegramClient {
  client.setLogLevel(LogLevel.NONE);
  client.onError = async (error: Error) => {
    if (isIgnorableTypeNotFoundError(error)) {
      return;
    }
    const msg = extractErrorCodeOrMessage(error);
    if (isPermanentTelegramAuthError(msg)) {
      const envSession = getEnvSessionString();
      const failingSession = (runtimeSessionString || envSession || '').trim();
      if (/AUTH_KEY_DUPLICATED/i.test(msg) && envSession && !runtimeSessionString) {
        invalidatedEnvSession = envSession;
      }
      recordInvalidatedSession(failingSession);
      lastAuthError = /AUTH_KEY_DUPLICATED/i.test(msg)
        ? 'Telegram revoked this session key (406 AUTH_KEY_DUPLICATED) because another connection used it simultaneously. Sign in once here to issue a dedicated session.'
        : msg;
      runtimeSessionString = null;
      cachedOwnerProfile = null;
      cachedOwnerProfileFetchedAt = 0;
      cachedMeUsername = null;
      if (cachedClient === client) {
        cachedClient = null;
      }
      if (monitorAttachedClient === client) {
        monitorAttachedClient = null;
      }
      persistTelegramSessionToStore();
      await destroyClientSafe(client);
    }
  };
  return client;
}

export interface TelegramCredentialsStatus {
  connected: boolean;
  apiIdConfigured: boolean;
  apiHashConfigured: boolean;
  sessionConfigured: boolean;
  storageMode: 'env' | 'kv' | 'disk' | 'none';
  hasEnvSession: boolean;
  activeUsername: string | null;
  lastMonitoredEventAt: number | null;
  error: string | null;
}

export interface MtprotoUserIdentity {
  id: string;
  telegramId: string;
  username: string;
  name: string;
  phone?: string;
  bio: string;
  avatarUrl: string | null;
  verified: boolean;
  lastSeen: string;
  fetchedFromTelegram: true;
}

export type TelegramDeliveryType =
  | 'app'
  | 'sms'
  | 'call'
  | 'flash_call'
  | 'missed_call'
  | 'fragment'
  | 'email'
  | 'firebase'
  | 'other';

export interface TelegramCodeDeliveryInfo {
  isCodeViaApp: boolean;
  deliveryType: TelegramDeliveryType;
  deliveryLabel: string;
  nextDeliveryType: TelegramDeliveryType | null;
  timeoutSeconds: number;
  codeLength: number;
  emailPattern?: string;
}

interface PendingAuthFlow {
  mode: 'phone' | 'qr';
  client: TelegramClient;
  phoneNumber: string;
  phoneCodeHash: string;
  isCodeViaApp: boolean;
  stage: 'code' | 'qr' | 'password';
  passwordHint: string;
  createdAt: number;
}

export type TelegramUpdateNotice = {
  channels: string[];
  ts: number;
};

const AUTH_FLOW_TTL_MS = 10 * 60_000;
const ENTITY_CACHE_TTL_MS = 10 * 60_000;
const pendingAuthFlows = new Map<string, PendingAuthFlow>();
const resolvedEntityIdToUsername = new Map<string, string>();
type ResolvedTelegramEntity = Awaited<
  ReturnType<(c: TelegramClient, key: string) => ReturnType<TelegramClient['getEntity']>>
> extends (infer U)[]
  ? U
  : Awaited<ReturnType<TelegramClient['getEntity']>>;
const resolvedEntityCache = new Map<
  string,
  { entity: ResolvedTelegramEntity; cachedAt: number }
>();
let cachedDialogEntities: { entities: ResolvedTelegramEntity[]; cachedAt: number } | null = null;
const updateSubscribers = new Set<(notice: TelegramUpdateNotice) => void>();

const initialPersistedTg = sharedSessionStore.loadSync().telegramSession;
let runtimeSessionString: string | null = initialPersistedTg.runtimeSessionString;
let invalidatedEnvSession: string | null = null;
let invalidatedSessionHashes: string[] = [...initialPersistedTg.invalidatedSessionHashes];
let sessionWiped = initialPersistedTg.sessionWiped;
let loggedOutManually = initialPersistedTg.loggedOutManually;
let cachedClient: TelegramClient | null = null;
let connectingPromise: Promise<TelegramClient | null> | null = null;
let mtprotoLifecycleQueue: Promise<unknown> = Promise.resolve();
let lastAuthError: string | null = null;
let cachedMeUsername: string | null =
  initialPersistedTg.cachedOwnerProfile?.username?.startsWith('@')
    ? initialPersistedTg.cachedOwnerProfile.username
    : null;
let cachedOwnerProfile: MtprotoUserIdentity | null = initialPersistedTg.cachedOwnerProfile;
let cachedOwnerProfileFetchedAt = initialPersistedTg.cachedOwnerProfile ? Date.now() : 0;
let inFlightMeProfile: Promise<MtprotoUserIdentity | null> | null = null;
let lastMonitoredEventAt: number | null = null;
let monitorAttachedClient: TelegramClient | null = null;
let lastMtprotoActivityAt = Date.now();
const MTPROTO_IDLE_DESTROY_MS = 10 * 60_000;

const mediaCache = new Map<string, { buffer: Buffer; contentType: string; cachedAt: number }>();
const MAX_MEDIA_CACHE = 60;

function touchMtprotoActivity() {
  lastMtprotoActivityAt = Date.now();
}

function withMtprotoLock<T>(task: () => Promise<T>): Promise<T> {
  const run = mtprotoLifecycleQueue.then(task, task);
  mtprotoLifecycleQueue = run.catch(() => {});
  return run;
}

function getEnvSessionString(): string {
  return (
    process.env.TELEGRAM_SESSION ||
    process.env.SESSION_STRING ||
    process.env.TELEGRAM_STRING_SESSION ||
    ''
  ).trim();
}

export async function syncSessionStateFromRemoteIfNeeded(): Promise<void> {
  const updated = await sharedSessionStore.hydrateFromRemoteOnce();
  if (!updated) return;
  const loaded = sharedSessionStore.getState().telegramSession;
  invalidatedSessionHashes = Array.from(
    new Set([...invalidatedSessionHashes, ...loaded.invalidatedSessionHashes])
  ).slice(-25);
  if (loaded.sessionWiped) {
    sessionWiped = true;
    loggedOutManually = true;
    runtimeSessionString = null;
  } else if (loaded.runtimeSessionString && !runtimeSessionString) {
    const h = hashSessionString(loaded.runtimeSessionString);
    if (!invalidatedSessionHashes.includes(h)) {
      runtimeSessionString = loaded.runtimeSessionString;
      sessionWiped = false;
      loggedOutManually = false;
    }
  }
  if (!cachedOwnerProfile && loaded.cachedOwnerProfile) {
    cachedOwnerProfile = loaded.cachedOwnerProfile;
    cachedOwnerProfileFetchedAt = Date.now();
    if (loaded.cachedOwnerProfile.username?.startsWith('@')) {
      cachedMeUsername = loaded.cachedOwnerProfile.username;
    }
  }
}

export function isSessionStringInvalidated(sessionStr: string | null | undefined): boolean {
  const clean = (sessionStr || '').trim();
  if (!clean) return false;
  if (sessionWiped || loggedOutManually) return true;
  if (invalidatedEnvSession && clean === invalidatedEnvSession) return true;
  const h = hashSessionString(clean);
  return Boolean(h && invalidatedSessionHashes.includes(h));
}

export function rehydrateRuntimeSessionFromBackup(sessionStr: string | null | undefined): boolean {
  const clean = (sessionStr || '').trim();
  if (!clean) return false;
  if (isSessionStringInvalidated(clean)) {
    return false;
  }
  const active = getActiveSessionString();
  if (active) {
    return false;
  }
  runtimeSessionString = clean;
  sessionWiped = false;
  loggedOutManually = false;
  lastAuthError = null;
  persistTelegramSessionToStore();
  return true;
}

export function getPersistedOwnerProfile(): MtprotoUserIdentity | null {
  return cachedOwnerProfile;
}

export function subscribeTelegramUpdates(
  listener: (notice: TelegramUpdateNotice) => void
): () => void {
  updateSubscribers.add(listener);
  return () => {
    updateSubscribers.delete(listener);
  };
}

export function notifyTelegramChannelUpdate(channels: string[]) {
  if (channels.length === 0 || updateSubscribers.size === 0) return;
  const notice: TelegramUpdateNotice = { channels, ts: Date.now() };
  lastMonitoredEventAt = notice.ts;
  for (const listener of updateSubscribers) {
    try {
      listener(notice);
    } catch {
      // Ignore individual SSE subscriber errors
    }
  }
}

function setMediaCache(key: string, buffer: Buffer, contentType: string) {
  if (mediaCache.size >= MAX_MEDIA_CACHE) {
    const oldestKey = mediaCache.keys().next().value;
    if (oldestKey) mediaCache.delete(oldestKey);
  }
  mediaCache.set(key, { buffer, contentType, cachedAt: Date.now() });
}

function cleanupExpiredAuthFlows() {
  const now = Date.now();
  for (const [flowId, flow] of pendingAuthFlows.entries()) {
    if (now - flow.createdAt > AUTH_FLOW_TTL_MS) {
      pendingAuthFlows.delete(flowId);
      void destroyClientSafe(flow.client);
    }
  }
}

function extractPeerChannelKeys(update: unknown): string[] | null {
  if (!update || typeof update !== 'object') return null;

  const mapId = (idVal: unknown): string | null => {
    if (idVal === null || idVal === undefined) return null;
    const key = String(idVal);
    return resolvedEntityIdToUsername.get(key) ?? null;
  };

  if (
    update instanceof Api.UpdateNewChannelMessage ||
    update instanceof Api.UpdateEditChannelMessage ||
    update instanceof Api.UpdateNewMessage ||
    update instanceof Api.UpdateEditMessage
  ) {
    const msg = update.message;
    if (msg instanceof Api.Message && msg.peerId) {
      if (msg.peerId instanceof Api.PeerChannel) {
        const mapped = mapId(msg.peerId.channelId);
        return mapped ? [mapped] : ['*'];
      }
      if (msg.peerId instanceof Api.PeerChat) {
        const mapped = mapId(msg.peerId.chatId);
        return mapped ? [mapped] : ['*'];
      }
      if (msg.peerId instanceof Api.PeerUser) {
        const mapped = mapId(msg.peerId.userId);
        return mapped ? [mapped] : ['*'];
      }
    }
    return ['*'];
  }

  if (update instanceof Api.UpdateShortChatMessage) {
    const mapped = mapId(update.chatId);
    return mapped ? [mapped] : ['*'];
  }

  if (update instanceof Api.UpdateShortMessage) {
    return ['*'];
  }

  return null;
}

function attachMonitoringListener(client: TelegramClient) {
  if (monitorAttachedClient === client) return;
  monitorAttachedClient = client;
  client.addEventHandler((event: unknown) => {
    const ts = Date.now();
    lastMonitoredEventAt = ts;
    const channels = extractPeerChannelKeys(event);
    if (channels && channels.length > 0 && updateSubscribers.size > 0) {
      const notice: TelegramUpdateNotice = { channels, ts };
      for (const listener of updateSubscribers) {
        try {
          listener(notice);
        } catch {
          // Ignore individual SSE subscriber errors
        }
      }
    }
  });
}

function formatTelegramError(err: unknown, fallback: string): string {
  const msg =
    (err && typeof err === 'object' && 'errorMessage' in err && typeof err.errorMessage === 'string'
      ? err.errorMessage
      : err instanceof Error
        ? err.message
        : '') || '';

  if (msg === 'PHONE_NUMBER_INVALID') {
    return 'Invalid phone number. Include your country code (for example +251...).';
  }
  if (msg === 'PHONE_NUMBER_BANNED') {
    return 'This Telegram phone number is restricted.';
  }
  if (msg === 'PHONE_CODE_INVALID') {
    return 'The verification code is incorrect. Please check and try again.';
  }
  if (msg === 'PHONE_CODE_EXPIRED') {
    return 'The verification code has expired. Tap Resend code to request a new one.';
  }
  if (msg === 'PASSWORD_HASH_INVALID') {
    return 'Incorrect two-step verification password. Please try again.';
  }
  if (msg === 'SEND_CODE_UNAVAILABLE') {
    return 'Telegram could not switch to an SMS or call fallback for this number. Try requesting a fresh Telegram app code or sign in with QR code.';
  }
  if (/AUTH_KEY_DUPLICATED/i.test(msg)) {
    return 'Your Telegram session authorization key was duplicated on another connection. Please re-authenticate with your phone number.';
  }
  if (msg.startsWith('FLOOD_WAIT_')) {
    const seconds = Number.parseInt(msg.replace('FLOOD_WAIT_', ''), 10);
    return Number.isFinite(seconds)
      ? `Telegram rate limit reached. Please wait ${seconds} seconds before retrying.`
      : 'Telegram rate limit reached. Please wait a moment and try again.';
  }
  if (msg === 'API_ID_INVALID') {
    return 'Telegram API ID or API Hash is invalid.';
  }
  return msg ? `${fallback} (${msg})` : fallback;
}

export function getTelegramCredentialsPresence() {
  const apiIdRaw = (process.env.TELEGRAM_API_ID || process.env.API_ID || '').trim();
  const apiHash = (process.env.TELEGRAM_API_HASH || process.env.API_HASH || '').trim();
  const envSession = getEnvSessionString();
  const session = resolveEffectiveTelegramSession({
    runtimeSessionString,
    envSessionString: envSession,
    invalidatedEnvSession,
    invalidatedSessionHashes,
    hashFn: hashSessionString,
    sessionWiped,
    loggedOutManually,
  });
  const apiId = Number.parseInt(apiIdRaw, 10);

  let storageMode: 'env' | 'kv' | 'disk' | 'none' = 'none';
  if (session) {
    if (envSession && session === envSession) {
      storageMode = 'env';
    } else if (isRemoteKvConfigured()) {
      storageMode = 'kv';
    } else {
      storageMode = 'disk';
    }
  }

  return {
    apiIdConfigured: Number.isFinite(apiId) && apiId > 0,
    apiHashConfigured: apiHash.length > 0,
    sessionConfigured: session.length > 0,
    storageMode,
    hasEnvSession: envSession.length > 0,
    apiId,
    apiHash,
    session,
  };
}

export function getActiveSessionString(): string | null {
  const creds = getTelegramCredentialsPresence();
  return creds.session || null;
}

async function resetCachedMtprotoClientLocked(staleClient?: TelegramClient | null) {
  const target = staleClient ?? cachedClient;
  if (cachedClient === target) {
    cachedClient = null;
  }
  if (monitorAttachedClient === target) {
    monitorAttachedClient = null;
  }
  resolvedEntityCache.clear();
  cachedDialogEntities = null;
  if (target) {
    await destroyClientSafe(target);
  }
}

async function resetCachedMtprotoClient(staleClient?: TelegramClient | null) {
  return withMtprotoLock(async () => {
    await resetCachedMtprotoClientLocked(staleClient);
  });
}

export async function releaseServerlessMtprotoClient(): Promise<void> {
  if (!IS_SERVERLESS) return;
  await resetCachedMtprotoClient();
}

function normalizeDialogLookupKey(value: string): string {
  return value.replace(/^@+/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function findEntityInDialogs(
  client: TelegramClient,
  rawTarget: string
): Promise<ResolvedTelegramEntity | null> {
  const cleanKey = rawTarget.replace(/^@+/, '').trim().toLowerCase();
  const compactKey = normalizeDialogLookupKey(rawTarget);
  if (!cleanKey && !compactKey) return null;

  if (!cachedDialogEntities || Date.now() - cachedDialogEntities.cachedAt > 5 * 60_000) {
    const dialogs = await withTimeout(client.getDialogs({ limit: 100 }), 8_000, 'getDialogs').catch(
      () => []
    );
    const entities: ResolvedTelegramEntity[] = [];
    for (const dlg of dialogs) {
      if (dlg && typeof dlg === 'object' && 'entity' in dlg && dlg.entity) {
        entities.push(dlg.entity as ResolvedTelegramEntity);
      }
    }
    cachedDialogEntities = { entities, cachedAt: Date.now() };
  }

  for (const entity of cachedDialogEntities.entities) {
    if (entity instanceof Api.Channel || entity instanceof Api.Chat) {
      const username =
        entity instanceof Api.Channel && typeof entity.username === 'string'
          ? entity.username.toLowerCase()
          : '';
      const title = typeof entity.title === 'string' ? entity.title.toLowerCase() : '';
      if (
        (username && username === cleanKey) ||
        (title && (title === cleanKey || (compactKey && normalizeDialogLookupKey(title) === compactKey)))
      ) {
        return entity;
      }
    } else if (entity instanceof Api.User) {
      const username = typeof entity.username === 'string' ? entity.username.toLowerCase() : '';
      if (username && username === cleanKey) {
        return entity;
      }
    }
  }
  return null;
}

async function resolveChannelEntityCached(
  client: TelegramClient,
  cleanChannel: string
): Promise<ResolvedTelegramEntity> {
  const key = cleanChannel.replace(/^@+/, '').trim().toLowerCase();
  const cached = resolvedEntityCache.get(key);
  if (cached && Date.now() - cached.cachedAt < ENTITY_CACHE_TTL_MS) {
    return cached.entity;
  }

  let entity: ResolvedTelegramEntity | undefined;
  let originalErr: unknown = null;
  try {
    entity = (await withTimeout(
      client.getEntity(cleanChannel),
      8_000,
      'getEntity'
    )) as ResolvedTelegramEntity;
  } catch (err) {
    if (isTransientConnectionError(err)) {
      throw err;
    }
    originalErr = err;
    entity = (await findEntityInDialogs(client, cleanChannel)) ?? undefined;
  }

  if (!entity) {
    throw originalErr ?? new Error(`Channel @${key} could not be resolved.`);
  }

  resolvedEntityCache.set(key, { entity, cachedAt: Date.now() });
  if (typeof entity === 'object' && 'id' in entity && entity.id !== undefined) {
    resolvedEntityIdToUsername.set(String(entity.id), key);
  }
  return entity;
}

export async function getMtprotoClient(): Promise<TelegramClient | null> {
  touchMtprotoActivity();
  await syncSessionStateFromRemoteIfNeeded();
  const creds = getTelegramCredentialsPresence();
  if (!creds.apiIdConfigured || !creds.apiHashConfigured || !creds.sessionConfigured) {
    return null;
  }

  if (isClientHealthy(cachedClient)) {
    if (!IS_SERVERLESS) {
      attachMonitoringListener(cachedClient);
    }
    return cachedClient;
  }

  if (connectingPromise) {
    return connectingPromise;
  }

  connectingPromise = withMtprotoLock(async () => {
    let candidateClient: TelegramClient | null = null;
    try {
      const latestCreds = getTelegramCredentialsPresence();
      if (
        !latestCreds.apiIdConfigured ||
        !latestCreds.apiHashConfigured ||
        !latestCreds.sessionConfigured
      ) {
        return null;
      }

      if (isClientHealthy(cachedClient)) {
        if (!IS_SERVERLESS) {
          attachMonitoringListener(cachedClient);
        }
        return cachedClient;
      }

      if (cachedClient) {
        await resetCachedMtprotoClientLocked(cachedClient);
      }

      const client = new TelegramClient(
        new StringSession(latestCreds.session),
        latestCreds.apiId,
        latestCreds.apiHash,
        {
          connectionRetries: IS_SERVERLESS ? 2 : 3,
          timeout: 15,
          autoReconnect: false,
          baseLogger: new Logger(LogLevel.NONE),
        }
      );
      candidateClient = client;
      configureGramClient(client);
      await withTimeout(client.connect(), 15_000, 'connect');

      // Verify authorization explicitly so transient timeouts NEVER masquerade as unauthorized
      // and mistakenly blacklist/wipe a valid StringSession.
      try {
        await withTimeout(client.invoke(new Api.updates.GetState()), 10_000, 'authCheck');
      } catch (authErr) {
        const authMsg = extractErrorCodeOrMessage(authErr);
        if (isPermanentTelegramAuthError(authMsg)) {
          const envSession = getEnvSessionString();
          if (/AUTH_KEY_DUPLICATED/i.test(authMsg) && envSession && !runtimeSessionString) {
            invalidatedEnvSession = envSession;
          }
          recordInvalidatedSession(latestCreds.session);
          if (runtimeSessionString === latestCreds.session) {
            runtimeSessionString = null;
          }
          cachedOwnerProfile = null;
          cachedOwnerProfileFetchedAt = 0;
          cachedMeUsername = null;
          lastAuthError = /AUTH_KEY_DUPLICATED/i.test(authMsg)
            ? 'Telegram revoked this session key (406 AUTH_KEY_DUPLICATED) because another server/instance used it simultaneously. Sign in once here to issue a dedicated session.'
            : 'Telegram session expired or was revoked. Sign in again to restore.';
          persistTelegramSessionToStore();
        } else {
          lastAuthError = `Temporary Telegram connection timeout (${authMsg || 'retry needed'}). Your saved session is intact.`;
        }
        await destroyClientSafe(client);
        candidateClient = null;
        return null;
      }

      const me = await withTimeout(client.getMe(), 10_000, 'getMe').catch(() => null);
      if (me && 'username' in me && typeof me.username === 'string' && me.username) {
        cachedMeUsername = `@${me.username.toLowerCase()}`;
      }
      lastAuthError = null;
      cachedClient = client;
      candidateClient = null;
      if (!IS_SERVERLESS) {
        attachMonitoringListener(client);
      }
      return client;
    } catch (err) {
      if (candidateClient) {
        await destroyClientSafe(candidateClient);
      }
      const msg = extractErrorCodeOrMessage(err);
      if (isPermanentTelegramAuthError(msg)) {
        const envSession = getEnvSessionString();
        const failingSession = (runtimeSessionString || envSession || '').trim();
        if (/AUTH_KEY_DUPLICATED/i.test(msg) && envSession && !runtimeSessionString) {
          invalidatedEnvSession = envSession;
        }
        recordInvalidatedSession(failingSession);
        runtimeSessionString = null;
        cachedOwnerProfile = null;
        cachedOwnerProfileFetchedAt = 0;
        cachedMeUsername = null;
        lastAuthError = /AUTH_KEY_DUPLICATED/i.test(msg)
          ? 'Telegram revoked this session key (406 AUTH_KEY_DUPLICATED) because another connection used it simultaneously. Sign in once here to issue a dedicated session.'
          : msg;
        persistTelegramSessionToStore();
      } else {
        lastAuthError = msg || 'Temporary issue connecting to Telegram MTProto servers.';
      }
      cachedClient = null;
      return null;
    } finally {
      connectingPromise = null;
    }
  });

  return connectingPromise;
}

export async function disconnectIdleMtprotoClient(): Promise<void> {
  if (IS_SERVERLESS || !cachedClient || updateSubscribers.size > 0) return;
  if (Date.now() - lastMtprotoActivityAt < MTPROTO_IDLE_DESTROY_MS) return;
  await withMtprotoLock(async () => {
    if (
      cachedClient &&
      updateSubscribers.size === 0 &&
      Date.now() - lastMtprotoActivityAt >= MTPROTO_IDLE_DESTROY_MS
    ) {
      await resetCachedMtprotoClientLocked(cachedClient);
    }
  });
}

export function getMtprotoStatusSnapshot(): TelegramCredentialsStatus {
  const creds = getTelegramCredentialsPresence();
  return {
    connected: Boolean(cachedClient && isClientHealthy(cachedClient)),
    apiIdConfigured: creds.apiIdConfigured,
    apiHashConfigured: creds.apiHashConfigured,
    sessionConfigured: creds.sessionConfigured,
    storageMode: creds.storageMode,
    hasEnvSession: creds.hasEnvSession,
    activeUsername: cachedMeUsername,
    lastMonitoredEventAt,
    error: lastAuthError,
  };
}

export async function getMtprotoStatus(): Promise<TelegramCredentialsStatus> {
  await syncSessionStateFromRemoteIfNeeded();
  const creds = getTelegramCredentialsPresence();
  const client = await getMtprotoClient();

  return {
    connected: Boolean(client && isClientHealthy(client)),
    apiIdConfigured: creds.apiIdConfigured,
    apiHashConfigured: creds.apiHashConfigured,
    sessionConfigured: creds.sessionConfigured,
    storageMode: creds.storageMode,
    hasEnvSession: creds.hasEnvSession,
    activeUsername: cachedMeUsername,
    lastMonitoredEventAt,
    error: lastAuthError,
  };
}

export async function getMtprotoStatusWithOwner(): Promise<{
  status: TelegramCredentialsStatus;
  owner: MtprotoUserIdentity | null;
}> {
  try {
    const status = await getMtprotoStatus();
    const liveOwner = status.connected
      ? await fetchMtprotoUserProfile('me', { allowClientReset: !IS_SERVERLESS }).catch(() => null)
      : null;
    return {
      status,
      owner: liveOwner ?? getPersistedOwnerProfile(),
    };
  } finally {
    if (IS_SERVERLESS) {
      await releaseServerlessMtprotoClient();
    }
  }
}

async function finalizeAuthenticatedClient(client: TelegramClient): Promise<MtprotoUserIdentity> {
  return withMtprotoLock(async () => {
    touchMtprotoActivity();
    loggedOutManually = false;
    sessionWiped = false;
    invalidatedEnvSession = null;
    const stringSession = client.session as InstanceType<typeof StringSession>;
    const rawSaved = stringSession.save();
    const savedSession = typeof rawSaved === 'string' ? rawSaved.trim() : '';
    if (savedSession) {
      runtimeSessionString = savedSession;
      const savedHash = hashSessionString(savedSession);
      invalidatedSessionHashes = invalidatedSessionHashes.filter((h) => h !== savedHash);
    }
    if (cachedClient && cachedClient !== client) {
      await resetCachedMtprotoClientLocked(cachedClient);
    }
    cachedClient = client;
    cachedOwnerProfile = null;
    cachedOwnerProfileFetchedAt = 0;
    lastAuthError = null;
    lastMonitoredEventAt = Date.now();
    if (!IS_SERVERLESS) {
      attachMonitoringListener(client);
    }

    const me = await fetchMtprotoUserProfile('me', { forceRefresh: true, allowClientReset: false });
    if (!me) {
      throw new Error('Signed in to Telegram, but could not load account profile.');
    }
    cachedOwnerProfile = me;
    cachedOwnerProfileFetchedAt = Date.now();
    cachedMeUsername = me.username.startsWith('@') ? me.username : null;
    persistTelegramSessionToStore();
    return me;
  });
}

function mapCodeTypeToDelivery(
  codeType: unknown
): { type: TelegramDeliveryType; label: string; length: number; emailPattern?: string } {
  if (codeType instanceof Api.auth.SentCodeTypeApp) {
    return {
      type: 'app',
      label: 'Telegram App (Login code message)',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeSms) {
    return {
      type: 'sms',
      label: 'SMS text message',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeFragmentSms) {
    return {
      type: 'fragment',
      label: 'Fragment anonymous SMS',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeEmailCode) {
    return {
      type: 'email',
      label: 'Email verification code',
      length: codeType.length || 6,
      emailPattern: codeType.emailPattern,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeFirebaseSms) {
    return {
      type: 'firebase',
      label: 'Telegram mobile verification',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeCall) {
    return {
      type: 'call',
      label: 'Automated phone call',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeMissedCall) {
    return {
      type: 'missed_call',
      label: 'Missed call verification',
      length: codeType.length || 5,
    };
  }
  if (codeType instanceof Api.auth.SentCodeTypeFlashCall) {
    return {
      type: 'flash_call',
      label: 'Flash call verification',
      length: 5,
    };
  }
  return {
    type: 'other',
    label: 'Telegram verification',
    length: 5,
  };
}

function mapNextCodeType(nextType: unknown): TelegramDeliveryType | null {
  if (!nextType) return null;
  if (nextType instanceof Api.auth.CodeTypeSms) return 'sms';
  if (nextType instanceof Api.auth.CodeTypeCall) return 'call';
  if (nextType instanceof Api.auth.CodeTypeFlashCall) return 'flash_call';
  if (nextType instanceof Api.auth.CodeTypeMissedCall) return 'missed_call';
  if (nextType instanceof Api.auth.CodeTypeFragmentSms) return 'fragment';
  return 'other';
}

function buildDeliveryInfo(sent: Api.auth.SentCode): TelegramCodeDeliveryInfo {
  const mapped = mapCodeTypeToDelivery(sent.type);
  return {
    isCodeViaApp: mapped.type === 'app',
    deliveryType: mapped.type,
    deliveryLabel: mapped.label,
    nextDeliveryType: mapNextCodeType(sent.nextType),
    timeoutSeconds: typeof sent.timeout === 'number' && sent.timeout > 0 ? sent.timeout : 60,
    codeLength: mapped.length,
    emailPattern: mapped.emailPattern,
  };
}

function createAuthTelegramClient(apiId: number, apiHash: string): TelegramClient {
  const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
    connectionRetries: 3,
    timeout: 15,
    autoReconnect: false,
    deviceModel: 'Journalist Web',
    systemVersion: 'Linux',
    appVersion: '1.0.0',
    baseLogger: new Logger(LogLevel.NONE),
  });
  return configureGramClient(client);
}

async function invokeSendCodeWithRestart(
  client: TelegramClient,
  apiId: number,
  apiHash: number | string,
  phoneNumber: string,
  attempt = 0
): Promise<Api.auth.TypeSentCode> {
  try {
    return await client.invoke(
      new Api.auth.SendCode({
        phoneNumber,
        apiId,
        apiHash: String(apiHash),
        settings: new Api.CodeSettings({}),
      })
    );
  } catch (err) {
    const errMsg =
      err && typeof err === 'object' && 'errorMessage' in err && typeof err.errorMessage === 'string'
        ? err.errorMessage
        : '';
    if (errMsg === 'AUTH_RESTART' && attempt < 1) {
      return invokeSendCodeWithRestart(client, apiId, apiHash, phoneNumber, attempt + 1);
    }
    throw err;
  }
}

export async function startTelegramPhoneAuth(rawPhone: string): Promise<
  | ({
      ok: true;
      flowId: string;
      phoneNumber: string;
      stage: 'code';
    } & TelegramCodeDeliveryInfo)
  | { ok: true; flowId: string; phoneNumber: string; stage: 'authenticated'; user: MtprotoUserIdentity }
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();

  const creds = getTelegramCredentialsPresence();
  if (!creds.apiIdConfigured || !creds.apiHashConfigured) {
    return {
      ok: false,
      statusCode: 503,
      error: 'TELEGRAM_API_ID and TELEGRAM_API_HASH must be configured in Secrets.',
    };
  }

  const normalizedPhone = rawPhone.replace(/[\s()-]/g, '').trim();
  if (!/^\+?\d{7,15}$/.test(normalizedPhone)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Enter a valid Telegram phone number with country code (e.g. +251912345678).',
    };
  }
  const phoneWithPlus = normalizedPhone.startsWith('+') ? normalizedPhone : `+${normalizedPhone}`;

  // Clean up any prior pending flow for this same number so no stale client lingers
  for (const [existingId, existingFlow] of pendingAuthFlows.entries()) {
    if (existingFlow.phoneNumber === phoneWithPlus) {
      pendingAuthFlows.delete(existingId);
      await destroyClientSafe(existingFlow.client);
    }
  }

  // Destroy any old shared client cleanly before establishing a new auth key
  await withMtprotoLock(async () => {
    if (cachedClient) {
      await resetCachedMtprotoClientLocked(cachedClient);
    }
  });

  const client = createAuthTelegramClient(creds.apiId, creds.apiHash);

  try {
    await client.connect();
    const sent = await invokeSendCodeWithRestart(
      client,
      creds.apiId,
      creds.apiHash,
      phoneWithPlus
    );

    if (sent instanceof Api.auth.SentCodeSuccess) {
      const user = await finalizeAuthenticatedClient(client);
      const flowId = crypto.randomUUID();
      return {
        ok: true,
        flowId,
        phoneNumber: phoneWithPlus,
        stage: 'authenticated',
        user,
      };
    }

    if (!(sent instanceof Api.auth.SentCode)) {
      await destroyClientSafe(client);
      return {
        ok: false,
        statusCode: 400,
        error: 'Unexpected verification response from Telegram.',
      };
    }

    const delivery = buildDeliveryInfo(sent);
    console.info(
      `[telegram-auth] SendCode result: type=${delivery.deliveryType} next=${delivery.nextDeliveryType ?? 'none'} timeout=${delivery.timeoutSeconds}s`
    );

    const flowId = crypto.randomUUID();
    pendingAuthFlows.set(flowId, {
      mode: 'phone',
      client,
      phoneNumber: phoneWithPlus,
      phoneCodeHash: sent.phoneCodeHash,
      isCodeViaApp: delivery.isCodeViaApp,
      stage: 'code',
      passwordHint: '',
      createdAt: Date.now(),
    });

    return {
      ok: true,
      flowId,
      phoneNumber: phoneWithPlus,
      stage: 'code',
      ...delivery,
    };
  } catch (err) {
    await destroyClientSafe(client);
    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'Could not send Telegram verification code'),
    };
  }
}

export async function resendTelegramCode(flowId: string): Promise<
  | ({ ok: true } & TelegramCodeDeliveryInfo)
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();
  const flow = pendingAuthFlows.get(flowId);
  if (!flow || flow.mode !== 'phone') {
    return {
      ok: false,
      statusCode: 404,
      error: 'Your login request expired. Please re-enter your phone number.',
    };
  }

  try {
    const res = await flow.client.invoke(
      new Api.auth.ResendCode({
        phoneNumber: flow.phoneNumber,
        phoneCodeHash: flow.phoneCodeHash,
      })
    );
    if (res instanceof Api.auth.SentCode) {
      flow.phoneCodeHash = res.phoneCodeHash;
      const delivery = buildDeliveryInfo(res);
      flow.isCodeViaApp = delivery.isCodeViaApp;
      console.info(
        `[telegram-auth] ResendCode result: type=${delivery.deliveryType} next=${delivery.nextDeliveryType ?? 'none'} timeout=${delivery.timeoutSeconds}s`
      );
      return { ok: true, ...delivery };
    }
    return {
      ok: true,
      isCodeViaApp: flow.isCodeViaApp,
      deliveryType: flow.isCodeViaApp ? 'app' : 'sms',
      deliveryLabel: flow.isCodeViaApp ? 'Telegram App (Login code message)' : 'SMS text message',
      nextDeliveryType: null,
      timeoutSeconds: 60,
      codeLength: 5,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'Could not switch code delivery method'),
    };
  }
}

function encodeQrLoginUrl(tokenBytes: Uint8Array | Buffer): string {
  const base64Url = Buffer.from(tokenBytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `tg://login?token=${base64Url}`;
}

export async function startTelegramQrAuth(): Promise<
  | { ok: true; flowId: string; qrUrl: string; expiresAt: number }
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();

  const creds = getTelegramCredentialsPresence();
  if (!creds.apiIdConfigured || !creds.apiHashConfigured) {
    return {
      ok: false,
      statusCode: 503,
      error: 'TELEGRAM_API_ID and TELEGRAM_API_HASH must be configured in Secrets.',
    };
  }

  await withMtprotoLock(async () => {
    if (cachedClient) {
      await resetCachedMtprotoClientLocked(cachedClient);
    }
  });

  const client = createAuthTelegramClient(creds.apiId, creds.apiHash);

  try {
    await client.connect();
    const res = await client.invoke(
      new Api.auth.ExportLoginToken({
        apiId: creds.apiId,
        apiHash: creds.apiHash,
        exceptIds: [],
      })
    );

    if (!(res instanceof Api.auth.LoginToken)) {
      await destroyClientSafe(client);
      return {
        ok: false,
        statusCode: 400,
        error: 'Could not initialize Telegram QR login token.',
      };
    }

    const flowId = crypto.randomUUID();
    pendingAuthFlows.set(flowId, {
      mode: 'qr',
      client,
      phoneNumber: '',
      phoneCodeHash: '',
      isCodeViaApp: true,
      stage: 'qr',
      passwordHint: '',
      createdAt: Date.now(),
    });

    return {
      ok: true,
      flowId,
      qrUrl: encodeQrLoginUrl(res.token),
      expiresAt: res.expires * 1000,
    };
  } catch (err) {
    await destroyClientSafe(client);
    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'Could not start QR code sign-in'),
    };
  }
}

export async function pollTelegramQrAuth(flowId: string): Promise<
  | { ok: true; status: 'pending'; qrUrl: string; expiresAt: number }
  | { ok: true; status: 'authenticated'; user: MtprotoUserIdentity }
  | { ok: true; status: 'requires_2fa'; hint: string }
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();
  const flow = pendingAuthFlows.get(flowId);
  if (!flow || flow.mode !== 'qr') {
    return {
      ok: false,
      statusCode: 404,
      error: 'QR login session expired. Generate a fresh QR code.',
    };
  }

  const creds = getTelegramCredentialsPresence();
  if (!creds.apiIdConfigured || !creds.apiHashConfigured) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Telegram API credentials are not configured.',
    };
  }

  try {
    const res = await flow.client.invoke(
      new Api.auth.ExportLoginToken({
        apiId: creds.apiId,
        apiHash: creds.apiHash,
        exceptIds: [],
      })
    );

    if (res instanceof Api.auth.LoginToken) {
      return {
        ok: true,
        status: 'pending',
        qrUrl: encodeQrLoginUrl(res.token),
        expiresAt: res.expires * 1000,
      };
    }

    if (res instanceof Api.auth.LoginTokenMigrateTo) {
      await flow.client._switchDC(res.dcId);
      const migrated = await flow.client.invoke(
        new Api.auth.ImportLoginToken({
          token: res.token,
        })
      );
      if (
        migrated instanceof Api.auth.LoginTokenSuccess &&
        migrated.authorization instanceof Api.auth.Authorization
      ) {
        pendingAuthFlows.delete(flowId);
        const user = await finalizeAuthenticatedClient(flow.client);
        return { ok: true, status: 'authenticated', user };
      }
      return {
        ok: false,
        statusCode: 400,
        error: 'Could not complete Telegram DC migration for QR sign-in.',
      };
    }

    if (
      res instanceof Api.auth.LoginTokenSuccess &&
      res.authorization instanceof Api.auth.Authorization
    ) {
      pendingAuthFlows.delete(flowId);
      const user = await finalizeAuthenticatedClient(flow.client);
      return { ok: true, status: 'authenticated', user };
    }

    return {
      ok: false,
      statusCode: 400,
      error: 'Unexpected Telegram QR login state.',
    };
  } catch (err) {
    const errCode =
      err && typeof err === 'object' && 'errorMessage' in err && typeof err.errorMessage === 'string'
        ? err.errorMessage
        : '';

    if (errCode === 'SESSION_PASSWORD_NEEDED') {
      try {
        const pwdInfo = await flow.client.invoke(new Api.account.GetPassword());
        flow.stage = 'password';
        flow.passwordHint = pwdInfo.hint?.trim() || '';
        return {
          ok: true,
          status: 'requires_2fa',
          hint: flow.passwordHint,
        };
      } catch (pwdErr) {
        return {
          ok: false,
          statusCode: 400,
          error: formatTelegramError(pwdErr, 'Two-step verification check failed'),
        };
      }
    }

    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'QR sign-in check failed'),
    };
  }
}

export async function cancelTelegramAuthFlow(flowId: string): Promise<void> {
  const flow = pendingAuthFlows.get(flowId);
  if (!flow) return;
  pendingAuthFlows.delete(flowId);
  await destroyClientSafe(flow.client);
}

export async function verifyTelegramCode(
  flowId: string,
  rawCode: string
): Promise<
  | { ok: true; status: 'authenticated'; user: MtprotoUserIdentity }
  | { ok: true; status: 'requires_2fa'; hint: string }
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();
  const flow = pendingAuthFlows.get(flowId);
  if (!flow) {
    return {
      ok: false,
      statusCode: 404,
      error: 'Your login request expired. Please re-enter your phone number.',
    };
  }

  const cleanCode = rawCode.replace(/\s+/g, '').trim();
  if (!/^\d{4,8}$/.test(cleanCode)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Enter the 5-digit verification code sent by Telegram.',
    };
  }

  try {
    const result = await flow.client.invoke(
      new Api.auth.SignIn({
        phoneNumber: flow.phoneNumber,
        phoneCodeHash: flow.phoneCodeHash,
        phoneCode: cleanCode,
      })
    );

    if (result instanceof Api.auth.AuthorizationSignUpRequired) {
      return {
        ok: false,
        statusCode: 400,
        error: 'No existing Telegram account is registered to this phone number.',
      };
    }

    pendingAuthFlows.delete(flowId);
    const user = await finalizeAuthenticatedClient(flow.client);
    return { ok: true, status: 'authenticated', user };
  } catch (err) {
    const errCode =
      err && typeof err === 'object' && 'errorMessage' in err && typeof err.errorMessage === 'string'
        ? err.errorMessage
        : '';

    if (errCode === 'SESSION_PASSWORD_NEEDED') {
      try {
        const pwdInfo = await flow.client.invoke(new Api.account.GetPassword());
        flow.stage = 'password';
        flow.passwordHint = pwdInfo.hint?.trim() || '';
        return {
          ok: true,
          status: 'requires_2fa',
          hint: flow.passwordHint,
        };
      } catch (pwdErr) {
        return {
          ok: false,
          statusCode: 400,
          error: formatTelegramError(pwdErr, 'Two-step verification check failed'),
        };
      }
    }

    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'Verification code check failed'),
    };
  }
}

export async function verifyTelegram2FA(
  flowId: string,
  password: string
): Promise<
  | { ok: true; status: 'authenticated'; user: MtprotoUserIdentity }
  | { ok: false; error: string; statusCode?: number }
> {
  cleanupExpiredAuthFlows();
  const flow = pendingAuthFlows.get(flowId);
  if (!flow) {
    return {
      ok: false,
      statusCode: 404,
      error: 'Your login session expired. Please sign in again.',
    };
  }

  if (!password) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Enter your Telegram two-step verification password.',
    };
  }

  try {
    const passwordSrpResult = await flow.client.invoke(new Api.account.GetPassword());
    const passwordSrpCheck = await computeCheck(passwordSrpResult, password);
    await flow.client.invoke(
      new Api.auth.CheckPassword({
        password: passwordSrpCheck,
      })
    );

    pendingAuthFlows.delete(flowId);
    const user = await finalizeAuthenticatedClient(flow.client);
    return { ok: true, status: 'authenticated', user };
  } catch (err) {
    return {
      ok: false,
      statusCode: 400,
      error: formatTelegramError(err, 'Two-step verification failed'),
    };
  }
}

export async function wipeTelegramSession(): Promise<void> {
  await withMtprotoLock(async () => {
    for (const [flowId, flow] of pendingAuthFlows.entries()) {
      pendingAuthFlows.delete(flowId);
      await destroyClientSafe(flow.client);
    }

    const envSession = getEnvSessionString();
    if (envSession) {
      invalidatedEnvSession = envSession;
      recordInvalidatedSession(envSession);
    }
    if (runtimeSessionString) {
      recordInvalidatedSession(runtimeSessionString);
    }

    if (cachedClient) {
      if (runtimeSessionString && (!envSession || runtimeSessionString !== envSession)) {
        await cachedClient.invoke(new Api.auth.LogOut()).catch(() => {});
      }
      await destroyClientSafe(cachedClient);
    }

    sessionWiped = true;
    loggedOutManually = true;
    cachedClient = null;
    monitorAttachedClient = null;
    runtimeSessionString = null;
    cachedMeUsername = null;
    cachedOwnerProfile = null;
    cachedOwnerProfileFetchedAt = 0;
    inFlightMeProfile = null;
    lastAuthError = null;
    lastMonitoredEventAt = null;
    resolvedEntityCache.clear();
    cachedDialogEntities = null;
    resolvedEntityIdToUsername.clear();
    mediaCache.clear();
    persistTelegramSessionToStore();
  });
}

export async function logoutTelegramSession(): Promise<void> {
  await wipeTelegramSession();
}

function extractEntityDetails(entity: unknown, fallbackUsername: string) {
  const cleanFallback = fallbackUsername.replace(/^@+/, '').toLowerCase();
  const channelId = `ch-${cleanFallback}`;
  if (entity instanceof Api.Channel) {
    const handle = entity.username ? `@${entity.username.toLowerCase()}` : `@${cleanFallback}`;
    return {
      channelId,
      channelName: entity.title || cleanFallback,
      channelHandle: handle,
      verified: Boolean(entity.verified),
    };
  }
  if (entity instanceof Api.Chat) {
    return {
      channelId,
      channelName: entity.title || cleanFallback,
      channelHandle: `@${cleanFallback}`,
      verified: false,
    };
  }
  if (entity instanceof Api.User) {
    const fullName = [entity.firstName, entity.lastName].filter(Boolean).join(' ').trim();
    const handle = entity.username ? `@${entity.username.toLowerCase()}` : `@${cleanFallback}`;
    return {
      channelId,
      channelName: fullName || cleanFallback,
      channelHandle: handle,
      verified: Boolean(entity.verified),
    };
  }

  return {
    channelId,
    channelName: cleanFallback,
    channelHandle: `@${cleanFallback}`,
    verified: false,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = 'message' in err && typeof err.message === 'string' ? err.message : '';
  return /timed out|timeout|not connected|disconnect|connection|closed|ECONNRESET|ETIMEDOUT/i.test(
    msg
  );
}

let activeMtprotoFetches = 0;
const mtprotoFetchQueue: Array<() => void> = [];
const MAX_CONCURRENT_MTPROTO_FETCHES = 3;

async function acquireMtprotoFetchSlot(): Promise<() => void> {
  if (activeMtprotoFetches >= MAX_CONCURRENT_MTPROTO_FETCHES) {
    await new Promise<void>((resolve) => {
      mtprotoFetchQueue.push(resolve);
    });
  }
  activeMtprotoFetches += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeMtprotoFetches = Math.max(0, activeMtprotoFetches - 1);
    const next = mtprotoFetchQueue.shift();
    if (next) next();
  };
}

export async function fetchMtprotoOriginalMessages(
  channelUsername: string,
  limit = 25
): Promise<{
  ok: true;
  channelId: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  posts: PulledTelegramPost[];
  latestMessageId: number | null;
} | null> {
  const cleanChannel = channelUsername.replace(/^@+/, '').trim();
  const cleanLower = cleanChannel.toLowerCase();
  const releaseSlot = await acquireMtprotoFetchSlot();

  try {
  let client = await getMtprotoClient();
  if (!client) return null;

  let entity: Awaited<ReturnType<typeof resolveChannelEntityCached>>;
  try {
    entity = await resolveChannelEntityCached(client, cleanChannel);
  } catch (err) {
    resolvedEntityCache.delete(cleanLower);
    if (!isTransientConnectionError(err)) {
      throw err;
    }
    await resetCachedMtprotoClient(client);
    client = await getMtprotoClient();
    if (!client) return null;
    entity = await resolveChannelEntityCached(client, cleanChannel);
  }

  const details = extractEntityDetails(entity, cleanChannel);

  let messages: Api.Message[] = [];
  const attemptLimits = Array.from(new Set([limit, Math.min(limit, 8), Math.min(limit, 3), 1]));
  let loaded = false;

  const tryFetchMessages = async (activeClient: TelegramClient) => {
    for (const batchLimit of attemptLimits) {
      try {
        messages = await withTimeout(
          activeClient.getMessages(entity, { limit: batchLimit }),
          10_000,
          'getMessages'
        );
        loaded = true;
        return;
      } catch (err) {
        if (isIgnorableTypeNotFoundError(err)) {
          continue;
        }
        throw err;
      }
    }

    // If every batch size failed due to an unknown TL constructor in a single recent message,
    // probe recent messages one-by-one with addOffset so unparseable entries are skipped cleanly.
    const recovered: Api.Message[] = [];
    const maxScan = Math.min(limit, 25);
    for (let offset = 0; offset < maxScan; offset += 1) {
      try {
        const single = await withTimeout(
          activeClient.getMessages(entity, { limit: 1, addOffset: offset }),
          4_000,
          'getMessagesSingle'
        );
        if (single.length === 0) {
          break;
        }
        for (const item of single) {
          if (item instanceof Api.Message) {
            recovered.push(item);
          }
        }
        loaded = true;
      } catch (err) {
        if (isIgnorableTypeNotFoundError(err)) {
          continue;
        }
        throw err;
      }
    }
    if (recovered.length > 0) {
      messages = recovered;
    }
  };

  try {
    await tryFetchMessages(client);
  } catch (err) {
    resolvedEntityCache.delete(cleanLower);
    if (!isTransientConnectionError(err)) {
      throw err;
    }
    await resetCachedMtprotoClient(client);
    client = await getMtprotoClient();
    if (!client) return null;
    entity = await resolveChannelEntityCached(client, cleanChannel);
    await tryFetchMessages(client);
  }

  if (!loaded) {
    return null;
  }

  const now = Date.now();
  const posts: PulledTelegramPost[] = [];
  let maxSeenMessageId: number | null = null;
  const fwdPeerCache = new Map<string, string>();

  // Resolve any unmapped MTProto custom emoji documents cleanly into standard Unicode alts
  await resolveMtprotoCustomEmojiAlts(client, messages);

  for (const msg of messages) {
    if (!(msg instanceof Api.Message)) continue;
    if (typeof msg.id === 'number' && Number.isFinite(msg.id)) {
      maxSeenMessageId =
        maxSeenMessageId === null ? msg.id : Math.max(maxSeenMessageId, msg.id);
    }
    let forwardedFrom: string | undefined = undefined;
    if (msg.fwdFrom) {
      if (msg.fwdFrom.fromName?.trim()) {
        forwardedFrom = normalizeCustomEmojiText(msg.fwdFrom.fromName);
      } else {
        const fwdPeer = msg.fwdFrom.fromId ?? msg.fwdFrom.savedFromPeer;
        if (fwdPeer) {
          const peerKey =
            fwdPeer instanceof Api.PeerChannel
              ? `ch:${fwdPeer.channelId}`
              : fwdPeer instanceof Api.PeerChat
                ? `chat:${fwdPeer.chatId}`
                : fwdPeer instanceof Api.PeerUser
                  ? `user:${fwdPeer.userId}`
                  : '';
          if (peerKey && fwdPeerCache.has(peerKey)) {
            forwardedFrom = fwdPeerCache.get(peerKey);
          } else {
            const resolvedFwd = await withTimeout(
              client.getEntity(fwdPeer),
              2_000,
              'getFwdEntity'
            ).catch(() => null);
            if (resolvedFwd instanceof Api.Channel || resolvedFwd instanceof Api.Chat) {
              forwardedFrom =
                normalizeCustomEmojiText(resolvedFwd.title || '') ||
                (resolvedFwd instanceof Api.Channel && resolvedFwd.username
                  ? `@${resolvedFwd.username}`
                  : undefined);
            } else if (resolvedFwd instanceof Api.User) {
              forwardedFrom =
                normalizeCustomEmojiText(
                  [resolvedFwd.firstName, resolvedFwd.lastName].filter(Boolean).join(' ').trim()
                ) ||
                (resolvedFwd.username ? `@${resolvedFwd.username}` : undefined);
            }
            if (peerKey && forwardedFrom) {
              fwdPeerCache.set(peerKey, forwardedFrom);
            }
          }
        }
        if (!forwardedFrom) {
          forwardedFrom = 'Telegram Channel';
        }
      }
    }

    const rawMessageText = typeof msg.message === 'string' ? msg.message : '';
    const customEntities: MtprotoCustomEmojiEntityInput[] = Array.isArray(msg.entities)
      ? msg.entities
          .filter(
            (ent): ent is Api.MessageEntityCustomEmoji =>
              ent instanceof Api.MessageEntityCustomEmoji &&
              typeof ent.offset === 'number' &&
              typeof ent.length === 'number'
          )
          .map((ent) => ({
            offset: ent.offset,
            length: ent.length,
            documentId: ent.documentId !== undefined ? String(ent.documentId) : undefined,
          }))
      : [];
    let text = replaceMtprotoCustomEmojiEntities(
      rawMessageText,
      customEntities,
      customEmojiAltCache
    );
    const mediaGroupId = msg.groupedId ? String(msg.groupedId) : undefined;
    const mediaItems: MediaItem[] = [];

    const hasDownloadableDocThumb = (doc: Api.Document, videoCover?: unknown): boolean => {
      if (videoCover instanceof Api.Photo) return true;
      if (!Array.isArray(doc.thumbs) || doc.thumbs.length === 0) return false;
      return doc.thumbs.some((t) => !(t instanceof Api.PhotoPathSize));
    };

    const appendDocumentMedia = (doc: Api.Document, msgId: number, videoCover?: unknown) => {
      const mime = doc.mimeType || '';
      const attrs = Array.isArray(doc.attributes) ? doc.attributes : [];
      const hasVideoAttr = attrs.some((attr) => attr instanceof Api.DocumentAttributeVideo);
      const hasAnimatedAttr = attrs.some((attr) => attr instanceof Api.DocumentAttributeAnimated);

      if (mime.startsWith('image/')) {
        mediaItems.push({
          id: `tg-mt-d-${msgId}`,
          url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msgId}`,
          type: 'image',
          alt: `${details.channelName} media`,
        });
      } else if (mime.startsWith('video/') || hasVideoAttr || hasAnimatedAttr) {
        if (hasDownloadableDocThumb(doc, videoCover)) {
          mediaItems.push({
            id: `tg-mt-v-${msgId}`,
            url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msgId}&thumb=1`,
            type: 'image',
            alt: `${details.channelName} video preview`,
          });
        } else if (mime.startsWith('video/') && Number(doc.size || 0) <= 15 * 1024 * 1024) {
          mediaItems.push({
            id: `tg-mt-vs-${msgId}`,
            url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msgId}`,
            type: 'video',
            alt: `${details.channelName} video`,
          });
        }
      }

      if (!text) {
        const audioAttr = attrs.find((attr): attr is Api.DocumentAttributeAudio => attr instanceof Api.DocumentAttributeAudio);
        const fileAttr = attrs.find((attr): attr is Api.DocumentAttributeFilename => attr instanceof Api.DocumentAttributeFilename);
        const docLabel = [audioAttr?.performer, audioAttr?.title].filter(Boolean).join(' - ').trim() || fileAttr?.fileName?.trim();
        if (docLabel) {
          text = docLabel;
        }
      }
    };

    if (msg.media instanceof Api.MessageMediaPhoto) {
      mediaItems.push({
        id: `tg-mt-m-${msg.id}`,
        url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msg.id}`,
        type: 'image',
        alt: `${details.channelName} photo`,
      });
    } else if (
      msg.media instanceof Api.MessageMediaDocument &&
      msg.media.document instanceof Api.Document
    ) {
      const videoCover = 'videoCover' in msg.media ? msg.media.videoCover : undefined;
      appendDocumentMedia(msg.media.document, msg.id, videoCover);
    } else if (
      msg.media instanceof Api.MessageMediaWebPage &&
      msg.media.webpage instanceof Api.WebPage
    ) {
      const wp = msg.media.webpage;
      if (wp.document instanceof Api.Document) {
        appendDocumentMedia(wp.document, msg.id);
      } else if (wp.photo instanceof Api.Photo) {
        mediaItems.push({
          id: `tg-mt-wp-${msg.id}`,
          url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msg.id}`,
          type: 'image',
          alt: `${details.channelName} link preview`,
        });
      }
      if (!text) {
        text = [wp.siteName, wp.title, wp.description, wp.url].filter(Boolean).join('\n').trim();
      }
    } else if (msg.media instanceof Api.MessageMediaPoll && !text) {
      const question = msg.media.poll?.question;
      const questionText =
        typeof question === 'string'
          ? question
          : question && typeof question === 'object' && 'text' in question && typeof question.text === 'string'
            ? question.text
            : '';
      if (questionText.trim()) {
        text = questionText.trim();
      }
    } else if (msg.media instanceof Api.MessageMediaVenue && !text) {
      text = [msg.media.title, msg.media.address].filter(Boolean).join(' — ').trim();
    } else if (msg.media instanceof Api.MessageMediaContact && !text) {
      text = [msg.media.firstName, msg.media.lastName, msg.media.phoneNumber].filter(Boolean).join(' ').trim();
    } else if (msg.media instanceof Api.MessageMediaPaidMedia) {
      const extended = Array.isArray(msg.media.extendedMedia) ? msg.media.extendedMedia : [];
      for (const item of extended) {
        if (item instanceof Api.MessageExtendedMedia && item.media instanceof Api.MessageMediaPhoto) {
          mediaItems.push({
            id: `tg-mt-pm-${msg.id}-${mediaItems.length + 1}`,
            url: `/api/telegram/mtproto-media?channel=${encodeURIComponent(cleanChannel)}&msgId=${msg.id}`,
            type: 'image',
            alt: `${details.channelName} media`,
          });
          break;
        }
        if (
          item instanceof Api.MessageExtendedMedia &&
          item.media instanceof Api.MessageMediaDocument &&
          item.media.document instanceof Api.Document
        ) {
          appendDocumentMedia(item.media.document, msg.id);
          if (mediaItems.length > 0) break;
        }
      }
    }

    if (!text && mediaItems.length === 0) continue;

    const postedAtMs = (msg.date || Math.floor(now / 1000)) * 1000;
    const enrichedMediaItems = mediaGroupId
      ? mediaItems.map((m) => ({ ...m, mediaGroupId, albumId: mediaGroupId }))
      : mediaItems;

    posts.push({
      id: `tg-${cleanChannel.toLowerCase()}-${msg.id}`,
      messageId: msg.id,
      channelId: details.channelId,
      channelName: details.channelName,
      channelHandle: details.channelHandle,
      verified: details.verified,
      text,
      mediaItems: enrichedMediaItems,
      forwardedFrom,
      postedAtMs,
      timestamp: formatRelativeTimeLabel(postedAtMs, now),
    });
  }

  // Merge ALL messages with the same non-empty mediaGroupId into a single album post (works for 2-10+ item albums)
  const chronologicalPosts = [...posts].sort((a, b) => a.messageId - b.messageId);
  const groupedAlbums = new Map<string, PulledTelegramPost>();
  const mergedPosts: PulledTelegramPost[] = [];

  for (const post of chronologicalPosts) {
    const groupId = post.mediaItems?.[0]?.mediaGroupId;
    if (!groupId) {
      mergedPosts.push(post);
      continue;
    }

    const existing = groupedAlbums.get(groupId);
    if (!existing) {
      groupedAlbums.set(groupId, post);
      mergedPosts.push(post);
      continue;
    }

    const existingIds = new Set(existing.mediaItems.map((m) => m.id));
    const newItems = post.mediaItems.filter((m) => !existingIds.has(m.id));
    existing.mediaItems = [...existing.mediaItems, ...newItems];
    if (!existing.text.trim() && post.text.trim()) {
      existing.text = post.text;
    }
    if (post.text.trim().length > existing.text.trim().length) {
      existing.text = post.text;
    }
    if (post.messageId > existing.messageId) {
      existing.messageId = post.messageId;
      existing.id = post.id;
      existing.postedAtMs = Math.max(existing.postedAtMs, post.postedAtMs);
      existing.timestamp = post.timestamp;
    }
  }

  mergedPosts.sort((a, b) => b.messageId - a.messageId);

  return {
    ok: true,
    channelId: details.channelId,
    channelName: details.channelName,
    channelHandle: details.channelHandle,
    verified: details.verified,
    posts: mergedPosts,
    latestMessageId: maxSeenMessageId ?? (mergedPosts.length > 0 ? mergedPosts[0].messageId : null),
  };
  } finally {
    releaseSlot();
  }
}

function pickBestDocumentThumb(doc: Api.Document): Api.TypePhotoSize | null {
  if (!Array.isArray(doc.thumbs) || doc.thumbs.length === 0) return null;
  const usable = doc.thumbs.filter((t) => !(t instanceof Api.PhotoPathSize));
  if (usable.length === 0) return null;

  const weightOf = (t: Api.TypePhotoSize): number => {
    if (t instanceof Api.PhotoSizeProgressive) {
      return Math.max(0, ...(t.sizes || [0])) + 100_000;
    }
    if (t instanceof Api.PhotoSize) {
      return (t.size || 0) + 100_000;
    }
    if (t instanceof Api.PhotoCachedSize) {
      return (t.bytes?.length || 0) + 1_000;
    }
    if (t instanceof Api.PhotoStrippedSize) {
      return t.bytes?.length || 1;
    }
    return 0;
  };

  usable.sort((a, b) => weightOf(a) - weightOf(b));
  return usable[usable.length - 1] ?? null;
}

export async function downloadMtprotoMessageMedia(
  channelUsername: string,
  msgId: number,
  options?: { thumbOnly?: boolean }
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const thumbOnly = Boolean(options?.thumbOnly);
  const cacheKey = `msg:${channelUsername.toLowerCase()}:${msgId}:${thumbOnly ? 't' : 'f'}`;
  const cached = mediaCache.get(cacheKey);
  if (cached) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  const client = await getMtprotoClient();
  if (!client) return null;

  const cleanChannel = channelUsername.replace(/^@+/, '').trim();
  const entity = await resolveChannelEntityCached(client, cleanChannel);
  const messages = await withTimeout(
    client.getMessages(entity, { ids: [msgId] }),
    6_000,
    'getMediaMessage'
  );
  const msg = messages[0];
  if (!(msg instanceof Api.Message) || !msg.media) return null;

  let downloaded: string | Buffer | undefined;
  let contentType = 'image/jpeg';

  const media = msg.media;
  if (thumbOnly) {
    if (media instanceof Api.MessageMediaPhoto) {
      downloaded = await withTimeout(client.downloadMedia(msg, {}), 10_000, 'downloadPhoto');
    } else if (media instanceof Api.MessageMediaDocument) {
      const videoCover = 'videoCover' in media ? media.videoCover : undefined;
      if (videoCover instanceof Api.Photo) {
        downloaded = await withTimeout(
          client.downloadMedia(new Api.MessageMediaPhoto({ photo: videoCover }), {}),
          10_000,
          'downloadVideoCover'
        );
      } else if (media.document instanceof Api.Document) {
        if ((media.document.mimeType || '').startsWith('image/')) {
          contentType = media.document.mimeType || 'image/jpeg';
          downloaded = await withTimeout(
            client.downloadMedia(msg, {}),
            10_000,
            'downloadImageDoc'
          );
        } else {
          const pickedThumb = pickBestDocumentThumb(media.document);
          if (!pickedThumb) {
            return null;
          }
          downloaded = await withTimeout(
            client.downloadMedia(msg, { thumb: pickedThumb }),
            10_000,
            'downloadDocThumb'
          );
        }
      }
    } else if (media instanceof Api.MessageMediaWebPage && media.webpage instanceof Api.WebPage) {
      if (media.webpage.photo instanceof Api.Photo) {
        downloaded = await withTimeout(
          client.downloadMedia(new Api.MessageMediaPhoto({ photo: media.webpage.photo }), {}),
          10_000,
          'downloadWebPagePhoto'
        );
      } else if (media.webpage.document instanceof Api.Document) {
        const pickedThumb = pickBestDocumentThumb(media.webpage.document);
        if (!pickedThumb) {
          return null;
        }
        downloaded = await withTimeout(
          client.downloadMedia(
            new Api.MessageMediaDocument({ document: media.webpage.document }),
            { thumb: pickedThumb }
          ),
          10_000,
          'downloadWebPageThumb'
        );
      }
    } else {
      return null;
    }
  } else {
    if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
      if (Number(media.document.size || 0) > 15 * 1024 * 1024) {
        return null;
      }
      if (media.document.mimeType) {
        contentType = media.document.mimeType;
      }
    }
    downloaded = await withTimeout(client.downloadMedia(msg, {}), 15_000, 'downloadMedia');
  }

  if (!downloaded) return null;
  const buffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded);
  if (buffer.length === 0) return null;

  setMediaCache(cacheKey, buffer, contentType);
  return { buffer, contentType };
}

export async function fetchMtprotoUserProfile(
  targetUsername: string,
  options?: { forceRefresh?: boolean; allowClientReset?: boolean }
): Promise<MtprotoUserIdentity | null> {
  touchMtprotoActivity();
  const isMe = targetUsername === 'me';
  const allowClientReset = options?.allowClientReset !== false;

  if (
    isMe &&
    !options?.forceRefresh &&
    cachedOwnerProfile &&
    Date.now() - cachedOwnerProfileFetchedAt < 15_000
  ) {
    return cachedOwnerProfile;
  }

  if (isMe && inFlightMeProfile && allowClientReset) {
    return inFlightMeProfile;
  }

  const runFetch = async (): Promise<MtprotoUserIdentity | null> => {
    async function resolveEntity(client: TelegramClient): Promise<Api.User | null> {
      if (isMe) {
        const meEntity = await client.getMe().catch(() => null);
        if (meEntity instanceof Api.User) {
          return meEntity;
        }
        const users = await client
          .invoke(new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }))
          .catch(() => []);
        const first = Array.isArray(users) ? users[0] : null;
        return first instanceof Api.User ? first : null;
      }
      const entity = await client
        .getEntity(targetUsername.replace(/^@+/, '').trim())
        .catch(() => null);
      return entity instanceof Api.User ? entity : null;
    }

    let client = allowClientReset ? await getMtprotoClient() : cachedClient;
    if (!client) {
      return isMe ? cachedOwnerProfile : null;
    }

    let entity = await resolveEntity(client);

    if (!entity && isMe && allowClientReset) {
      await resetCachedMtprotoClient(client);
      client = await getMtprotoClient();
      if (client) {
        entity = await resolveEntity(client);
      }
    }

    if (!client || !entity) {
      return isMe ? cachedOwnerProfile : null;
    }

  let bio = '';
  try {
    const full = await client.invoke(new Api.users.GetFullUser({ id: entity }));
    bio = full.fullUser?.about?.trim() || '';
  } catch {
    bio = isMe && cachedOwnerProfile ? cachedOwnerProfile.bio : '';
  }

  const fullName = [entity.firstName, entity.lastName].filter(Boolean).join(' ').trim();
  const rawUsername = entity.username?.trim() || '';
  const phoneDisplay = entity.phone ? `+${entity.phone.replace(/^\+/, '')}` : undefined;
  const displayHandle = rawUsername
    ? `@${rawUsername.toLowerCase()}`
    : isMe
      ? phoneDisplay || `id:${String(entity.id)}`
      : `@${targetUsername.replace(/^@+/, '').toLowerCase()}`;

  let lastSeen = 'last seen recently';
  if (isMe || entity.status instanceof Api.UserStatusOnline) {
    lastSeen = 'online';
  } else if (entity.status instanceof Api.UserStatusOffline && entity.status.wasOnline) {
    const diffMin = Math.max(
      1,
      Math.floor((Date.now() - entity.status.wasOnline * 1000) / 60_000)
    );
    lastSeen =
      diffMin < 60
        ? `last seen ${diffMin}m ago`
        : diffMin < 1440
          ? `last seen ${Math.floor(diffMin / 60)}h ago`
          : 'last seen recently';
  }

  const hasPhoto = Boolean(entity.photo && !(entity.photo instanceof Api.UserProfilePhotoEmpty));
  const avatarTarget = isMe
    ? 'me'
    : (rawUsername || targetUsername.replace(/^@+/, '')).toLowerCase();
  const avatarUrl = hasPhoto
    ? `/api/telegram/mtproto-avatar?target=${encodeURIComponent(avatarTarget)}&v=${entity.photo instanceof Api.UserProfilePhoto ? String(entity.photo.photoId) : '1'}`
    : null;

  const cleanFallbackName = rawUsername || phoneDisplay || 'Telegram User';

  const profile: MtprotoUserIdentity = {
    id: isMe ? 'owner-primary' : `admin-${(rawUsername || targetUsername.replace(/^@+/, '')).toLowerCase()}`,
    telegramId: String(entity.id),
    username: displayHandle,
    name: fullName || cleanFallbackName,
    phone: phoneDisplay,
    bio,
    avatarUrl,
    verified: Boolean(entity.verified),
    lastSeen,
    fetchedFromTelegram: true,
  };

    if (isMe) {
      cachedOwnerProfile = profile;
      cachedOwnerProfileFetchedAt = Date.now();
      persistTelegramSessionToStore();
    }

    return profile;
  };

  if (!isMe || !allowClientReset) {
    return runFetch();
  }

  inFlightMeProfile = runFetch().finally(() => {
    inFlightMeProfile = null;
  });
  return inFlightMeProfile;
}

export async function downloadMtprotoProfilePhoto(
  target: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const cacheKey = `pfp:${target.toLowerCase()}`;
  const cached = mediaCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 5 * 60_000) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  const client = await getMtprotoClient();
  if (!client) return null;

  const entity =
    target === 'me'
      ? await withTimeout(client.getMe(), 6_000, 'getMe')
      : await withTimeout(
          client.getEntity(target.replace(/^@+/, '').trim()),
          6_000,
          'getProfileEntity'
        );
  if (!entity) return null;

  const downloaded = await withTimeout(
    client.downloadProfilePhoto(entity, { isBig: true }),
    7_500,
    'downloadProfilePhoto'
  );
  if (!downloaded) return null;
  const buffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded);
  if (buffer.length === 0) return null;

  const contentType = 'image/jpeg';
  setMediaCache(cacheKey, buffer, contentType);
  return { buffer, contentType };
}
