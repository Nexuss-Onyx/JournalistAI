export type PostCategory = 'All' | 'World' | 'Tech' | 'Economy' | 'Culture';

export type NavTab = 'feed' | 'explore' | 'queue' | 'drafts' | 'sources' | 'profile';

export type ExploreFilter = 'liked' | 'disliked' | 'bookmarked' | null;

export type VoteState = 'up' | 'down' | null;

export interface MediaItem {
  id: string;
  url: string;
  type: 'image' | 'video';
  alt?: string;
  albumId?: string;
  mediaGroupId?: string;
}

export interface AdjustmentComment {
  id: string;
  author: 'user' | 'ai';
  text: string;
  timestamp: string;
  revisedSnapshot?: string;
}

export interface NewsPost {
  id: string;
  channelId: string;
  sourceName: string;
  sourceHandle: string;
  verified: boolean;
  forwardedFrom?: string;
  category?: Exclude<PostCategory, 'All'>;
  timestamp: string;
  amharicText: string;
  englishText?: string;
  isEnglishSource?: boolean;
  originalText: string;
  mediaItems?: MediaItem[];
  upCount: number;
  downCount: number;
  vote: VoteState;
  bookmarked: boolean;
  viewsCount: number;
  viewed: boolean;
  comments: AdjustmentComment[];
  adjusted: boolean;
  reactions?: GroupMessageReaction[];
  telegramMessageId?: number;
  rawPulled?: boolean;
  postedAtMs?: number;
  publishedToChannelAt?: number;
  publishedChannelHandle?: string;
  publishedTelegramMessageId?: number | null;
  editorialVerdict?: string;
  polisherMode?: string;
  polisherDirective?: string;
  storyThreadId?: string;
  memoryId?: string;
}

export interface PulledTelegramPost {
  id: string;
  messageId: number;
  channelId: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  text: string;
  originalText?: string;
  englishText?: string;
  isEnglishSource?: boolean;
  processedText?: string;
  processed?: boolean;
  mediaItems: MediaItem[];
  forwardedFrom?: string;
  postedAtMs: number;
  timestamp: string;
  editorialVerdict?: string;
  polisherMode?: string;
  polisherDirective?: string;
  storyThreadId?: string;
  memoryId?: string;
}

export interface QueuedRawPost {
  id: string;
  messageId: number;
  channelId: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  originalText: string;
  mediaItems: MediaItem[];
  forwardedFrom?: string;
  postedAtMs: number;
  timestamp: string;
  queuedAt: number;
  status?: 'queued' | 'processing' | 'paused';
  lastError?: string | null;
  attempts?: number;
  lastAttemptAt?: number | null;
  nextRetryAt?: number | null;
  priority?: number;
  redundancyScore?: number;
  redundancyClusterId?: string;
  similarItemIds?: string[];
  triageReason?: string;
  triagedAt?: number;
  batchVerdict?: string;
  batchPolisherMode?: string;
  batchPolisherDirective?: string;
  batchStoryKey?: string;
  batchStoryThreadId?: string;
  batchConfirmationStage?: number;
}

export interface TriageAssessment {
  itemId: string;
  priority: number;
  redundancyScore: number;
  clusterId: string;
  similarItemIds: string[];
  reason: string;
}

export interface GeminiWarningStatus {
  model?: string;
  configured: boolean;
  paused?: boolean;
  pauseReason?: 'manual' | 'rate_limit' | null;
  pausedAt?: number | null;
  allKeysFailed: boolean;
  totalKeys: number;
  activeKeys: number;
  exhaustedKeys: number;
  rpmLimit?: number;
  rpdLimit?: number;
  tpmLimit?: number;
  currentRpmUsed?: number;
  currentRpmCapacity?: number;
  currentTpmUsed?: number;
  currentTpmCapacity?: number;
  dailyRequestsUsed?: number;
  dailyRequestsCapacity?: number;
  lastErrorCode: number | null;
  message: string | null;
  failedAt: number | null;
  lastSucceededAt?: number | null;
}

export interface TelegramPollResponse {
  ok: boolean;
  available: boolean;
  paused?: boolean;
  reason?: string;
  source?: string;
  channel: string;
  channelName: string;
  channelHandle: string;
  verified: boolean;
  posts: PulledTelegramPost[];
  rawQueue?: QueuedRawPost[];
  latestMessageId: number | null;
  checkedCount?: number;
  filteredCount?: number;
  rejectedCount?: number;
  fetchedAt: number;
  aiWarning?: GeminiWarningStatus | null;
}

export interface TelegramRefreshResponse {
  ok: boolean;
  paused?: boolean;
  refreshedAt: number;
  lastSyncedAt: string | null;
  connected: boolean;
  apiConfigured?: boolean;
  sessionConfigured?: boolean;
  error?: string | null;
  aiWarning?: GeminiWarningStatus | null;
  rawQueue?: QueuedRawPost[];
  results: TelegramPollResponse[];
}

export type DraftStatus = 'draft' | 'scheduled' | 'published';

export interface DraftPost {
  id: string;
  sourceText: string;
  englishText?: string;
  isEnglishSource?: boolean;
  amharicText: string;
  sourceName: string;
  sourceHandle: string;
  mediaItems: MediaItem[];
  updatedAt: number;
  timestampLabel: string;
  status?: DraftStatus;
  scheduledFor?: number | null;
  queueOrder?: number;
  pacingReason?: string;
  sourcePostId?: string;
  sourceViewsCount?: number;
  publishedAt?: number | null;
  telegramMessageId?: number | null;
  replyToMessageId?: number | null;
  editorialVerdict?: string;
  polisherMode?: string;
  polisherDirective?: string;
  storyThreadId?: string;
  urgency?: AgiUrgency;
  preferredDaypart?: AgiDaypart;
  scheduledByAdmin?: string;
}

export type AgiDaypart =
  | 'now'
  | 'morning'
  | 'lunch'
  | 'afternoon'
  | 'tonight'
  | 'next_opening'
  | 'off_hours';

export type AgiUrgency = 'breaking' | 'high' | 'normal' | 'low';

export type AgiDecisionAction =
  | 'post_now'
  | 'reply_continue'
  | 'edit_existing'
  | 'schedule_slot'
  | 'hold_for_window'
  | 'skip_reject';

export type AgiReflectionCategory =
  | 'thread_coherence'
  | 'merge_edit'
  | 'source_pattern'
  | 'timing_cadence'
  | 'voice_quality'
  | 'dedup_memory';

export interface AgiReflectionNote {
  id: string;
  category: AgiReflectionCategory;
  lesson: string;
  evidence: string;
  createdAt: number;
}

export interface AgiDecisionRecord {
  id: string;
  itemId: string;
  itemKind: 'post' | 'draft';
  action: AgiDecisionAction;
  urgency: AgiUrgency;
  preferredDaypart: AgiDaypart;
  scheduledForMs: number | null;
  queueOrder?: number;
  targetMemoryId?: string | null;
  targetTelegramMessageId?: number | null;
  replyToMessageId?: number | null;
  editedPostText?: string | null;
  previewText: string;
  reasoning: string;
  executed: boolean;
  decidedAt: number;
}

export interface AgiWorkspaceState {
  adminTitle: string;
  lastCycleAt: number | null;
  lastCycleSummary: string | null;
  lastTemporalNote: string | null;
  publishedTodayCount: number;
  nextScheduledAt: number | null;
  recentDecisions: AgiDecisionRecord[];
  recentReflections?: AgiReflectionNote[];
  morningGreetingSentDateKey?: string | null;
  nightGreetingSentDateKey?: string | null;
  recentGreetings?: string[];
}

export interface PublisherConfig {
  targetChannel: string;
  channelTitle?: string;
  channelVerified?: boolean;
  botIsAdmin?: boolean;
  autonomousPostEnabled: boolean;
  scheduleInstruction: string;
  defaultGapMinutes: number;
  lastPublishedAt: number | null;
  workingHoursStartHour?: number;
  workingHoursEndHour?: number;
  workingTimezone?: string;
}

export type ReinforcementStage =
  | 'translation'
  | 'coherence'
  | 'journalist'
  | 'pre_agi'
  | 'consistency'
  | 'agi_admin'
  | 'daily_greeting'
  | 'all';

export type ReinforcementScope =
  | 'word_ban'
  | 'term_fix'
  | 'grammar_tense'
  | 'tone_voice'
  | 'formatting'
  | 'filter_reject'
  | 'freshness'
  | 'general';

export interface ReinforcementRule {
  id: string;
  header: string;
  description: string;
  content: string;
  scope: ReinforcementScope;
  stages: ReinforcementStage[];
  avoidPatterns?: string[];
  preferPatterns?: string[];
  sourcePostId?: string | null;
  sourceMessageId?: number | null;
  highlightedQuote?: string | null;
  createdByAdminId?: string | null;
  createdAt: number;
  updatedAt: number;
  isSeed?: boolean;
  hitCount?: number;
  active: boolean;
}

export interface ComposerSessionDraft {
  editingDraftId: string | null;
  sourceText: string;
  englishText?: string;
  isEnglishSource?: boolean;
  amharicText: string;
  sourceName: string;
  sourceHandle: string;
  mediaItems: MediaItem[];
  stage: 'compose' | 'review';
}

export interface TelegramChannel {
  id: string;
  name: string;
  handle: string;
  verified: boolean;
  active: boolean;
  postCount: number;
  addedAt?: number;
  baselineMessageId?: number | null;
}

export interface ActivityNotification {
  id: string;
  postId: string;
  type: 'adjusted' | 'translated' | 'approved';
  title: string;
  timestamp: string;
  read: boolean;
}

export type ProfileTab = 'identity' | 'admins' | 'group';

export interface TelegramUserProfile {
  id: string;
  telegramId?: string;
  name: string;
  username: string;
  phone?: string;
  bio: string;
  avatarUrl?: string | null;
  lastSeen: string;
  verified: boolean;
  role: 'owner' | 'admin';
  muted?: boolean;
  groupsInCommon?: number;
  fetchedFromTelegram?: boolean;
  invitationCode?: string;
  addedAt: number;
}

export interface InviteSession {
  role: 'owner' | 'admin';
  code: string;
  unlockedAt: number;
  adminId?: string;
  adminProfile?: TelegramUserProfile;
}

export interface TelegramAuthStatusResponse {
  authenticated: boolean;
  apiConfigured: boolean;
  sessionConfigured: boolean;
  storageMode?: 'env' | 'kv' | 'disk' | 'none';
  hasEnvSession?: boolean;
  lastSyncedAt?: string | null;
  lastMonitoredEventAt?: number | null;
  error?: string | null;
  user: TelegramUserProfile | null;
}

export interface DirectMessageReply {
  id: string;
  senderName: string;
  text: string;
}

export interface PinnedMessageInfo {
  id: string;
  senderName: string;
  text: string;
}

export interface GroupMessageReaction {
  emoji: string;
  count: number;
  reactedByOwner?: boolean;
}

export interface DirectMessage {
  id: string;
  adminId: string;
  sender: 'owner' | 'admin';
  text: string;
  timestamp: string;
  createdAt: number;
  status: 'sent' | 'read';
  replyTo?: DirectMessageReply;
  mediaUrl?: string;
  reactions?: GroupMessageReaction[];
}

export interface AdminGroupConfig {
  name: string;
  avatarUrl: string | null;
  pinnedMessage?: PinnedMessageInfo | null;
}

export interface GroupMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderUsername?: string;
  senderRole: 'owner' | 'admin';
  senderVerified?: boolean;
  senderAvatarUrl?: string | null;
  text: string;
  timestamp: string;
  dateLabel: string;
  createdAt: number;
  edited?: boolean;
  replyTo?: DirectMessageReply;
  mediaUrl?: string;
  reactions?: GroupMessageReaction[];
}


