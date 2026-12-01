import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Camera,
  Check,
  Image as ImageIcon,
  Link2,
  Pencil,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AdminGroupConfig, TelegramUserProfile } from '../types';
import { ProfileAvatar } from './BrandMark';

interface GroupDetailsModalProps {
  open: boolean;
  group: AdminGroupConfig;
  members: TelegramUserProfile[];
  stats: {
    photosCount: number;
    linksCount: number;
  };
  canEdit?: boolean;
  onClose: () => void;
  onUpdateGroup: (patch: Partial<AdminGroupConfig>) => void;
  onSelectMember: (member: TelegramUserProfile) => void;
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
        const maxDim = 512;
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
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(result);
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

export function GroupDetailsModal({
  open,
  group,
  members,
  stats,
  canEdit = true,
  onClose,
  onUpdateGroup,
  onSelectMember,
}: GroupDetailsModalProps) {
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(group.name);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setNameInput(group.name);
      setEditingName(false);
    }
  }, [open, group.name]);

  if (!open) return null;

  function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    onUpdateGroup({ name: trimmed });
    setEditingName(false);
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readFileAsCompressedDataUrl(file);
      if (dataUrl) {
        onUpdateGroup({ avatarUrl: dataUrl });
      }
    } catch {
      // Ignore invalid image file
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${group.name} group details`}
      data-testid="group-details-modal"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div className="relative z-10 w-full sm:max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 shadow-2xl">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 px-4 py-3.5 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-900 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
            Group Info
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close group info"
            className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Group Avatar + Rename Hero */}
        <div className="px-5 pt-6 pb-5 flex flex-col items-center text-center border-b border-neutral-200 dark:border-neutral-900">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleAvatarUpload(e)}
            data-testid="group-pfp-file-input"
            className="hidden"
          />

          <div className="relative">
            {group.avatarUrl ? (
              <img
                src={group.avatarUrl}
                alt={`${group.name} group photo`}
                className="w-20 h-20 rounded-full object-cover border border-neutral-200 dark:border-neutral-800 grayscale contrast-110"
              />
            ) : (
              <div className="w-20 h-20 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black border border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                <Users className="w-8 h-8" />
              </div>
            )}

            {canEdit && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload or change group photo"
                data-testid="change-group-pfp-btn"
                className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black border-2 border-white dark:border-neutral-950 flex items-center justify-center hover:opacity-85 transition-opacity cursor-pointer shadow-sm"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!editingName || !canEdit ? (
            <div className="mt-3.5 flex items-center justify-center gap-2 max-w-full">
              <h4
                data-testid="group-modal-name"
                className="text-lg font-bold tracking-tight text-neutral-950 dark:text-white truncate"
              >
                {group.name}
              </h4>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setNameInput(group.name);
                    setEditingName(true);
                  }}
                  aria-label="Rename group"
                  data-testid="rename-group-btn"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleSaveName}
              data-testid="rename-group-form"
              className="mt-3.5 w-full flex items-center gap-2"
            >
              <input
                type="text"
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Group name"
                aria-label="Group name"
                data-testid="rename-group-input"
                className="flex-1 h-9 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-800 text-sm text-neutral-950 dark:text-white focus:outline-none focus:border-neutral-500"
              />
              <button
                type="submit"
                disabled={!nameInput.trim()}
                aria-label="Save group name"
                data-testid="save-group-name-btn"
                className="h-9 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1 disabled:opacity-35 cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingName(false)}
                aria-label="Cancel rename"
                className="w-9 h-9 rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-950 dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <p className="mt-1 text-xs text-neutral-500">
            <span className="font-mono tabular-nums">{members.length}</span>{' '}
            {members.length === 1 ? 'member' : 'members'}
          </p>

          {/* PFP Action Buttons */}
          {canEdit && (
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{group.avatarUrl ? 'Change PFP' : 'Add PFP'}</span>
              </button>

              {group.avatarUrl && (
                <button
                  type="button"
                  onClick={() => onUpdateGroup({ avatarUrl: null })}
                  aria-label="Remove group photo"
                  className="h-9 px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Shared Stats Strip */}
        <div className="divide-y divide-neutral-200/70 dark:divide-neutral-900 border-b-4 border-neutral-100 dark:border-neutral-900">
          <div className="px-5 py-3 flex items-center gap-3.5 text-sm text-neutral-800 dark:text-neutral-200">
            <ImageIcon className="w-4 h-4 text-neutral-500 shrink-0" />
            <span className="font-mono tabular-nums text-xs font-semibold">
              {stats.photosCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {stats.photosCount === 1 ? 'photo' : 'photos'}
            </span>
          </div>

          <div className="px-5 py-3 flex items-center gap-3.5 text-sm text-neutral-800 dark:text-neutral-200">
            <Link2 className="w-4 h-4 text-neutral-500 shrink-0" />
            <span className="font-mono tabular-nums text-xs font-semibold">
              {stats.linksCount}
            </span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {stats.linksCount === 1 ? 'shared link' : 'shared links'}
            </span>
          </div>
        </div>

        {/* All Admins + Owner Unified Members List */}
        <div>
          <div className="px-5 py-3 border-b border-neutral-200/70 dark:border-neutral-900 flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-950 dark:text-white">
              Members
            </span>
            <span className="text-xs font-mono tabular-nums text-neutral-500">
              {members.length}
            </span>
          </div>

          <div className="divide-y divide-neutral-200/70 dark:divide-neutral-900">
            {members.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => {
                  if (member.role === 'admin') {
                    onClose();
                    onSelectMember(member);
                  }
                }}
                className={`w-full px-5 py-3 flex items-center justify-between gap-3 text-left ${
                  member.role === 'admin'
                    ? 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60 cursor-pointer'
                    : 'cursor-default'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ProfileAvatar
                    name={member.name}
                    username={member.username}
                    avatarUrl={member.avatarUrl}
                    className="w-10 h-10"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                        {member.name}
                      </span>
                      {member.verified && (
                        <BadgeCheck className="w-3.5 h-3.5 text-neutral-700 dark:text-neutral-300 shrink-0" />
                      )}
                    </div>
                    <span className="block text-xs text-neutral-500 truncate">
                      {member.username} · {member.lastSeen}
                    </span>
                  </div>
                </div>

                <span className="text-[11px] font-medium text-neutral-500 shrink-0">
                  {member.role === 'owner' ? 'Owner' : 'Admin'}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
