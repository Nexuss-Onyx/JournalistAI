import type { MediaItem } from '../src/types.js';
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

export function decodeDataUrlMedia(dataUrl: string, fallbackIndex = 0): ResolvedBinaryMedia | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  const contentType = match[1].trim() || 'image/jpeg';
  const base64Data = match[2].trim();
  if (!base64Data) return null;
  const buffer = Buffer.from(base64Data, 'base64');
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : contentType.includes('mp4')
        ? 'mp4'
        : 'jpg';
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
    overflowText: trimmed.slice(0, 4096),
  };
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

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
      body: isFormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json()) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    };
    return {
      ok: Boolean(data.ok),
      result: data.result,
      description: data.description,
      errorCode: data.error_code,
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
  downloadMtprotoMediaFn?: (
    channel: string,
    msgId: number
  ) => Promise<{ buffer: Buffer; contentType: string } | null>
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
      if (channel && Number.isFinite(msgId) && msgId > 0 && downloadMtprotoMediaFn) {
        const downloaded = await downloadMtprotoMediaFn(channel, msgId).catch(() => null);
        if (downloaded) {
          const ext = downloaded.contentType.includes('mp4') ? 'mp4' : 'jpg';
          return {
            binary: {
              buffer: downloaded.buffer,
              contentType: downloaded.contentType,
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

  if (url.startsWith('/api/telegram/avatar?') || url.startsWith('/api/telegram/avatar-proxy?')) {
    try {
      const parsed = new URL(`http://localhost${url}`);
      const targetUrl = parsed.searchParams.get('url');
      if (targetUrl && targetUrl.startsWith('https://')) {
        return { externalUrl: targetUrl };
      }
    } catch {
      return {};
    }
  }

  if (url.startsWith('https://')) {
    return { externalUrl: url };
  }

  return {};
}

export async function downloadExternalMediaAsBinary(
  externalUrl: string,
  index: number,
  fallbackType: 'image' | 'video' = 'image'
): Promise<ResolvedBinaryMedia | null> {
  if (!externalUrl.startsWith('https://')) return null;
  try {
    const response = await fetch(externalUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://t.me/',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    const contentType =
      response.headers.get('content-type')?.split(';')[0].trim() ||
      (fallbackType === 'video' ? 'video/mp4' : 'image/jpeg');
    const arrayBuffer = await response.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return null;
    const ext = contentType.includes('png')
      ? 'png'
      : contentType.includes('webp')
        ? 'webp'
        : contentType.includes('mp4') || fallbackType === 'video'
          ? 'mp4'
          : 'jpg';
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType,
      filename: `ext_${index}.${ext}`,
    };
  } catch {
    return null;
  }
}

export async function publishToTelegramChannel(params: {
  botToken: string;
  targetChannel: string;
  text: string;
  mediaItems?: MediaItem[];
  downloadMtprotoMediaFn?: (
    channel: string,
    msgId: number
  ) => Promise<{ buffer: Buffer; contentType: string } | null>;
}): Promise<PublishTelegramResult> {
  const normalized = normalizeTargetChannelInput(params.targetChannel);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const trimmedText = params.text.trim();
  const validMedia = Array.isArray(params.mediaItems) ? params.mediaItems.slice(0, 10) : [];

  if (!trimmedText && validMedia.length === 0) {
    return { ok: false, error: 'Post text or media is required before sending.' };
  }

  const resolvedMedia = await Promise.all(
    validMedia.map((item, idx) =>
      resolveMediaItemForUpload(item, idx, params.downloadMtprotoMediaFn).then((resolved) => ({
        item,
        resolved,
      }))
    )
  );
  const sendableMedia = resolvedMedia.filter(
    (entry) => Boolean(entry.resolved.externalUrl || entry.resolved.binary)
  );

  // Text-only message
  if (sendableMedia.length === 0) {
    const res = await callTelegramBotApi<{ message_id: number; chat: { id: number } }>(
      params.botToken,
      'sendMessage',
      {
        chat_id: normalized.chatId,
        text: trimmedText.slice(0, 4096),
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
    const isVideo = single.item.type === 'video';
    const method = isVideo ? 'sendVideo' : 'sendPhoto';
    const fieldName = isVideo ? 'video' : 'photo';

    let res: { ok: boolean; result?: { message_id: number }; description?: string };
    if (single.resolved.binary) {
      const form = new FormData();
      form.append('chat_id', normalized.chatId);
      if (caption) form.append('caption', caption);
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
      await callTelegramBotApi(params.botToken, 'sendMessage', {
        chat_id: normalized.chatId,
        text: overflowText,
      });
    }

    return {
      ok: true,
      messageId: res.result.message_id,
      chatId: normalized.chatId,
    };
  }

  // Multi-media album (2-10 items)
  const buildMediaGroupForm = (
    items: Array<{
      item: MediaItem;
      resolved: { externalUrl?: string; binary?: ResolvedBinaryMedia };
    }>
  ) => {
    const form = new FormData();
    form.append('chat_id', normalized.chatId);
    const mediaArray = items.map((entry, idx) => {
      const type = entry.item.type === 'video' ? 'video' : 'photo';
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
        ...(idx === 0 && caption ? { caption } : {}),
      };
    });
    form.append('media', JSON.stringify(mediaArray));
    return form;
  };

  let groupRes = await callTelegramBotApi<Array<{ message_id: number }>>(
    params.botToken,
    'sendMediaGroup',
    buildMediaGroupForm(sendableMedia)
  );

  if (
    (!groupRes.ok || !groupRes.result || groupRes.result.length === 0) &&
    sendableMedia.some((entry) => !entry.resolved.binary && Boolean(entry.resolved.externalUrl))
  ) {
    const hydratedMedia = await Promise.all(
      sendableMedia.map(async (entry, idx) => {
        if (entry.resolved.binary || !entry.resolved.externalUrl) return entry;
        const downloaded = await downloadExternalMediaAsBinary(
          entry.resolved.externalUrl,
          idx,
          entry.item.type
        );
        return downloaded ? { ...entry, resolved: { binary: downloaded } } : entry;
      })
    );
    if (hydratedMedia.some((entry) => Boolean(entry.resolved.binary))) {
      groupRes = await callTelegramBotApi<Array<{ message_id: number }>>(
        params.botToken,
        'sendMediaGroup',
        buildMediaGroupForm(hydratedMedia)
      );
    }
  }

  if (!groupRes.ok || !groupRes.result || groupRes.result.length === 0) {
    return { ok: false, error: groupRes.description || 'Failed to publish media album to Telegram.' };
  }

  if (overflowText) {
    await callTelegramBotApi(params.botToken, 'sendMessage', {
      chat_id: normalized.chatId,
      text: overflowText,
    });
  }

  return {
    ok: true,
    messageId: groupRes.result[0].message_id,
    chatId: normalized.chatId,
  };
}
