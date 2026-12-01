import type {
  AdminGroupConfig,
  DirectMessage,
  DraftPost,
  GroupMessage,
  NewsPost,
  TelegramChannel,
  TelegramUserProfile,
} from '../types';

export const INITIAL_CHANNELS: TelegramChannel[] = [];

export const INITIAL_POSTS: NewsPost[] = [];

export const INITIAL_DRAFTS: DraftPost[] = [];

export const EMPTY_OWNER_PROFILE: TelegramUserProfile = {
  id: 'owner-primary',
  name: 'Telegram User',
  username: '',
  bio: '',
  avatarUrl: null,
  lastSeen: 'online',
  verified: false,
  role: 'owner',
  groupsInCommon: 0,
  fetchedFromTelegram: false,
  addedAt: 0,
};

export const INITIAL_ADMINS: TelegramUserProfile[] = [];

export const INITIAL_DIRECT_MESSAGES: Record<string, DirectMessage[]> = {};

export const INITIAL_ADMIN_GROUP: AdminGroupConfig = {
  name: 'Admins Group',
  avatarUrl: null,
  pinnedMessage: null,
};

export const INITIAL_GROUP_MESSAGES: GroupMessage[] = [];


