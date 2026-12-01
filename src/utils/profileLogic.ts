import type {
  AdminGroupConfig,
  DirectMessage,
  DirectMessageReply,
  GroupMessage,
  GroupMessageReaction,
  TelegramUserProfile,
} from '../types.js';
import { formatChannelTitle } from './feedLogic.js';

export type ParsedTelegramUser =
  | { ok: true; id: string; username: string; cleanUsername: string; formattedName: string }
  | { ok: false; error: string };

export function parseTelegramUsernameInput(raw: string): ParsedTelegramUser {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a Telegram username.' };
  }

  let candidate = trimmed;

  if (/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i.test(candidate)) {
    const normalizedUrl = /^https?:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
    try {
      const url = new URL(normalizedUrl);
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length === 0) {
        return { ok: false, error: 'Telegram link is missing a username.' };
      }
      if (segments[0].startsWith('+') || segments[0].toLowerCase() === 'joinchat') {
        return { ok: false, error: 'Enter a public @username instead of an invite link.' };
      }
      candidate = segments[0];
    } catch {
      return { ok: false, error: 'Invalid Telegram username format.' };
    }
  } else if (/^https?:\/\//i.test(candidate)) {
    return { ok: false, error: 'Enter a valid Telegram @username.' };
  }

  const cleanUsername = candidate.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(cleanUsername)) {
    return {
      ok: false,
      error: 'Username must be 4-32 characters (letters, numbers, underscores).',
    };
  }

  const lower = cleanUsername.toLowerCase();
  return {
    ok: true,
    id: `admin-${lower}`,
    cleanUsername,
    username: `@${lower}`,
    formattedName: formatChannelTitle(cleanUsername),
  };
}

export const OWNER_INVITATION_CODE = '07812345';

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateAdminInvitationCode(length = 8): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += INVITE_CODE_ALPHABET[bytes[i] % INVITE_CODE_ALPHABET.length];
  }
  return code;
}

export function ensureAdminsHaveInvitationCodes(
  admins: TelegramUserProfile[]
): TelegramUserProfile[] {
  let changed = false;
  const next = admins.map((admin) => {
    if (admin.invitationCode && admin.invitationCode.trim()) {
      return admin;
    }
    changed = true;
    return {
      ...admin,
      invitationCode: generateAdminInvitationCode(),
    };
  });
  return changed ? next : admins;
}

export function canManageAdmins(role: 'owner' | 'admin' | null | undefined): boolean {
  return role === 'owner';
}

export function isAdminMutedReadOnly(
  role: 'owner' | 'admin' | null | undefined,
  muted?: boolean
): boolean {
  return role === 'admin' && Boolean(muted);
}

export function canWriteWorkspace(
  role: 'owner' | 'admin' | null | undefined,
  muted?: boolean
): boolean {
  if (role === 'owner') return true;
  if (role === 'admin') return !muted;
  return false;
}

export type InvitationVerificationResult =
  | { ok: true; role: 'owner'; code: string }
  | { ok: true; role: 'admin'; code: string; admin: TelegramUserProfile }
  | { ok: false; error: string };

export function verifyLocalInvitationCode(
  rawCode: string,
  admins: TelegramUserProfile[]
): InvitationVerificationResult {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter your invitation code.' };
  }

  if (trimmed === OWNER_INVITATION_CODE) {
    return { ok: true, role: 'owner', code: OWNER_INVITATION_CODE };
  }

  const normalized = trimmed.toUpperCase();
  const matchedAdmin = admins.find(
    (admin) =>
      typeof admin.invitationCode === 'string' &&
      admin.invitationCode.trim().toUpperCase() === normalized
  );

  if (matchedAdmin) {
    return {
      ok: true,
      role: 'admin',
      code: matchedAdmin.invitationCode!,
      admin: matchedAdmin,
    };
  }

  return { ok: false, error: 'Invalid invitation code.' };
}

export function addAdminProfile(
  admins: TelegramUserProfile[],
  nextAdmin: {
    id?: string;
    name: string;
    username: string;
    bio?: string;
    avatarUrl?: string | null;
    lastSeen?: string;
    verified?: boolean;
    groupsInCommon?: number;
    fetchedFromTelegram?: boolean;
    invitationCode?: string;
  },
  ownerUsername?: string,
  actorRole: 'owner' | 'admin' = 'owner'
): { admins: TelegramUserProfile[]; added: boolean; error?: string; addedAdmin?: TelegramUserProfile } {
  if (!canManageAdmins(actorRole)) {
    return {
      admins,
      added: false,
      error: 'Only the owner can add admins.',
    };
  }

  const normalizedUsername = nextAdmin.username.startsWith('@')
    ? nextAdmin.username.toLowerCase()
    : `@${nextAdmin.username.toLowerCase()}`;

  if (ownerUsername && normalizedUsername === ownerUsername.toLowerCase()) {
    return {
      admins,
      added: false,
      error: `${normalizedUsername} is already the owner profile.`,
    };
  }

  const exists = admins.some(
    (item) =>
      item.username.toLowerCase() === normalizedUsername ||
      (nextAdmin.id && item.id === nextAdmin.id)
  );
  if (exists) {
    return {
      admins,
      added: false,
      error: `${normalizedUsername} is already in your admins list.`,
    };
  }

  const existingCodes = new Set(
    admins
      .map((item) => item.invitationCode?.toUpperCase())
      .filter((code): code is string => Boolean(code))
  );

  let invitationCode = nextAdmin.invitationCode?.trim().toUpperCase() || '';
  while (!invitationCode || invitationCode === OWNER_INVITATION_CODE || existingCodes.has(invitationCode)) {
    invitationCode = generateAdminInvitationCode();
  }

  const profile: TelegramUserProfile = {
    id: nextAdmin.id || `admin-${normalizedUsername.slice(1)}`,
    name: nextAdmin.name.trim() || normalizedUsername.slice(1),
    username: normalizedUsername,
    bio: nextAdmin.bio?.trim() || '',
    avatarUrl: nextAdmin.avatarUrl ?? null,
    lastSeen: nextAdmin.lastSeen?.trim() || 'last seen recently',
    verified: Boolean(nextAdmin.verified),
    role: 'admin',
    muted: false,
    groupsInCommon: nextAdmin.groupsInCommon ?? 1,
    fetchedFromTelegram: Boolean(nextAdmin.fetchedFromTelegram),
    invitationCode,
    addedAt: Date.now(),
  };

  return {
    admins: [profile, ...admins],
    added: true,
    addedAdmin: profile,
  };
}

export function removeAdminProfile(
  admins: TelegramUserProfile[],
  adminId: string,
  actorRole: 'owner' | 'admin' = 'owner'
): TelegramUserProfile[] {
  if (!canManageAdmins(actorRole)) {
    return admins;
  }
  return admins.filter((item) => item.id !== adminId);
}

export function toggleAdminMute(
  admins: TelegramUserProfile[],
  adminId: string,
  actorRole: 'owner' | 'admin' = 'owner'
): TelegramUserProfile[] {
  if (!canManageAdmins(actorRole)) {
    return admins;
  }
  return admins.map((item) =>
    item.id === adminId ? { ...item, muted: !item.muted } : item
  );
}

export function updateAdminProfile(
  admins: TelegramUserProfile[],
  updated: Partial<TelegramUserProfile> & { id: string }
): TelegramUserProfile[] {
  return admins.map((item) => (item.id === updated.id ? { ...item, ...updated } : item));
}

export function appendDirectMessage(
  messagesByAdmin: Record<string, DirectMessage[]>,
  params: {
    adminId: string;
    sender: 'owner' | 'admin';
    text: string;
    replyTo?: DirectMessageReply;
    mediaUrl?: string;
    timestamp?: string;
  }
): Record<string, DirectMessage[]> {
  const text = params.text.trim();
  if (!text && !params.mediaUrl) {
    return messagesByAdmin;
  }

  const now = Date.now();
  const timeString =
    params.timestamp ??
    new Date(now).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });

  const nextMessage: DirectMessage = {
    id: `dm-${now}-${Math.random().toString(36).slice(2, 6)}`,
    adminId: params.adminId,
    sender: params.sender,
    text,
    timestamp: timeString,
    createdAt: now,
    status: 'read',
    replyTo: params.replyTo,
    mediaUrl: params.mediaUrl,
  };

  const existing = messagesByAdmin[params.adminId] ?? [];
  return {
    ...messagesByAdmin,
    [params.adminId]: [...existing, nextMessage],
  };
}

export function toggleReactionList(
  currentReactions: GroupMessageReaction[],
  emoji: string
): GroupMessageReaction[] {
  const existing = currentReactions.find((r) => r.emoji === emoji);
  if (!existing) {
    return [...currentReactions, { emoji, count: 1, reactedByOwner: true }];
  }

  if (existing.reactedByOwner) {
    const nextCount = Math.max(0, existing.count - 1);
    return nextCount === 0
      ? currentReactions.filter((r) => r.emoji !== emoji)
      : currentReactions.map((r) =>
          r.emoji === emoji ? { ...r, count: nextCount, reactedByOwner: false } : r
        );
  }

  return currentReactions.map((r) =>
    r.emoji === emoji ? { ...r, count: r.count + 1, reactedByOwner: true } : r
  );
}

export function toggleDirectMessageReaction(
  messagesByAdmin: Record<string, DirectMessage[]>,
  adminId: string,
  messageId: string,
  emoji: string
): Record<string, DirectMessage[]> {
  const thread = messagesByAdmin[adminId];
  if (!thread) return messagesByAdmin;
  return {
    ...messagesByAdmin,
    [adminId]: thread.map((msg) =>
      msg.id === messageId
        ? { ...msg, reactions: toggleReactionList(msg.reactions ?? [], emoji) }
        : msg
    ),
  };
}

export function computeChatStats(
  messages: { mediaUrl?: string; text: string }[],
  channelsCount: number
): {
  photosCount: number;
  linksCount: number;
  groupsInCommon: number;
} {
  let photosCount = 0;
  let linksCount = 0;

  for (const msg of messages) {
    if (msg.mediaUrl) photosCount += 1;
    const matches = msg.text.match(/https?:\/\/\S+|t\.me\/\S+/gi);
    if (matches) {
      linksCount += matches.length;
    }
  }

  return {
    photosCount,
    linksCount,
    groupsInCommon: Math.max(1, Math.min(channelsCount, 3)),
  };
}

export function formatAppLastSeen(lastActiveAt: number, now = Date.now()): string {
  const diffSeconds = Math.max(0, Math.floor((now - lastActiveAt) / 1000));
  if (diffSeconds < 60) return 'online';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `last seen ${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `last seen ${diffHours}h ago`;
  return 'last seen recently';
}

export function buildGroupMembersList(
  owner: TelegramUserProfile,
  admins: TelegramUserProfile[]
): TelegramUserProfile[] {
  const seen = new Set<string>();
  const result: TelegramUserProfile[] = [];
  for (const member of [owner, ...admins]) {
    if (!member?.id || seen.has(member.id)) continue;
    seen.add(member.id);
    result.push(member);
  }
  return result;
}

export function updateGroupConfig(
  current: AdminGroupConfig,
  patch: Partial<AdminGroupConfig>
): AdminGroupConfig {
  const nextName =
    typeof patch.name === 'string' && patch.name.trim()
      ? patch.name.trim()
      : current.name;
  return {
    ...current,
    ...patch,
    name: nextName,
  };
}

export function appendGroupMessage(
  messages: GroupMessage[],
  params: {
    sender: TelegramUserProfile;
    text: string;
    replyTo?: DirectMessageReply;
    mediaUrl?: string;
    timestamp?: string;
    dateLabel?: string;
  }
): GroupMessage[] {
  const text = params.text.trim();
  if (!text && !params.mediaUrl) {
    return messages;
  }

  const now = Date.now();
  const timeString =
    params.timestamp ??
    new Date(now).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });

  const nextMessage: GroupMessage = {
    id: `gm-${now}-${Math.random().toString(36).slice(2, 6)}`,
    senderId: params.sender.id,
    senderName: params.sender.name,
    senderUsername: params.sender.username,
    senderRole: params.sender.role,
    senderVerified: params.sender.verified,
    senderAvatarUrl: params.sender.avatarUrl,
    text,
    timestamp: timeString,
    dateLabel: params.dateLabel ?? 'Today',
    createdAt: now,
    replyTo: params.replyTo,
    mediaUrl: params.mediaUrl,
    reactions: [],
  };

  return [...messages, nextMessage];
}

export function toggleGroupMessageReaction(
  messages: GroupMessage[],
  messageId: string,
  emoji: string
): GroupMessage[] {
  return messages.map((msg) =>
    msg.id === messageId
      ? { ...msg, reactions: toggleReactionList(msg.reactions ?? [], emoji) }
      : msg
  );
}

export function normalizeTelegramPhoneInput(
  raw: string
): { ok: true; phone: string } | { ok: false; error: string } {
  const cleaned = raw.replace(/[\s()-]/g, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Enter your Telegram phone number with country code.' };
  }
  if (!/^\+?\d{7,15}$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Include your country code and 7-15 digits (for example +251912345678).',
    };
  }
  return {
    ok: true,
    phone: cleaned.startsWith('+') ? cleaned : `+${cleaned}`,
  };
}

export function validateTelegramOtpCode(
  raw: string
): { ok: true; code: string } | { ok: false; error: string } {
  const cleaned = raw.replace(/[\s-]+/g, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Enter the code sent to your Telegram account.' };
  }
  if (!/^\d{4,8}$/.test(cleaned)) {
    return { ok: false, error: 'Telegram verification codes are 5 digits.' };
  }
  return { ok: true, code: cleaned };
}

export function formatDisplayPhone(phone?: string): string {
  if (!phone) return 'Not available';
  const cleaned = phone.trim();
  if (cleaned.length <= 6) return cleaned;
  return `${cleaned.slice(0, 4)} ••• ${cleaned.slice(-4)}`;
}

