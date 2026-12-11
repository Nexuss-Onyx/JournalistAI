import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronUp,
  FilePenLine,
  ImagePlus,
  Languages,
  Link2,
  Loader2,
  Minimize2,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { ComposerSessionDraft, GeminiWarningStatus, MediaItem } from '../types';
import { MediaAlbumGrid } from './MediaAlbumGrid';

interface ComposeModalProps {
  open: boolean;
  draft: ComposerSessionDraft;
  targetChannel?: string;
  autonomousPostEnabled?: boolean;
  onChangeDraft: (updater: (prev: ComposerSessionDraft) => ComposerSessionDraft) => void;
  onResetDraft: () => void;
  onClose: () => void;
  onSaveDraft: (draft: ComposerSessionDraft) => void;
  onPublishPost: (draft: ComposerSessionDraft) => void;
  onSendToChannel?: (draft: ComposerSessionDraft) => Promise<{ ok: boolean; error?: string }>;
  onJournalistPolish?: (
    draft: ComposerSessionDraft,
    publishNow?: boolean
  ) => Promise<{
    ok: boolean;
    polishedText?: string;
    archetype?: string;
    editSummary?: string;
    published?: boolean;
    error?: string;
  }>;
  onRunAgent?: (
    draft: ComposerSessionDraft,
    instruction?: string
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onAiStatusUpdate?: (status: GeminiWarningStatus | null | undefined) => void;
}

const QUICK_AI_PROMPTS = [
  { id: 'natural', label: 'Natural', prompt: 'Rewrite in smoother, natural everyday Amharic.', Icon: Sparkles },
  { id: 'shorter', label: 'Shorter', prompt: 'Shorten into a crisp 1-2 sentence sports tweet.', Icon: Minimize2 },
  { id: 'formal', label: 'Formal', prompt: 'Use formal Ethiopian sports broadcast phrasing.', Icon: BookOpen },
];

async function uploadDataUrlToWasmerStorage(
  dataUrl: string,
  fileName: string
): Promise<string> {
  try {
    const res = await fetch('/api/storage/media', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, fileName }),
    });
    if (res.ok) {
      const data = (await res.json()) as { ok?: boolean; url?: string };
      if (data.ok && data.url) {
        return data.url;
      }
    }
  } catch {
    // Fallback to inline dataUrl if offline
  }
  return dataUrl;
}

async function readFileAsPersistableMedia(file: File): Promise<MediaItem | null> {
  const isVideo = file.type.startsWith('video/');
  const id = `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (isVideo) {
    if (file.size <= 12 * 1024 * 1024) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read video'));
        reader.readAsDataURL(file);
      });
      const storedUrl = await uploadDataUrlToWasmerStorage(dataUrl, file.name);
      return { id, url: storedUrl, type: 'video', alt: file.name };
    }
    return { id, url: URL.createObjectURL(file), type: 'video', alt: file.name };
  }

  // Compress image via canvas and upload to Wasmer /data volume storage
  try {
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(file);
    });

    const compressed = await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1080;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    });

    const storedUrl = await uploadDataUrlToWasmerStorage(compressed, file.name);
    return { id, url: storedUrl, type: 'image', alt: file.name };
  } catch {
    return null;
  }
}

export function ComposeModal({
  open,
  draft,
  targetChannel,
  autonomousPostEnabled = false,
  onChangeDraft,
  onResetDraft,
  onClose,
  onSaveDraft,
  onPublishPost,
  onSendToChannel,
  onJournalistPolish,
  onRunAgent,
  onAiStatusUpdate,
}: ComposeModalProps) {
  const [translating, setTranslating] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [polishingJournalist, setPolishingJournalist] = useState(false);
  const [sendingChannel, setSendingChannel] = useState(false);
  const [runningAgent, setRunningAgent] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [showSourcePreview, setShowSourcePreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStatusNotice(null);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasAnyContent = Boolean(
    draft.sourceText.trim() || draft.amharicText.trim() || draft.mediaItems.length > 0
  );

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const results = await Promise.all(files.map(readFileAsPersistableMedia));
    const valid = results.filter((item): item is MediaItem => item !== null);

    if (valid.length > 0) {
      onChangeDraft((prev) => ({
        ...prev,
        mediaItems: [...prev.mediaItems, ...valid],
      }));
    }
    e.target.value = '';
  }

  function handleAddMediaUrl(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = mediaUrlInput.trim();
    if (!trimmed) return;
    const isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(trimmed);
    const nextItem: MediaItem = {
      id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: trimmed,
      type: isVideo ? 'video' : 'image',
      alt: 'Attached dispatch media',
    };
    onChangeDraft((prev) => ({
      ...prev,
      mediaItems: [...prev.mediaItems, nextItem],
    }));
    setMediaUrlInput('');
    setUrlInputOpen(false);
  }

  function handleRemoveMedia(id: string) {
    onChangeDraft((prev) => ({
      ...prev,
      mediaItems: prev.mediaItems.filter((item) => item.id !== id),
    }));
  }

  async function handleImportAndTranslate() {
    const raw = draft.sourceText.trim();
    if (!raw || translating) return;

    setTranslating(true);
    setError(null);

    try {
      const response = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceText: raw }),
      });

      const data = (await response.json()) as {
        amharicText?: string;
        englishText?: string;
        isEnglishSource?: boolean;
        rejected?: boolean;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      onAiStatusUpdate?.(data.aiWarning);

      if (!response.ok || data.rejected || !data.amharicText) {
        setError(data.error || 'Could not translate dispatch.');
        return;
      }

      onChangeDraft((prev) => ({
        ...prev,
        amharicText: data.amharicText ?? '',
        englishText: data.englishText,
        isEnglishSource: data.isEnglishSource,
        stage: 'review',
      }));
    } catch {
      setError('Network error while translating.');
    } finally {
      setTranslating(false);
    }
  }

  async function handleQuickAiAdjust(instructionText: string) {
    const trimmed = instructionText.trim();
    const currentAmharic = draft.amharicText.trim() || draft.sourceText.trim();
    if (!trimmed || !currentAmharic || adjusting) return;

    setAdjusting(true);
    setError(null);

    try {
      const response = await fetch('/api/ai/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalText: draft.sourceText,
          currentAmharic,
          instruction: trimmed,
        }),
      });

      const data = (await response.json()) as {
        revisedAmharic?: string;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      onAiStatusUpdate?.(data.aiWarning);

      if (!response.ok || !data.revisedAmharic) {
        setError(data.error || 'Could not adjust Amharic text.');
        return;
      }

      onChangeDraft((prev) => ({
        ...prev,
        amharicText: data.revisedAmharic ?? prev.amharicText,
      }));
      setAiPrompt('');
    } catch {
      setError('Network error while contacting AI editor.');
    } finally {
      setAdjusting(false);
    }
  }

  function handleOpenDirectEditor() {
    onChangeDraft((prev) => ({
      ...prev,
      amharicText: prev.amharicText.trim() ? prev.amharicText : prev.sourceText,
      stage: 'review',
    }));
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={draft.stage === 'review' ? 'Review and edit before sending' : 'Compose dispatch'}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl h-[90dvh] max-h-[90dvh] md:h-[min(680px,calc(100dvh-2rem))] md:max-h-[calc(100dvh-2rem)] flex flex-col bg-white dark:bg-neutral-950 border-t sm:border border-neutral-200 dark:border-neutral-800 rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {draft.stage === 'review' ? (
              <Sparkles className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
            ) : (
              <FilePenLine className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
            )}
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
              {draft.stage === 'review'
                ? 'Editor · Review before sending'
                : draft.editingDraftId
                ? 'Edit Draft'
                : 'New Dispatch'}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasAnyContent && (
              <button
                type="button"
                onClick={onResetDraft}
                aria-label="Discard current composer draft"
                className="h-8 px-2.5 rounded-full text-xs text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Discard</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close composer"
              className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {draft.stage === 'compose' ? (
            <>
              <div>
                <label
                  htmlFor="compose-body"
                  className="block text-[11px] font-medium text-neutral-500 mb-1.5"
                >
                  Dispatch text
                </label>
                <textarea
                  id="compose-body"
                  value={draft.sourceText}
                  onChange={(e) =>
                    onChangeDraft((prev) => ({ ...prev, sourceText: e.target.value }))
                  }
                  placeholder="Paste Telegram sports dispatch or write your post here..."
                  className="w-full min-h-[185px] sm:min-h-[215px] p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[15px] leading-relaxed text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-neutral-500 resize-y"
                />
              </div>
            </>
          ) : (
            <>
              {/* Collapsible Original Source Reference */}
              {draft.sourceText.trim() && (
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60">
                  <button
                    type="button"
                    onClick={() => setShowSourcePreview((prev) => !prev)}
                    className="w-full px-3.5 py-2 flex items-center justify-between text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Languages className="w-3.5 h-3.5" />
                      <span>Original source</span>
                    </span>
                    {showSourcePreview ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {showSourcePreview && (
                    <p className="px-3.5 pb-3 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400 whitespace-pre-line">
                      {draft.sourceText}
                    </p>
                  )}
                </div>
              )}

              {/* Editable Amharic Post Before Sending */}
              <div>
                <label
                  htmlFor="compose-amharic-editor"
                  className="block text-[11px] font-medium text-neutral-500 mb-1.5"
                >
                  Amharic post (editable before sending)
                </label>
                <textarea
                  id="compose-amharic-editor"
                  lang="am"
                  value={draft.amharicText}
                  onChange={(e) =>
                    onChangeDraft((prev) => ({ ...prev, amharicText: e.target.value }))
                  }
                  placeholder="Edit Amharic translation before publishing..."
                  className="w-full min-h-[175px] sm:min-h-[195px] p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-[family-name:var(--font-ethiopic)] text-[15px] leading-[1.65] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none focus:border-neutral-500 resize-y"
                />
              </div>

              {/* Pre-publish AI Quick Polish & Final Journalist Agent */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {onJournalistPolish && (
                    <button
                      type="button"
                      disabled={
                        (!draft.amharicText.trim() && !draft.sourceText.trim()) ||
                        polishingJournalist ||
                        adjusting
                      }
                      onClick={async () => {
                        if (polishingJournalist) return;
                        setPolishingJournalist(true);
                        setError(null);
                        setStatusNotice(null);
                        try {
                          const res = await onJournalistPolish(draft, false);
                          if (!res.ok) {
                            setError(res.error || 'Could not polish draft.');
                          } else {
                            setStatusNotice(
                              res.editSummary ||
                                `Polished into human Telegram style (${targetChannel?.trim() || '@united_editor'}).`
                            );
                          }
                        } finally {
                          setPolishingJournalist(false);
                        }
                      }}
                      data-testid="compose-journalist-polish-btn"
                      title={`Transform AI draft into polished human post for ${targetChannel?.trim() || '@united_editor'} without changing meaning`}
                      className="h-8 px-3 rounded-lg bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-45"
                    >
                      {polishingJournalist ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{polishingJournalist ? 'Polishing...' : 'Human Journalist'}</span>
                    </button>
                  )}

                  {onJournalistPolish && onSendToChannel && (
                    <button
                      type="button"
                      disabled={
                        (!draft.amharicText.trim() && !draft.sourceText.trim()) ||
                        polishingJournalist ||
                        sendingChannel
                      }
                      onClick={async () => {
                        if (polishingJournalist || sendingChannel) return;
                        setPolishingJournalist(true);
                        setError(null);
                        setStatusNotice(null);
                        try {
                          const res = await onJournalistPolish(draft, true);
                          if (!res.ok) {
                            setError(res.error || 'Could not polish and send post.');
                          }
                        } finally {
                          setPolishingJournalist(false);
                        }
                      }}
                      data-testid="compose-polish-and-post-btn"
                      title={`Polish into human post and send immediately to ${targetChannel?.trim() || '@united_editor'}`}
                      className="h-8 px-3 rounded-lg border border-neutral-950 dark:border-white text-neutral-950 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45"
                    >
                      <Send className="w-3 h-3 shrink-0" />
                      <span>Polish &amp; Post</span>
                    </button>
                  )}

                  {QUICK_AI_PROMPTS.map(({ id, label, prompt, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      disabled={adjusting || polishingJournalist}
                      onClick={() => void handleQuickAiAdjust(prompt)}
                      className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45"
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 pl-3.5 pr-1.5 py-1">
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleQuickAiAdjust(aiPrompt);
                      }
                    }}
                    disabled={adjusting}
                    placeholder="Ask AI to refine before publishing..."
                    aria-label="Pre-publish AI instruction"
                    className="flex-1 h-8 bg-transparent text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!aiPrompt.trim() || adjusting}
                    onClick={() => void handleQuickAiAdjust(aiPrompt)}
                    aria-label="Apply pre-publish AI instruction"
                    className="w-8 h-8 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-30 cursor-pointer shrink-0"
                  >
                    {adjusting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Multi-media Attachment Controls */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  onChange={(e) => void handleFilesSelected(e)}
                  className="sr-only"
                  aria-label="Upload photos or videos"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Add Media</span>
                </button>

                <button
                  type="button"
                  onClick={() => setUrlInputOpen((prev) => !prev)}
                  aria-expanded={urlInputOpen}
                  className="h-9 px-3.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Media URL</span>
                </button>
              </div>

              {draft.mediaItems.length > 0 && (
                <span className="text-xs font-mono tabular-nums text-neutral-500">
                  {draft.mediaItems.length} media
                </span>
              )}
            </div>

            {urlInputOpen && (
              <form onSubmit={handleAddMediaUrl} className="flex items-center gap-2">
                <input
                  type="text"
                  value={mediaUrlInput}
                  onChange={(e) => setMediaUrlInput(e.target.value)}
                  placeholder="https://... or /path (image or video URL)"
                  aria-label="Media URL"
                  className="flex-1 h-9 px-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500"
                />
                <button
                  type="submit"
                  disabled={!mediaUrlInput.trim()}
                  className="h-9 px-3.5 rounded-xl bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium disabled:opacity-35 cursor-pointer"
                >
                  Attach
                </button>
              </form>
            )}

            {/* Telegram Grouped Preview inside Composer */}
            <MediaAlbumGrid
              items={draft.mediaItems}
              editable
              onRemoveItem={handleRemoveMedia}
              compact
            />
          </div>

          {statusNotice && !error && (
            <div
              role="status"
              className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 flex items-center gap-2 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <Bot className="w-4 h-4 shrink-0" />
              <span>{statusNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 flex items-center gap-2 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {draft.stage === 'compose' ? (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!hasAnyContent}
                  onClick={() => onSaveDraft(draft)}
                  className="h-9 px-3.5 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <FilePenLine className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>

                <button
                  type="button"
                  disabled={!hasAnyContent}
                  onClick={handleOpenDirectEditor}
                  className="h-9 px-3 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white flex items-center gap-1 disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <span>Editor</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                disabled={!draft.sourceText.trim() || translating}
                onClick={() => void handleImportAndTranslate()}
                className="h-10 px-4 sm:px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-2 disabled:opacity-35 hover:opacity-85 transition-opacity cursor-pointer"
              >
                {translating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Translating</span>
                  </>
                ) : (
                  <>
                    <Languages className="w-4 h-4" />
                    <span>Import & Translate</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => onChangeDraft((prev) => ({ ...prev, stage: 'compose' }))}
                  className="h-9 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>

                <button
                  type="button"
                  disabled={!hasAnyContent}
                  onClick={() => onSaveDraft(draft)}
                  className="h-9 px-3.5 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 disabled:opacity-35 cursor-pointer"
                >
                  <FilePenLine className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>

                {onRunAgent && (
                  <button
                    type="button"
                    disabled={(!draft.amharicText.trim() && !draft.sourceText.trim()) || runningAgent}
                    onClick={async () => {
                      if (runningAgent) return;
                      setRunningAgent(true);
                      setError(null);
                      setStatusNotice(null);
                      try {
                        const res = await onRunAgent(draft, aiPrompt);
                        if (!res.ok) {
                          setError(res.error || 'AI agent could not process draft.');
                        } else if (res.message) {
                          setStatusNotice(res.message);
                        }
                      } finally {
                        setRunningAgent(false);
                      }
                    }}
                    title={
                      autonomousPostEnabled
                        ? 'AI Agent (Auto Post ON: may publish directly or schedule)'
                        : 'AI Agent (Auto Post OFF: keeps in Drafts or schedules)'
                    }
                    className="h-9 px-3 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 disabled:opacity-35 cursor-pointer"
                  >
                    {runningAgent ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Bot className="w-3.5 h-3.5" />
                    )}
                    <span>AI Agent</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {onSendToChannel && (
                  <button
                    type="button"
                    disabled={
                      (!draft.amharicText.trim() && !draft.sourceText.trim()) || sendingChannel
                    }
                    onClick={async () => {
                      if (sendingChannel) return;
                      setSendingChannel(true);
                      setError(null);
                      setStatusNotice(null);
                      try {
                        const res = await onSendToChannel(draft);
                        if (!res.ok) {
                          setError(res.error || 'Could not send to Telegram channel.');
                        }
                      } finally {
                        setSendingChannel(false);
                      }
                    }}
                    title={`Send directly to ${targetChannel?.trim() || '@united_editor'}`}
                    data-testid="compose-send-channel-btn"
                    className="h-10 px-4 rounded-full border border-neutral-950 dark:border-white text-neutral-950 dark:text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-35 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                  >
                    {sendingChannel ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Send className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="max-w-[140px] truncate">
                      {sendingChannel
                        ? 'Sending...'
                        : `Post to ${targetChannel?.trim() || '@united_editor'}`}
                    </span>
                  </button>
                )}

                {!draft.editingDraftId && (
                  <button
                    type="button"
                    disabled={!draft.amharicText.trim() && !draft.sourceText.trim()}
                    onClick={() => onPublishPost(draft)}
                    title="Publish to Journalist AI feed"
                    data-testid="compose-publish-feed-btn"
                    className="h-10 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-2 disabled:opacity-35 hover:opacity-85 transition-opacity cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Publish</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
