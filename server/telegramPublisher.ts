import fs from 'fs';
import path from 'path';
import type { MediaItem } from '../src/types.js';
import { normalizeCustomEmojiText } from '../src/utils/emojiNormalizer.js';
import { normalizeTargetChannelInput } from '../src/utils/publishingLogic.js';

const TELEGRAM_BOT_API_BASE = 'https://api.telegram.org';

export interface TelegramBotProfile {
  id: number;
  username: string;
  firstName: string;
}

export interface ChannelVerificationResult {
  ok: boolean;
  chatId?: string;
  title?: string;
  username?: string;
  botIsAdmin?: boolean;
  canPost?: boolean;
  botUsername?: string;
  error?: string;
}

export interface PublishTelegramResult {
  ok: boolean;
  messageId?: number;
  chatId?: string;
  error?: string;
}

export interface ResolvedBinaryMedia {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

export type DownloadMtprotoMediaFn = (
  channel: string,
  msgId: number,
  options?: { thumbOnly?: boolean }
) => Promise<{ buffer: Buffer; contentType: string } | null>;

function normalizeBinaryContentType(
  rawType: string | null | undefined,
  fallbackType: 'image' | 'video'
): string {
  const clean = (rawType || '').split(';')[0].trim().toLowerCase();
  if (!clean || clean === 'application/octet-stream' || clean === 'binary/octet-stream') {
    return fallbackType === 'video' ? 'video/mp4' : 'image/jpeg';
  }
  return clean;
}

function extensionFromContentType(contentType: string, fallbackType: 'image' | 'video'): string {
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('webp')) return 'webp';
  if (contentType.includes('gif')) return 'gif';
  if (contentType.includes('mp4') || contentType.startsWith('video/') || fallbackType === 'video') {
    return 'mp4';
  }
  return 'jpg';
}

export function decodeDataUrlMedia(dataUrl: string, fallbackIndex = 0): ResolvedBinaryMedia | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  const contentType = normalizeBinaryContentType(match[1], 'image');
  const base64Data = match[2].trim();
  if (!base64Data) return null;
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0) return null;
  const fallbackKind = contentType.startsWith('video/') ? 'video' : 'image';
  const ext = extensionFromContentType(contentType, fallbackKind);
  return {
    buffer,
    contentType,
    filename: `media_${fallbackIndex}.${ext}`,
  };
}

export function splitCaptionForTelegram(text: string): {
  caption: string;
  overflowText: string | null;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { caption: '', overflowText: null };
  }
  if (trimmed.length <= 1024) {
    return { caption: trimmed, overflowText: null };
  }
  return {
    caption: '',
    overflowText: trimmed,
  };
}

async function sendTextChunksToTelegram(
  botToken: string,
  chatId: string,
  text: string
): Promise<void> {
  const clean = text.trim();
  if (!clean) return;
  for (let offset = 0; offset < clean.length; offset += 4096) {
    await callTelegramBotApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: clean.slice(offset, offset + 4096),
    });
  }
}

export async function callTelegramBotApi<T = unknown>(
  botToken: string,
  method: string,
  body: Record<string, unknown> | FormData
): Promise<{ ok: boolean; result?: T; description?: string; errorCode?: number }> {
  const cleanToken = botToken.trim();
  if (!cleanToken) {
    return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }

  const endpoint = `${TELEGRAM_BOT_API_BASE}/bot${cleanToken}/${method}`;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const timeoutMs = isFormData || method === 'sendMediaGroup' ? 60_000 : 15_000;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
      body: isFormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const rawText = await response.text();
    let data: {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } = {};
    try {
      data = JSON.parse(rawText) as typeof data;
    } catch {
      return {
        ok: false,
        errorCode: response.status,
        description: `Telegram Bot API returned HTTP ${response.status} for ${method}.`,
      };
    }
    return {
      ok: Boolean(data.ok),
      result: data.result,
      description:
        data.description ||
        (!response.ok ? `Telegram Bot API HTTP ${response.status} for ${method}.` : undefined),
      errorCode: data.error_code ?? (!response.ok ? response.status : undefined),
    };
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Network error calling Telegram Bot API.',
    };
  }
}

export async function getTelegramBotProfile(
  botToken: string
): Promise<{ ok: boolean; bot?: TelegramBotProfile; error?: string }> {
  const res = await callTelegramBotApi<{
    id: number;
    username?: string;
    first_name?: string;
  }>(botToken, 'getMe', {});

  if (!res.ok || !res.result) {
    return { ok: false, error: res.description || 'Could not verify Telegram bot token.' };
  }

  return {
    ok: true,
    bot: {
      id: res.result.id,
      username: res.result.username ? `@${res.result.username}` : '',
      firstName: res.result.first_name || 'Bot',
    },
  };
}

export async function verifyBotChannelAccess(
  botToken: string,
  rawTargetChannel: string
): Promise<ChannelVerificationResult> {
  const normalized = normalizeTargetChannelInput(rawTargetChannel);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const botRes = await getTelegramBotProfile(botToken);
  if (!botRes.ok || !botRes.bot) {
    return { ok: false, error: botRes.error || 'Bot token unavailable.' };
  }

  const chatRes = await callTelegramBotApi<{
    id: number;
    title?: string;
    username?: string;
    type?: string;
  }>(botToken, 'getChat', { chat_id: normalized.chatId });

  if (!chatRes.ok || !chatRes.result) {
    return {
      ok: false,
      botUsername: botRes.bot.username,
      error:
        chatRes.description ||
        `Bot ${botRes.bot.username} cannot see ${normalized.displayHandle}. Add ${botRes.bot.username} to the channel as an Admin with Post Messages permission.`,
    };
  }

  const memberRes = await callTelegramBotApi<{
    status?: string;
    can_post_messages?: boolean;
  }>(botToken, 'getChatMember', {
    chat_id: chatRes.result.id,
    user_id: botRes.bot.id,
  });

  const status = memberRes.result?.status ?? '';
  const botIsAdmin = status === 'administrator' || status === 'creator';
  const canPost =
    status === 'creator' ||
    (status === 'administrator' && memberRes.result?.can_post_messages !== false);

  return {
    ok: botIsAdmin && canPost,
    chatId: chatRes.result.username
      ? `@${chatRes.result.username}`
      : String(chatRes.result.id),
    title: chatRes.result.title || normalized.displayHandle,
    username: chatRes.result.username ? `@${chatRes.result.username}` : undefined,
    botIsAdmin,
    canPost,
    botUsername: botRes.bot.username,
    error:
      botIsAdmin && canPost
        ? undefined
        : `Add ${botRes.bot.username} as an administrator with "Post Messages" enabled in ${chatRes.result.title || normalized.displayHandle}.`,
  };
}

export async function resolveMediaItemForUpload(
  item: MediaItem,
  index: number,
  downloadMtprotoMediaFn?: DownloadMtprotoMediaFn
): Promise<{ externalUrl?: string; binary?: ResolvedBinaryMedia }> {
  const url = (item.url || '').trim();
  if (!url) return {};

  if (url.startsWith('data:')) {
    const decoded = decodeDataUrlMedia(url, index);
    return decoded ? { binary: decoded } : {};
  }

  if (url.startsWith('/api/telegram/mtproto-media')) {
    try {
      const parsed = new URL(`http://localhost${url}`);
      const channel = parsed.searchParams.get('channel') ?? '';
      const msgId = Number.parseInt(parsed.searchParams.get('msgId') ?? '', 10);
      const thumbParam = (parsed.searchParams.get('thumb') ?? '').trim().toLowerCase();
      const thumbOnly = thumbParam === '1' || thumbParam === 'true';

      if (channel && Number.isFinite(msgId) && msgId > 0 && downloadMtprotoMediaFn) {
        let downloaded = await downloadMtprotoMediaFn(channel, msgId, { thumbOnly }).catch(
          () => null
        );
        if (!downloaded) {
          // Single retry on transient MTProto timeout
          downloaded = await downloadMtprotoMediaFn(channel, msgId, { thumbOnly }).catch(
            () => null
          );
        }
        if (downloaded) {
          const contentType = normalizeBinaryContentType(
            downloaded.contentType,
            thumbOnly ? 'image' : item.type
          );
          const fallbackKind = contentType.startsWith('video/') ? 'video' : 'image';
          const ext = extensionFromContentType(contentType, fallbackKind);
          return {
            binary: {
              buffer: downloaded.buffer,
              contentType,
              filename: `tg_${msgId}_${index}.${ext}`,
            },
          };
        }
      }
    } catch {
      return {};
    }
    return {};
  }

  if (
    url.startsWith('/api/telegram/avatar?') ||
    url.startsWith('/api/telegram/avatar-proxy?') ||
    url.startsWith('/api/telegram/media-proxy?')
  ) {
    try {
      const parsed = new URL(`http://localhost${url}`);
      const targetUrl = (parsed.searchParams.get('url') ?? '').trim();
      if (/^https?:\/\//i.test(targetUrl)) {
        return { externalUrl: targetUrl };
      }
    } catch {
      return {};
    }
  }

  if (/^https?:\/\//i.test(url)) {
    return { externalUrl: url };
  }

  if (url.startsWith('/src/assets/') || url.startsWith('/assets/')) {
    const candidate = path.resolve(process.cwd(), url.replace(/^\/+/, ''));
    const assetsRoot = path.resolve(process.cwd(), 'src/assets');
    const publicAssetsRoot = path.resolve(process.cwd(), 'assets');
    if (
      (candidate.startsWith(assetsRoot) || candidate.startsWith(publicAssetsRoot)) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      const buffer = fs.readFileSync(candidate);
      const ext = path.extname(candidate).toLowerCase().replace('.', '');
      const contentType =
        ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'mp4'
              ? 'video/mp4'
              : 'image/jpeg';
      return {
        binary: {
          buffer,
          contentType,
          filename: path.basename(candidate),
        },
      };
    }
  }

  return {};
}

export async function downloadExternalMediaAsBinary(
  externalUrl: string,
  index: number,
  fallbackType: 'image' | 'video' = 'image'
): Promise<ResolvedBinaryMedia | null> {
  if (!/^https?:\/\//i.test(externalUrl)) return null;
  try {
    const response = await fetch(externalUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://t.me/',
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const contentType = normalizeBinaryContentType(
      response.headers.get('content-type'),
      fallbackType
    );
    const arrayBuffer = await response.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return null;
    const ext = extensionFromContentType(contentType, fallbackType);
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType,
      filename: `ext_${index}.${ext}`,
    };
  } catch {
    return null;
  }
}

async function resolveWithBoundedConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () =>
    runWorker()
  );
  await Promise.all(workers);
  return results;
}

type ResolvedAlbumEntry = {
  item: MediaItem;
  resolved: { externalUrl?: string; binary?: ResolvedBinaryMedia };
};

function resolveTelegramInputMediaType(entry: ResolvedAlbumEntry): 'photo' | 'video' {
  const mime = entry.resolved.binary?.contentType?.toLowerCase() ?? '';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'photo';
  return entry.item.type === 'video' ? 'video' : 'photo';
}

function chunkAlbumItems<T>(items: T[], maxChunk = 10): T[][] {
  if (items.length <= maxChunk) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += maxChunk) {
    chunks.push(items.slice(i, i + maxChunk));
  }
  // Telegram sendMediaGroup requires 2..10 items; avoid leaving a trailing 1-item chunk by borrowing 1 item
  if (chunks.length >= 2 && chunks[chunks.length - 1].length === 1) {
    const prev = chunks[chunks.length - 2];
    const last = chunks[chunks.length - 1];
    const moved = prev.pop();
    if (moved !== undefined) {
      last.unshift(moved);
    }
  }
  return chunks;
}

export async function publishToTelegramChannel(params: {
  botToken: string;
  targetChannel: string;
  text: string;
  mediaItems?: MediaItem[];
  replyToMessageId?: number | null;
  downloadMtprotoMediaFn?: DownloadMtprotoMediaFn;
}): Promise<PublishTelegramResult> {
  const normalized = normalizeTargetChannelInput(params.targetChannel);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const trimmedText = normalizeCustomEmojiText(params.text || '');
  const validMedia = Array.isArray(params.mediaItems)
    ? params.mediaItems.filter((item) => Boolean(item && typeof item.url === 'string' && item.url.trim()))
    : [];

  if (!trimmedText && validMedia.length === 0) {
    return { ok: false, error: 'Post text or media is required before sending.' };
  }

  const resolvedMedia = await resolveWithBoundedConcurrency(
    validMedia,
    2,
    (item, idx) =>
      resolveMediaItemForUpload(item, idx, params.downloadMtprotoMediaFn).then((resolved) => ({
        item,
        resolved,
      }))
  );

  const sendableMedia = resolvedMedia.filter((entry) =>
    Boolean(entry.resolved.externalUrl || entry.resolved.binary)
  );

  // Never silently drop media or downgrade an album into text-only or a single image
  if (validMedia.length > 0 && sendableMedia.length === 0) {
    return {
      ok: false,
      error:
        'Could not prepare the attached album/media for Telegram upload. Check Telegram session or re-attach the files.',
    };
  }
  if (validMedia.length >= 2 && sendableMedia.length < validMedia.length) {
    return {
      ok: false,
      error: `Only ${sendableMedia.length} of ${validMedia.length} album media items could be prepared. Album was not downgraded; please retry or re-attach the missing file.`,
    };
  }

  const validReplyId =
    typeof params.replyToMessageId === 'number' &&
    Number.isInteger(params.replyToMessageId) &&
    params.replyToMessageId > 0
      ? params.replyToMessageId
      : null;
  const replyParamsObj = validReplyId
    ? { message_id: validReplyId, allow_sending_without_reply: true }
    : null;

  // Text-only message
  if (sendableMedia.length === 0) {
    const res = await callTelegramBotApi<{ message_id: number; chat: { id: number } }>(
      params.botToken,
      'sendMessage',
      {
        chat_id: normalized.chatId,
        text: trimmedText.slice(0, 4096),
        ...(replyParamsObj ? { reply_parameters: replyParamsObj } : {}),
      }
    );
    if (!res.ok || !res.result) {
      return { ok: false, error: res.description || 'Failed to post message to Telegram channel.' };
    }
    return {
      ok: true,
      messageId: res.result.message_id,
      chatId: normalized.chatId,
    };
  }

  const { caption, overflowText } = splitCaptionForTelegram(trimmedText);

  // Single photo or video
  if (sendableMedia.length === 1) {
    const single = sendableMedia[0];
    const mediaKind = resolveTelegramInputMediaType(single);
    const isVideo = mediaKind === 'video';
    const method = isVideo ? 'sendVideo' : 'sendPhoto';
    const fieldName = isVideo ? 'video' : 'photo';

    let res: { ok: boolean; result?: { message_id: number }; description?: string };
    if (single.resolved.binary) {
      const form = new FormData();
      form.append('chat_id', normalized.chatId);
      if (caption) form.append('caption', caption);
      if (replyParamsObj) form.append('reply_parameters', JSON.stringify(replyParamsObj));
      const blob = new Blob([new Uint8Array(single.resolved.binary.buffer)], {
        type: single.resolved.binary.contentType,
      });
      form.append(fieldName, blob, single.resolved.binary.filename);
      res = await callTelegramBotApi<{ message_id: number }>(params.botToken, method, form);
    } else {
      res = await callTelegramBotApi<{ message_id: number }>(params.botToken, method, {
        chat_id: normalized.chatId,
        [fieldName]: single.resolved.externalUrl,
        ...(caption ? { caption } : {}),
        ...(replyParamsObj ? { reply_parameters: replyParamsObj } : {}),
      });
      if ((!res.ok || !res.result) && single.resolved.externalUrl) {
        const downloaded = await downloadExternalMediaAsBinary(
          single.resolved.externalUrl,
          0,
          single.item.type
        );
        if (downloaded) {
          const form = new FormData();
          form.append('chat_id', normalized.chatId);
          if (caption) form.append('caption', caption);
          if (replyParamsObj) form.append('reply_parameters', JSON.stringify(replyParamsObj));
          const blob = new Blob([new Uint8Array(downloaded.buffer)], {
            type: downloaded.contentType,
          });
          form.append(fieldName, blob, downloaded.filename);
          res = await callTelegramBotApi<{ message_id: number }>(params.botToken, method, form);
        }
      }
    }

    if (!res.ok || !res.result) {
      return { ok: false, error: res.description || `Failed to send ${fieldName} to Telegram.` };
    }

    if (overflowText) {
      await sendTextChunksToTelegram(params.botToken, normalized.chatId, overflowText);
    }

    return {
      ok: true,
      messageId: res.result.message_id,
      chatId: normalized.chatId,
    };
  }

  // Multi-media album (send strictly as album via sendMediaGroup; chunk if >10 items)
  const buildMediaGroupForm = (
    items: ResolvedAlbumEntry[],
    includeCaption: boolean
  ) => {
    const form = new FormData();
    form.append('chat_id', normalized.chatId);
    if (includeCaption && replyParamsObj) {
      form.append('reply_parameters', JSON.stringify(replyParamsObj));
    }
    const mediaArray = items.map((entry, idx) => {
      const type = resolveTelegramInputMediaType(entry);
      let mediaRef = entry.resolved.externalUrl ?? '';
      if (entry.resolved.binary) {
        const attachKey = `file_${idx}`;
        const blob = new Blob([new Uint8Array(entry.resolved.binary.buffer)], {
          type: entry.resolved.binary.contentType,
        });
        form.append(attachKey, blob, entry.resolved.binary.filename);
        mediaRef = `attach://${attachKey}`;
      }
      return {
        type,
        media: mediaRef,
        ...(idx === 0 && includeCaption && caption ? { caption } : {}),
      };
    });
    form.append('media', JSON.stringify(mediaArray));
    return form;
  };

  const albumChunks = chunkAlbumItems(sendableMedia, 10);
  let firstMessageId: number | undefined;

  for (let chunkIdx = 0; chunkIdx < albumChunks.length; chunkIdx++) {
    const chunk = albumChunks[chunkIdx];
    const includeCaption = chunkIdx === 0;

    let groupRes = await callTelegramBotApi<Array<{ message_id: number }>>(
      params.botToken,
      'sendMediaGroup',
      buildMediaGroupForm(chunk, includeCaption)
    );

    if (
      (!groupRes.ok || !groupRes.result || groupRes.result.length === 0) &&
      chunk.some((entry) => !entry.resolved.binary && Boolean(entry.resolved.externalUrl))
    ) {
      const hydratedChunk = await resolveWithBoundedConcurrency(
        chunk,
        2,
        async (entry, idx) => {
          if (entry.resolved.binary || !entry.resolved.externalUrl) return entry;
          const downloaded = await downloadExternalMediaAsBinary(
            entry.resolved.externalUrl,
            idx,
            entry.item.type
          );
          return downloaded ? { ...entry, resolved: { binary: downloaded } } : entry;
        }
      );

      if (hydratedChunk.some((entry) => Boolean(entry.resolved.binary))) {
        groupRes = await callTelegramBotApi<Array<{ message_id: number }>>(
          params.botToken,
          'sendMediaGroup',
          buildMediaGroupForm(hydratedChunk, includeCaption)
        );
      }
    }

    if (!groupRes.ok || !groupRes.result || groupRes.result.length === 0) {
      return {
        ok: false,
        error: groupRes.description || 'Failed to publish media album to Telegram.',
      };
    }

    if (firstMessageId === undefined) {
      firstMessageId = groupRes.result[0].message_id;
    }
  }

  if (overflowText) {
    await sendTextChunksToTelegram(params.botToken, normalized.chatId, overflowText);
  }

  return {
    ok: true,
    messageId: firstMessageId,
    chatId: normalized.chatId,
  };
}

/**
 * Verifies via Telegram Bot API `getChatMember` that the caller is an admin or creator
 * of the group/channel before accepting `/reinforce` feedback.
 */
export async function verifyTelegramGroupAdmin(params: {
  botToken: string;
  chatId: string;
  userId: number;
}): Promise<{ ok: boolean; isAdmin: boolean; status?: string; error?: string }> {
  const res = await callTelegramBotApi<{ status?: string }>(params.botToken, 'getChatMember', {
    chat_id: params.chatId,
    user_id: params.userId,
  });
  if (!res.ok) {
    return { ok: false, isAdmin: false, error: res.description };
  }
  const status = res.result?.status ?? '';
  const isAdmin = status === 'creator' || status === 'administrator';
  return { ok: true, isAdmin, status };
}

/**
 * Silently edits a published Telegram channel message in place (caption for media posts,
 * text for text-only posts). Treats Telegram's "message is not modified" as success.
 */
export async function editTelegramChannelMessage(params: {
  botToken: string;
  chatId: string;
  messageId: number;
  text: string;
  hasMedia?: boolean;
}): Promise<{ ok: boolean; unchanged?: boolean; error?: string }> {
  const cleanText = normalizeCustomEmojiText(params.text).trim();
  if (!cleanText) {
    return { ok: false, error: 'Edited text is empty.' };
  }

  const method = params.hasMedia ? 'editMessageCaption' : 'editMessageText';
  const payload = params.hasMedia
    ? {
        chat_id: params.chatId,
        message_id: params.messageId,
        caption: cleanText.slice(0, 1024),
      }
    : {
        chat_id: params.chatId,
        message_id: params.messageId,
        text: cleanText.slice(0, 4096),
      };

  const res = await callTelegramBotApi(params.botToken, method, payload);
  if (res.ok) {
    return { ok: true };
  }
  const desc = (res.description ?? '').toLowerCase();
  if (desc.includes('message is not modified')) {
    return { ok: true, unchanged: true };
  }
  if (
    desc.includes('there is no text in the message to edit') ||
    desc.includes('there is no caption in the message to edit')
  ) {
    const altMethod = params.hasMedia ? 'editMessageText' : 'editMessageCaption';
    const altPayload = params.hasMedia
      ? {
          chat_id: params.chatId,
          message_id: params.messageId,
          text: cleanText.slice(0, 4096),
        }
      : {
          chat_id: params.chatId,
          message_id: params.messageId,
          caption: cleanText.slice(0, 1024),
        };
    const altRes = await callTelegramBotApi(params.botToken, altMethod, altPayload);
    if (altRes.ok) {
      return { ok: true };
    }
    if ((altRes.description ?? '').toLowerCase().includes('message is not modified')) {
      return { ok: true, unchanged: true };
    }
    return { ok: false, error: altRes.description || res.description || `Failed to edit message via ${altMethod}.` };
  }
  return { ok: false, error: res.description || `Failed to edit message via ${method}.` };
}
