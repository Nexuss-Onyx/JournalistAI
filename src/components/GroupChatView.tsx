import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  BadgeCheck,
  BellOff,
  CheckCheck,
  Info,
  MoreHorizontal,
  Paperclip,
  Pin,
  Reply,
  Search,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminGroupConfig,
  DirectMessageReply,
  GroupMessage,
  TelegramUserProfile,
} from '../types';
import { ProfileAvatar } from './BrandMark';
import { MessageContextMenu, type ContextMenuTarget } from './MessageContextMenu';

interface GroupChatViewProps {
  group: AdminGroupConfig;
  owner: TelegramUserProfile;
  members: TelegramUserProfile[];
  messages: GroupMessage[];
  readOnly?: boolean;
  onBack: () => void;
  onOpenGroupDetails: () => void;
  onSendMessage: (params: {
    text: string;
    replyTo?: DirectMessageReply;
    mediaUrl?: string;
  }) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onPinMessage: (msg: GroupMessage | null) => void;
}

function readFileAsCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result || file.type === 'image/svg+xml') {
        resolve(result);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(result);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => resolve(result);
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

export function GroupChatView({
  group,
  owner,
  members,
  messages,
  readOnly = false,
  onBack,
  onOpenGroupDetails,
  onSendMessage,
  onToggleReaction,
  onPinMessage,
}: GroupChatViewProps) {
  const [draftText, setDraftText] = useState('');
  const [replyTo, setReplyTo] = useState<DirectMessageReply | null>(null);
  const [pendingMediaUrl, setPendingMediaUrl] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [contextTarget, setContextTarget] = useState<ContextMenuTarget | null>(null);
  const [copiedToast, setCopiedToast] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomAnchorRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  function openContextMenuForMessage(
    msg: GroupMessage,
    senderName: string,
    x: number,
    y: number
  ) {
    if (readOnly) return;
    setContextTarget({
      messageId: msg.id,
      senderName,
      text: msg.text || 'Photo',
      isPinned: group.pinnedMessage?.id === msg.id,
      reactions: msg.reactions ?? [],
      x,
      y,
    });
  }

  function handleCopyMessageText(text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedToast(true);
    window.setTimeout(() => setCopiedToast(false), 1800);
  }

  const memberMap = useMemo(() => {
    const map = new Map<string, TelegramUserProfile>();
    for (const m of members) {
      map.set(m.id, m);
    }
    return map;
  }, [members]);

  const filteredMessages = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.text.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q)
    );
  }, [messages, chatSearch]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    if (!draftText.trim() && !pendingMediaUrl) return;
    onSendMessage({
      text: draftText,
      replyTo: replyTo ?? undefined,
      mediaUrl: pendingMediaUrl ?? undefined,
    });
    setDraftText('');
    setReplyTo(null);
    setPendingMediaUrl(null);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readFileAsCompressedDataUrl(file);
      if (dataUrl) {
        setPendingMediaUrl(dataUrl);
        inputRef.current?.focus();
      }
    } catch {
      // Ignore unreadable image
    }
  }

  return (
    <div
      data-testid="group-chat-view"
      className="flex flex-col h-[calc(100dvh-3rem-3.25rem)] sm:h-[calc(100dvh-3.5rem-3.25rem)] md:h-[calc(100dvh-3.5rem)] bg-white dark:bg-black"
    >
      {/* Group Header Bar */}
      <div className="shrink-0 px-2 sm:px-3 py-2 bg-white/95 dark:bg-black/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-900 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Profile"
          className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        {/* Clickable Group Name Bar -> Opens Group Details / Rename & PFP Modal */}
        <button
          type="button"
          onClick={onOpenGroupDetails}
          data-testid="group-name-bar"
          aria-label={`Open ${group.name} group settings`}
          className="flex-1 min-w-0 px-2 py-1 rounded-2xl flex items-center gap-3 text-left hover:bg-neutral-100 dark:hover:bg-neutral-900/80 transition-colors cursor-pointer"
        >
          {group.avatarUrl ? (
            <img
              src={group.avatarUrl}
              alt={`${group.name} group avatar`}
              className="w-9 h-9 rounded-full object-cover border border-neutral-200 dark:border-neutral-800 grayscale contrast-110 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <span className="block text-sm font-semibold text-neutral-950 dark:text-white truncate">
              {group.name}
            </span>
            <span className="block text-[11px] text-neutral-500 truncate">
              <span className="font-mono tabular-nums">{members.length}</span>{' '}
              {members.length === 1 ? 'member' : 'members'}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              setChatSearch('');
            }}
            aria-label="Search group messages"
            aria-pressed={searchOpen}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              searchOpen
                ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                : 'text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenGroupDetails}
            aria-label="Group info and settings"
            className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Pinned Message Banner (matching Reference layout in monochrome) */}
      {group.pinnedMessage && (
        <div
          data-testid="group-pinned-banner"
          className="shrink-0 px-4 py-2 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50 dark:bg-neutral-950 flex items-center justify-between gap-3"
        >
          <button
            type="button"
            onClick={() => {
              const targetEl = group.pinnedMessage
                ? messageRefs.current.get(group.pinnedMessage.id)
                : null;
              targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <Pin className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
            <div className="min-w-0">
              <span className="block text-[11px] font-semibold text-neutral-950 dark:text-white">
                Pinned message
              </span>
              <span className="block text-xs text-neutral-500 truncate">
                {group.pinnedMessage.text}
              </span>
            </div>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => onPinMessage(null)}
              aria-label="Unpin message"
              className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Collapsible Group Search */}
      {searchOpen && (
        <div className="shrink-0 px-4 py-2 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50 dark:bg-neutral-950 flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          <input
            type="search"
            autoFocus
            value={chatSearch}
            onChange={(e) => setChatSearch(e.target.value)}
            placeholder="Search admins group chat..."
            aria-label="Search group messages"
            className="flex-1 bg-transparent text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none"
          />
          {chatSearch && (
            <button
              type="button"
              onClick={() => setChatSearch('')}
              aria-label="Clear group search"
              className="text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Group Conversation Stream */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-2.5 bg-neutral-50/70 dark:bg-black">
        {filteredMessages.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-neutral-950 dark:text-white">
              {group.name}
            </p>
            <p className="text-xs text-neutral-500 max-w-xs mx-auto">
              All {members.length} admins & owner are connected in this single group chat.
            </p>
          </div>
        ) : (
          filteredMessages.map((msg, idx) => {
            const isOwner = msg.senderId === owner.id || msg.senderRole === 'owner';
            const prevMsg = filteredMessages[idx - 1];
            const showDateChip = !prevMsg || prevMsg.dateLabel !== msg.dateLabel;
            const liveMember = memberMap.get(msg.senderId);
            const displayName = liveMember?.name ?? msg.senderName;
            const displayAvatar = liveMember?.avatarUrl ?? msg.senderAvatarUrl;
            const displayUsername = liveMember?.username ?? msg.senderUsername ?? '@admin';

            return (
              <React.Fragment key={msg.id}>
                {showDateChip && (
                  <div className="flex justify-center py-1">
                    <span className="text-[11px] font-medium text-neutral-500 px-3 py-1 rounded-full bg-neutral-200/70 dark:bg-neutral-900">
                      {msg.dateLabel}
                    </span>
                  </div>
                )}

                <div
                  ref={(el) => {
                    if (el) messageRefs.current.set(msg.id, el);
                    else messageRefs.current.delete(msg.id);
                  }}
                  data-testid={`group-msg-${msg.id}`}
                  className={`group flex items-end gap-1.5 ${
                    isOwner ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {!isOwner && (
                    <div className="w-7 shrink-0">
                      <ProfileAvatar
                        name={displayName}
                        username={displayUsername}
                        avatarUrl={displayAvatar}
                        className="w-7 h-7"
                        textSizeClass="text-[10px]"
                      />
                    </div>
                  )}

                  {isOwner && !readOnly && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          openContextMenuForMessage(msg, displayName, rect.left, rect.top);
                        }}
                        aria-label={`Message actions for ${displayName} message`}
                        data-testid={`group-msg-menu-${msg.id}`}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-opacity cursor-pointer"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo({
                            id: msg.id,
                            senderName: displayName,
                            text: msg.text || 'Photo',
                          });
                          inputRef.current?.focus();
                        }}
                        aria-label="Reply to message"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-opacity cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openContextMenuForMessage(msg, displayName, e.clientX, e.clientY);
                    }}
                    onTouchStart={(e) => {
                      const touch = e.touches[0];
                      if (!touch) return;
                      const tx = touch.clientX;
                      const ty = touch.clientY;
                      if (longPressTimerRef.current) {
                        window.clearTimeout(longPressTimerRef.current);
                      }
                      longPressTimerRef.current = window.setTimeout(() => {
                        openContextMenuForMessage(msg, displayName, tx, ty);
                      }, 420);
                    }}
                    onTouchEnd={() => {
                      if (longPressTimerRef.current) {
                        window.clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    onTouchMove={() => {
                      if (longPressTimerRef.current) {
                        window.clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    className={`max-w-[84%] sm:max-w-[76%] rounded-2xl px-3.5 py-2.5 shadow-2xs select-text ${
                      isOwner
                        ? 'bg-neutral-950 text-white dark:bg-neutral-100 dark:text-neutral-950 rounded-br-sm'
                        : 'bg-white text-neutral-950 dark:bg-neutral-900 dark:text-neutral-100 border border-neutral-200/80 dark:border-neutral-800 rounded-bl-sm'
                    }`}
                  >
                    {/* Sender Name + Role Header on Incoming Group Messages */}
                    {!isOwner && (
                      <div className="mb-1 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="text-xs font-semibold text-neutral-950 dark:text-white truncate">
                            {displayName}
                          </span>
                          {(liveMember?.verified ?? msg.senderVerified) && (
                            <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                          )}
                        </div>
                        <span className="text-[10px] font-medium text-neutral-400 shrink-0">
                          Admin
                        </span>
                      </div>
                    )}

                    {/* Quoted Reply Block */}
                    {msg.replyTo && (
                      <div
                        className={`mb-2 rounded-xl px-2.5 py-1.5 text-xs ${
                          isOwner
                            ? 'bg-white/10 dark:bg-black/10 text-neutral-200 dark:text-neutral-700'
                            : 'bg-neutral-100 dark:bg-neutral-800/80 text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        <span className="block font-semibold text-[11px] truncate">
                          {msg.replyTo.senderName}
                        </span>
                        <span className="block text-[11px] opacity-80 truncate">
                          {msg.replyTo.text}
                        </span>
                      </div>
                    )}

                    {/* Media Attachment */}
                    {msg.mediaUrl && (
                      <div className="mb-2 overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
                        <img
                          src={msg.mediaUrl}
                          alt="Shared group media"
                          referrerPolicy="no-referrer"
                          className="w-full max-h-60 object-cover grayscale"
                        />
                      </div>
                    )}

                    {/* Message Text */}
                    {msg.text && (
                      <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words font-[family-name:var(--font-ethiopic)]">
                        {msg.text}
                      </p>
                    )}

                    {/* Reactions & Timestamp Row */}
                    <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        {(msg.reactions ?? []).map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              if (!readOnly) onToggleReaction(msg.id, r.emoji);
                            }}
                            className={`h-6 px-2 rounded-full text-[11px] font-mono tabular-nums flex items-center gap-1 transition-colors ${
                              readOnly ? 'cursor-default' : 'cursor-pointer'
                            } ${
                              r.reactedByOwner
                                ? isOwner
                                  ? 'bg-white text-black dark:bg-black dark:text-white'
                                  : 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                                : isOwner
                                  ? 'bg-white/15 text-neutral-200 dark:bg-black/10 dark:text-neutral-700'
                                  : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span>{r.count}</span>
                          </button>
                        ))}
                      </div>

                      <span
                        className={`ml-auto flex items-center gap-1 text-[10px] font-mono tabular-nums shrink-0 ${
                          isOwner
                            ? 'text-neutral-300 dark:text-neutral-600'
                            : 'text-neutral-400 dark:text-neutral-500'
                        }`}
                      >
                        {group.pinnedMessage?.id === msg.id && (
                          <Pin className="w-2.5 h-2.5" aria-label="Pinned" />
                        )}
                        {msg.edited && <span>edited</span>}
                        <span>{msg.timestamp}</span>
                        {isOwner && <CheckCheck className="w-3.5 h-3.5" />}
                      </span>
                    </div>
                  </div>

                  {!isOwner && !readOnly && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo({
                            id: msg.id,
                            senderName: displayName,
                            text: msg.text || 'Photo',
                          });
                          inputRef.current?.focus();
                        }}
                        aria-label="Reply to admin group message"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-opacity cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          openContextMenuForMessage(msg, displayName, rect.left, rect.top);
                        }}
                        aria-label={`Message actions for ${displayName} message`}
                        data-testid={`group-msg-menu-${msg.id}`}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-opacity cursor-pointer"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}

        <div ref={bottomAnchorRef} />
      </div>

      {/* Bottom Message Composer or Read-Only Notice */}
      {readOnly ? (
        <div
          data-testid="chat-readonly-notice"
          className="shrink-0 bg-neutral-50 dark:bg-neutral-950 border-t border-neutral-200 dark:border-neutral-900 px-4 py-3.5 flex items-center justify-center gap-2 text-xs text-neutral-500"
        >
          <BellOff className="w-3.5 h-3.5 shrink-0" />
          <span>Muted · Read-only permission</span>
        </div>
      ) : (
        <div className="shrink-0 bg-white dark:bg-black border-t border-neutral-200 dark:border-neutral-900">
          {replyTo && (
            <div className="px-4 py-2 border-b border-neutral-200/70 dark:border-neutral-900 flex items-center justify-between gap-3 bg-neutral-50 dark:bg-neutral-950">
              <div className="flex items-center gap-2 min-w-0">
                <Reply className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                <div className="min-w-0">
                  <span className="block text-[11px] font-semibold text-neutral-950 dark:text-white truncate">
                    Reply to {replyTo.senderName}
                  </span>
                  <span className="block text-[11px] text-neutral-500 truncate">
                    {replyTo.text}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                aria-label="Cancel reply"
                className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pendingMediaUrl && (
            <div className="px-4 py-2 border-b border-neutral-200/70 dark:border-neutral-900 flex items-center justify-between gap-3 bg-neutral-50 dark:bg-neutral-950">
              <div className="flex items-center gap-2.5">
                <img
                  src={pendingMediaUrl}
                  alt="Pending upload"
                  className="w-10 h-10 rounded-lg object-cover grayscale border border-neutral-200 dark:border-neutral-800"
                />
                <span className="text-xs text-neutral-600 dark:text-neutral-400">
                  Image attached
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingMediaUrl(null)}
                aria-label="Remove attached image"
                className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="px-3 py-2.5 flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleFileSelect(e)}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach photo to group chat"
              className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <input
              ref={inputRef}
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Write a message..."
              aria-label="Write a message to admins group"
              data-testid="group-message-input"
              className="flex-1 h-10 px-4 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-transparent focus:border-neutral-300 dark:focus:border-neutral-700 text-sm text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none"
            />

            <button
              type="submit"
              disabled={!draftText.trim() && !pendingMediaUrl}
              aria-label="Send group message"
              data-testid="group-send-btn"
              className="w-10 h-10 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-35 hover:opacity-85 transition-opacity cursor-pointer shrink-0"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Copied Confirmation Toast */}
      {copiedToast && (
        <div
          role="status"
          data-testid="copied-toast"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium shadow-lg"
        >
          Message copied
        </div>
      )}

      {/* Group Message Context Menu */}
      <MessageContextMenu
        target={contextTarget}
        onClose={() => setContextTarget(null)}
        onSelectReaction={(emoji) => {
          if (contextTarget) {
            onToggleReaction(contextTarget.messageId, emoji);
          }
        }}
        onReply={() => {
          if (contextTarget) {
            setReplyTo({
              id: contextTarget.messageId,
              senderName: contextTarget.senderName,
              text: contextTarget.text,
            });
            inputRef.current?.focus();
          }
        }}
        onTogglePin={() => {
          if (!contextTarget) return;
          if (contextTarget.isPinned) {
            onPinMessage(null);
          } else {
            const targetMsg = messages.find((m) => m.id === contextTarget.messageId);
            if (targetMsg) {
              onPinMessage(targetMsg);
            }
          }
        }}
        onCopy={() => {
          if (contextTarget) {
            handleCopyMessageText(contextTarget.text);
          }
        }}
      />
    </div>
  );
}
