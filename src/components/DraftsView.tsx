import React from 'react';
import { FilePenLine, Images, Languages, Plus, Trash2 } from 'lucide-react';
import type { DraftPost } from '../types';

interface DraftsViewProps {
  drafts: DraftPost[];
  readOnly?: boolean;
  onOpenDraft: (draftId: string) => void;
  onDeleteDraft: (draftId: string) => void;
  onNewDraft: () => void;
}

export function DraftsView({
  drafts,
  readOnly = false,
  onOpenDraft,
  onDeleteDraft,
  onNewDraft,
}: DraftsViewProps) {
  return (
    <section aria-label="Drafts">
      <div className="sticky top-[53px] z-20 px-4 sm:px-6 py-3 bg-white/90 dark:bg-black/85 backdrop-blur-xl border-b border-neutral-200 dark:border-neutral-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FilePenLine className="w-4 h-4 text-neutral-900 dark:text-white" />
          <h1 className="text-sm font-semibold">Drafts</h1>
          <span className="text-xs font-mono tabular-nums text-neutral-500">
            · {drafts.length}
          </span>
        </div>

        {readOnly ? (
          <span
            data-testid="drafts-readonly-label"
            className="text-[11px] font-mono text-neutral-500"
          >
            Read-only
          </span>
        ) : (
          <button
            type="button"
            onClick={onNewDraft}
            aria-label="Create new draft"
            data-testid="new-draft-btn"
            className="h-8 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        )}
      </div>

      {drafts.length === 0 ? (
        <div className="px-6 py-20 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-400 mb-3">
            <FilePenLine className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            No saved drafts
          </p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs">
            {readOnly
              ? 'Read-only permission active. Saved drafts can only be edited when unmuted.'
              : 'Save any dispatch as a draft to refine and publish it later.'}
          </p>
          {!readOnly && (
            <button
              type="button"
              onClick={onNewDraft}
              className="mt-4 h-9 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium cursor-pointer"
            >
              New draft
            </button>
          )}
        </div>
      ) : (
        <div data-testid="drafts-list">
          {drafts.map((draft) => {
            const hasAmharic = Boolean(draft.amharicText.trim());
            const previewText =
              draft.amharicText.trim() || draft.sourceText.trim() || 'Untitled draft';

            return (
              <div
                key={draft.id}
                data-testid={`draft-row-${draft.id}`}
                className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3.5 border-b border-neutral-200 dark:border-neutral-900 hover:bg-neutral-50/70 dark:hover:bg-neutral-950/70 transition-colors"
              >
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (!readOnly) onOpenDraft(draft.id);
                  }}
                  aria-label={`Open draft: ${previewText.slice(0, 48)}`}
                  className={`flex-1 min-w-0 text-left focus:outline-none ${
                    readOnly ? 'cursor-default' : 'cursor-pointer'
                  }`}
                >
                  <p
                    lang={hasAmharic ? 'am' : 'en'}
                    className={`text-[15px] leading-[1.5] text-neutral-950 dark:text-neutral-100 line-clamp-2 break-words ${
                      hasAmharic ? 'font-[family-name:var(--font-ethiopic)]' : ''
                    }`}
                  >
                    {previewText}
                  </p>

                  <div className="mt-2 flex items-center gap-3.5 text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-500">
                    <span>{draft.timestampLabel}</span>
                    {draft.mediaItems.length > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Images className="w-3.5 h-3.5" />
                        <span>{draft.mediaItems.length}</span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Languages className="w-3.5 h-3.5" />
                      <span>{hasAmharic ? 'Amharic' : 'Source'}</span>
                    </span>
                  </div>
                </button>

                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onDeleteDraft(draft.id)}
                    aria-label={`Delete draft: ${previewText.slice(0, 32)}`}
                    data-testid={`delete-draft-${draft.id}`}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
