import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  ArrowUp,
  Sparkles,
  Minimize2,
  BookOpen,
  RotateCcw,
  Languages,
  Loader2,
  AlertCircle,
  Check,
  BellOff,
} from 'lucide-react';
import type { GeminiWarningStatus, NewsPost } from '../types';
import {
  getAvailablePostLanguages,
  getNextPostLanguage,
  resolvePostDisplayContent,
  type PostDisplayLanguage,
} from '../utils/feedLogic';
import { BrandMark, ChannelAvatar } from './BrandMark';
import { MediaAlbumGrid } from './MediaAlbumGrid';

interface InstagramCommentSheetProps {
  post: NewsPost | null;
  readOnly?: boolean;
  onClose: () => void;
  onApplyRevision: (
    postId: string,
    instruction: string,
    revisedAmharic: string,
    editorNote: string
  ) => void;
  onAiStatusUpdate?: (status: GeminiWarningStatus | null | undefined) => void;
}

const QUICK_INSTRUCTIONS: {
  id: string;
  label: string;
  instruction: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'natural',
    label: 'Natural',
    instruction: 'Rewrite in smoother, natural everyday Amharic.',
    Icon: Sparkles,
  },
  {
    id: 'shorten',
    label: 'Shorter',
    instruction: 'Shorten to a crisp 1-2 sentence tweet while keeping key facts.',
    Icon: Minimize2,
  },
  {
    id: 'formal',
    label: 'Formal',
    instruction: 'Adjust tone to formal Ethiopian broadcast news Amharic.',
    Icon: BookOpen,
  },
  {
    id: 'retranslate',
    label: 'Re-translate',
    instruction: 'Re-translate faithfully from the original source text.',
    Icon: RotateCcw,
  },
];

export function InstagramCommentSheet({
  post,
  readOnly = false,
  onClose,
  onApplyRevision,
  onAiStatusUpdate,
}: InstagramCommentSheetProps) {
  const [instruction, setInstruction] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [displayLanguage, setDisplayLanguage] = useState<PostDisplayLanguage>('amharic');
  const inputRef = useRef<HTMLInputElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!post) return;
    setError(null);
    setInstruction('');
    setDisplayLanguage('amharic');
    if (readOnly) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 80);
    return () => clearTimeout(timer);
  }, [post?.id, readOnly]);

  useEffect(() => {
    if (!post) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [post, onClose]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [post?.comments.length]);

  if (!post) return null;

  const availableLanguages = getAvailablePostLanguages(post);
  const hasOriginalSource = availableLanguages.length > 1;
  const resolvedPreview = resolvePostDisplayContent(post, displayLanguage);
  const nextPreviewLang = getNextPostLanguage(resolvedPreview.language, availableLanguages);
  const nextPreviewMeta = resolvePostDisplayContent(post, nextPreviewLang);
  const effectiveCurrentText = post.amharicText.trim() || post.originalText.trim();
  const previewText = resolvedPreview.text || 'No text content on this post.';

  function handleCyclePreviewLanguage() {
    if (!hasOriginalSource) return;
    setDisplayLanguage((prev) => getNextPostLanguage(prev, availableLanguages));
  }

  async function submitInstruction(textToRun: string) {
    if (!post || readOnly) return;
    const trimmed = textToRun.trim();
    if (!trimmed || submitting) return;

    if (!effectiveCurrentText) {
      setError('This post has no text to translate or adjust.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch('/api/ai/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalText: post.originalText,
          currentAmharic: effectiveCurrentText,
          instruction: trimmed,
          history: post.comments.map((c) => ({ author: c.author, text: c.text })),
        }),
      });

      const data = (await response.json()) as {
        revisedAmharic?: string;
        editorNote?: string;
        error?: string;
        aiWarning?: GeminiWarningStatus | null;
      };
      onAiStatusUpdate?.(data.aiWarning);

      if (!response.ok || !data.revisedAmharic) {
        setError(data.error || 'Could not apply AI adjustment.');
        return;
      }

      onApplyRevision(
        post.id,
        trimmed,
        data.revisedAmharic,
        data.editorNote || 'Updated Amharic post.'
      );
      setInstruction('');
    } catch {
      setError('Network error while contacting AI editor.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitInstruction(instruction);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comments and AI adjustments for ${post.sourceName}`}
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-sm p-0 md:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-4xl h-[88dvh] max-h-[88dvh] md:h-[min(620px,calc(100dvh-2rem))] md:max-h-[calc(100dvh-2rem)] bg-white dark:bg-neutral-950 border-t md:border border-neutral-200 dark:border-neutral-800 rounded-t-3xl md:rounded-2xl overflow-hidden flex flex-col md:flex-row shadow-2xl"
      >
        {/* Left Pane (Desktop Instagram-style post preview) */}
        <div className="hidden md:flex md:w-[46%] flex-col border-r border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-black p-5 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-neutral-200 dark:border-neutral-900">
            <div className="flex items-center gap-2.5 min-w-0">
              <ChannelAvatar name={post.sourceName} handle={post.sourceHandle} className="w-9 h-9" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                  {post.sourceName}
                </p>
                <p className="text-xs text-neutral-500 truncate">{post.sourceHandle}</p>
              </div>
            </div>
            {hasOriginalSource && (
              <button
                type="button"
                onClick={handleCyclePreviewLanguage}
                aria-label={`Viewing ${resolvedPreview.fullLabel}. Switch to ${nextPreviewMeta.fullLabel}`}
                className={`h-9 rounded-full flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  resolvedPreview.language !== 'amharic'
                    ? 'px-2.5 bg-neutral-950 text-white dark:bg-white dark:text-black'
                    : 'w-9 text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-900'
                }`}
              >
                <Languages className="w-4 h-4 shrink-0" />
                {resolvedPreview.language !== 'amharic' && (
                  <span className="text-[10px] font-mono font-semibold">
                    {resolvedPreview.shortLabel}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="py-4 flex-1">
            {post.mediaItems && post.mediaItems.length > 0 && (
              <div className="mb-4 -mt-3">
                <MediaAlbumGrid items={post.mediaItems} compact />
              </div>
            )}

            <p
              lang={resolvedPreview.langAttr}
              className={`text-[15px] leading-[1.65] whitespace-pre-line ${
                resolvedPreview.language !== 'amharic'
                  ? 'text-neutral-600 dark:text-neutral-300 text-sm'
                  : 'font-[family-name:var(--font-ethiopic)] text-neutral-950 dark:text-neutral-50'
              }`}
            >
              {previewText}
            </p>
          </div>
        </div>

        {/* Right Pane / Full Mobile Instagram Comments Sheet */}
        <div className="flex-1 flex flex-col min-h-0">
          {/* Mobile Drag Handle */}
          <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0">
            <div className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
          </div>

          {/* Sheet Header */}
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Comments · AI Adjust
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              {hasOriginalSource && (
                <button
                  type="button"
                  onClick={handleCyclePreviewLanguage}
                  aria-label={`Viewing ${resolvedPreview.fullLabel}. Switch to ${nextPreviewMeta.fullLabel}`}
                  className={`md:hidden h-9 rounded-full flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                    resolvedPreview.language !== 'amharic'
                      ? 'px-2.5 bg-neutral-950 text-white dark:bg-white dark:text-black'
                      : 'w-9 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                >
                  <Languages className="w-4 h-4 shrink-0" />
                  {resolvedPreview.language !== 'amharic' && (
                    <span className="text-[10px] font-mono font-semibold">
                      {resolvedPreview.shortLabel}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close comment sheet"
                className="h-9 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            </div>
          </div>

          {/* Mobile Compact Post Preview */}
          <div className="md:hidden px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50 dark:bg-black/60 max-h-[22dvh] overflow-y-auto shrink-0">
            <p
              lang={resolvedPreview.langAttr}
              className={`text-xs leading-relaxed whitespace-pre-line ${
                resolvedPreview.language !== 'amharic'
                  ? 'text-neutral-600 dark:text-neutral-400'
                  : 'font-[family-name:var(--font-ethiopic)] text-neutral-800 dark:text-neutral-200'
              }`}
            >
              {previewText}
            </p>
          </div>

          {/* Comment / Revision Thread */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {post.comments.length === 0 ? (
              <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-6">
                <div className="w-11 h-11 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 mb-3">
                  <Sparkles className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                  Instruct AI to refine this post
                </p>
                <p className="text-xs text-neutral-500 mt-1 max-w-xs">
                  Fix phrasing, shorten the tweet, or switch Amharic register below.
                </p>
              </div>
            ) : (
              post.comments.map((comment) => (
                <div key={comment.id} className="flex items-start gap-3">
                  {comment.author === 'ai' ? (
                    <div className="w-8 h-8 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0">
                      <BrandMark className="w-4 h-4" />
                    </div>
                  ) : (
                    <div className="w-8 h-8 rounded-full border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 flex items-center justify-center text-[11px] font-semibold shrink-0">
                      ED
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-neutral-950 dark:text-white">
                        {comment.author === 'ai' ? 'Journalist AI' : 'Editor'}
                      </span>
                      <span className="text-neutral-400 dark:text-neutral-600 font-mono tabular-nums text-[11px]">
                        {comment.timestamp}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-700 dark:text-neutral-300 mt-0.5 leading-relaxed">
                      {comment.text}
                    </p>

                    {comment.revisedSnapshot && (
                      <div className="mt-2 p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                        <div className="flex items-center gap-1 text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                          <Check className="w-3 h-3" />
                          <span>Applied</span>
                        </div>
                        <p
                          lang="am"
                          className="font-[family-name:var(--font-ethiopic)] text-xs leading-relaxed text-neutral-900 dark:text-neutral-100 whitespace-pre-line"
                        >
                          {comment.revisedSnapshot}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="mx-4 mb-2 px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 flex items-center gap-2 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {/* Quick Icon Instruction Strip + Bottom Input (or Read-Only Notice) */}
          {readOnly ? (
            <div
              data-testid="comments-readonly-notice"
              className="px-4 py-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center gap-2 text-xs text-neutral-500 shrink-0"
            >
              <BellOff className="w-3.5 h-3.5 shrink-0" />
              <span>Muted · Read-only permission</span>
            </div>
          ) : (
            <>
              <div className="px-4 py-2 border-t border-neutral-200 dark:border-neutral-900 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {QUICK_INSTRUCTIONS.map(({ id, label, instruction: promptText, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitInstruction(promptText)}
                    className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <form
                onSubmit={handleFormSubmit}
                className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-200 dark:border-neutral-800 flex items-center gap-2.5 bg-white dark:bg-neutral-950 shrink-0"
              >
                <div className="w-8 h-8 rounded-full border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 flex items-center justify-center text-[11px] font-semibold shrink-0">
                  ED
                </div>
                <input
                  ref={inputRef}
                  type="text"
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  disabled={submitting}
                  placeholder="Instruct AI to fix or adjust..."
                  aria-label="Adjustment instruction for AI"
                  className="flex-1 h-10 bg-transparent text-sm text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!instruction.trim() || submitting}
                  aria-label="Send adjustment instruction"
                  className="w-9 h-9 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-30 hover:opacity-85 transition-opacity cursor-pointer shrink-0"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUp className="w-4 h-4" />
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
