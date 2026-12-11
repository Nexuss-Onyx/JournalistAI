import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CalendarClock,
  CheckCircle2,
  FilePenLine,
  Images,
  Languages,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { AgiDaypart, AgiWorkspaceState, DraftPost, PublisherConfig } from '../types';
import {
  AGI_ADMIN_TITLE,
  formatScheduledTimeLabel,
  getEffectiveWorkingHours,
} from '../utils/publishingLogic';

interface DraftsViewProps {
  drafts: DraftPost[];
  publisherConfig: PublisherConfig;
  averageViews: number;
  agiState?: AgiWorkspaceState | null;
  agiRunning?: boolean;
  readOnly?: boolean;
  onOpenDraft: (draftId: string) => void;
  onDeleteDraft: (draftId: string) => void;
  onNewDraft: () => void;
  onSendDraftNow: (draftId: string) => Promise<{ ok: boolean; error?: string }>;
  onPolishDraft?: (draftId: string) => Promise<{ ok: boolean; editSummary?: string; error?: string }>;
  onApplyScheduleInstruction: (instruction: string) => { summary: string };
  onScheduleSingleDraft: (draftId: string) => void;
  onToggleAutonomousPost: (enabled: boolean) => void;
  onRunAgiCycle?: () => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onUpdateWorkingHours?: (startHour: number) => void;
  onOpenChannelSetup: () => void;
  onClearPublishedDrafts?: () => void;
}

const DAYPART_LABELS: Record<AgiDaypart, string> = {
  now: 'Now',
  morning: 'Morning',
  lunch: 'Lunch',
  afternoon: 'Afternoon',
  tonight: 'Tonight',
  next_opening: 'Next Opening',
  off_hours: 'Off Hours',
};

const PACING_PRESETS = [
  { id: '1h', label: '1h gap', instruction: 'Pace drafts every 1 hour in logical order' },
  { id: '2h', label: '2h gap', instruction: 'Pace drafts every 2 hours in logical order' },
  { id: '4h', label: '4h gap', instruction: 'Pace drafts every 4 hours in logical order' },
  {
    id: 'views',
    label: 'Avg views + 2h',
    instruction: 'Pace drafts every 2 hours in logical order and prioritize average views',
  },
];

export function DraftsView({
  drafts,
  publisherConfig,
  averageViews,
  agiState,
  agiRunning = false,
  readOnly = false,
  onOpenDraft,
  onDeleteDraft,
  onNewDraft,
  onSendDraftNow,
  onPolishDraft,
  onApplyScheduleInstruction,
  onScheduleSingleDraft,
  onToggleAutonomousPost,
  onRunAgiCycle,
  onUpdateWorkingHours,
  onOpenChannelSetup,
  onClearPublishedDrafts,
}: DraftsViewProps) {
  const [instructionInput, setInstructionInput] = useState(publisherConfig.scheduleInstruction);
  const [sendingDraftId, setSendingDraftId] = useState<string | null>(null);
  const [polishingDraftId, setPolishingDraftId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const workingHours = useMemo(
    () => getEffectiveWorkingHours(publisherConfig),
    [publisherConfig]
  );

  useEffect(() => {
    setInstructionInput(publisherConfig.scheduleInstruction);
  }, [publisherConfig.scheduleInstruction]);

  const orderedDrafts = useMemo(() => {
    return [...drafts].sort((a, b) => {
      const aPub = a.status === 'published' ? 1 : 0;
      const bPub = b.status === 'published' ? 1 : 0;
      if (aPub !== bPub) return aPub - bPub;
      const aSched = a.status === 'scheduled' ? 0 : 1;
      const bSched = b.status === 'scheduled' ? 0 : 1;
      if (aSched !== bSched) return aSched - bSched;
      if (a.status === 'scheduled' && b.status === 'scheduled') {
        const orderA = typeof a.queueOrder === 'number' ? a.queueOrder : Number.MAX_SAFE_INTEGER;
        const orderB = typeof b.queueOrder === 'number' ? b.queueOrder : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return (a.scheduledFor ?? 0) - (b.scheduledFor ?? 0);
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [drafts]);

  const pendingCount = drafts.filter((d) => d.status !== 'published').length;
  const scheduledCount = drafts.filter((d) => d.status === 'scheduled').length;
  const publishedCount = drafts.filter((d) => d.status === 'published').length;

  async function handleRunAgiDirectorClick() {
    if (readOnly || agiRunning || !onRunAgiCycle) return;
    setBanner(null);
    const res = await onRunAgiCycle();
    setBanner({
      ok: res.ok,
      text: res.ok
        ? res.summary || `${AGI_ADMIN_TITLE} updated the channel schedule.`
        : res.error || 'Could not run autonomous director cycle.',
    });
  }

  async function handleDirectSend(draftId: string) {
    if (readOnly || sendingDraftId) return;
    setSendingDraftId(draftId);
    setBanner(null);
    try {
      const res = await onSendDraftNow(draftId);
      if (res.ok) {
        setBanner({
          ok: true,
          text: `Sent directly to ${publisherConfig.targetChannel || 'Telegram channel'}.`,
        });
      } else {
        setBanner({
          ok: false,
          text: res.error || 'Could not publish draft to Telegram channel.',
        });
      }
    } finally {
      setSendingDraftId(null);
    }
  }

  async function handlePolishItem(draftId: string) {
    if (readOnly || polishingDraftId || !onPolishDraft) return;
    setPolishingDraftId(draftId);
    setBanner(null);
    try {
      const res = await onPolishDraft(draftId);
      if (res.ok) {
        setBanner({
          ok: true,
          text: res.editSummary || `Polished into human format for ${publisherConfig.targetChannel || '@united_editor'}.`,
        });
      } else {
        setBanner({
          ok: false,
          text: res.error || 'Could not polish draft.',
        });
      }
    } finally {
      setPolishingDraftId(null);
    }
  }

  function handlePaceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    const outcome = onApplyScheduleInstruction(
      instructionInput.trim() || publisherConfig.scheduleInstruction
    );
    setBanner({ ok: true, text: outcome.summary });
  }

  return (
    <section aria-label="Drafts">
      <div className="sticky top-[53px] z-20 px-4 sm:px-6 py-3 bg-white/90 dark:bg-black/85 backdrop-blur-xl border-b border-neutral-200 dark:border-neutral-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FilePenLine className="w-4 h-4 text-neutral-900 dark:text-white shrink-0" />
          <h1 className="text-sm font-semibold shrink-0">Drafts</h1>
          <span className="text-xs font-mono tabular-nums text-neutral-500 whitespace-nowrap shrink-0">
            · {pendingCount}
            {scheduledCount > 0 && (
              <span className="hidden sm:inline"> ({scheduledCount} scheduled)</span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {!readOnly && (
            <button
              type="button"
              role="switch"
              aria-checked={publisherConfig.autonomousPostEnabled}
              aria-label="Toggle Autonomous AI Post"
              data-testid="drafts-autonomous-toggle"
              onClick={() => onToggleAutonomousPost(!publisherConfig.autonomousPostEnabled)}
              className={`h-8 px-2 sm:px-2.5 rounded-full border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                publisherConfig.autonomousPostEnabled
                  ? 'bg-neutral-950 text-white border-neutral-950 dark:bg-white dark:text-black dark:border-white'
                  : 'border-neutral-300 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-500'
              }`}
            >
              <Bot className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">
                {publisherConfig.autonomousPostEnabled ? 'Auto: ON' : 'Auto: OFF'}
              </span>
              <span className="hidden sm:inline">
                {publisherConfig.autonomousPostEnabled ? 'Auto Post: ON' : 'Auto Post: OFF'}
              </span>
            </button>
          )}

          {!readOnly && publishedCount > 0 && onClearPublishedDrafts && (
            <button
              type="button"
              onClick={onClearPublishedDrafts}
              aria-label="Clear sent drafts"
              data-testid="clear-sent-drafts-btn"
              className="h-8 px-2.5 rounded-full border border-neutral-300 dark:border-neutral-800 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 whitespace-nowrap transition-colors cursor-pointer"
            >
              Clear sent ({publishedCount})
            </button>
          )}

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
      </div>

      {/* Logical Queue & AI Pacing Controls */}
      {!readOnly && (
        <div className="px-4 sm:px-6 py-3.5 border-b border-neutral-200 dark:border-neutral-900 bg-neutral-50/70 dark:bg-neutral-950/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Target:{' '}
                {publisherConfig.targetChannel ? (
                  <strong className="text-neutral-950 dark:text-white font-mono">
                    {publisherConfig.targetChannel}
                  </strong>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenChannelSetup}
                    className="underline text-neutral-800 dark:text-neutral-200 cursor-pointer"
                  >
                    Set destination channel
                  </button>
                )}
              </span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-neutral-500">
              Feed avg: {averageViews} views
            </span>
          </div>

          <form onSubmit={handlePaceSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={instructionInput}
              onChange={(e) => setInstructionInput(e.target.value)}
              placeholder="Schedule rule (e.g. Pace every 2 hours by average views)"
              aria-label="AI scheduling and pacing instruction"
              data-testid="schedule-instruction-input"
              className="flex-1 h-9 px-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500"
            />
            <button
              type="submit"
              disabled={pendingCount === 0}
              data-testid="apply-schedule-btn"
              className="h-9 px-3.5 rounded-xl bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 disabled:opacity-35 cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Pace Queue</span>
            </button>
          </form>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            {PACING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setInstructionInput(preset.instruction);
                  if (pendingCount > 0) {
                    const outcome = onApplyScheduleInstruction(preset.instruction);
                    setBanner({ ok: true, text: outcome.summary });
                  }
                }}
                className="h-7 px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {!readOnly && (
            <div
              data-testid="agi-director-panel"
              className="pt-2 border-t border-neutral-200 dark:border-neutral-800/80 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-neutral-950 dark:text-white">
                      {AGI_ADMIN_TITLE}
                    </span>
                    <span className="text-[11px] font-mono text-neutral-500">
                      · Channel Director · EAT / Eth Clock
                    </span>
                    {typeof agiState?.publishedTodayCount === 'number' && (
                      <span className="text-[11px] font-mono text-neutral-500">
                        · {agiState.publishedTodayCount} today
                      </span>
                    )}
                  </div>
                  {(agiState?.lastTemporalNote || agiState?.lastCycleSummary) && (
                    <p
                      data-testid="agi-director-summary"
                      className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5 leading-snug line-clamp-2"
                    >
                      {agiState.lastTemporalNote || agiState.lastCycleSummary}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onUpdateWorkingHours && (
                    <select
                      aria-label="Working hours window"
                      data-testid="agi-working-hours-select"
                      value={workingHours.startHour === 13 ? '13' : '7'}
                      onChange={(e) => onUpdateWorkingHours(Number(e.target.value))}
                      className="h-8 px-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 cursor-pointer"
                    >
                      <option value="7">7 AM EAT (1:00 ጠዋት) – Midnight</option>
                      <option value="13">1 PM EAT (7:00 ቀን) – Midnight</option>
                    </select>
                  )}
                  {onRunAgiCycle && (
                    <button
                      type="button"
                      disabled={agiRunning}
                      onClick={() => void handleRunAgiDirectorClick()}
                      data-testid="run-agi-cycle-btn"
                      className="h-8 px-3 rounded-lg bg-neutral-950 text-white dark:bg-white dark:text-black text-[11px] font-medium flex items-center gap-1.5 hover:opacity-85 disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      {agiRunning ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Bot className="w-3 h-3" />
                      )}
                      <span>{agiRunning ? 'Directing' : 'Run AGI Plan'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {banner && (
            <div
              role={banner.ok ? 'status' : 'alert'}
              data-testid="drafts-status-banner"
              className="pt-1 flex items-center gap-1.5 text-xs text-neutral-800 dark:text-neutral-200"
            >
              {banner.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
          )}
        </div>
      )}

      {orderedDrafts.length === 0 ? (
        <div className="px-6 py-20 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-full border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-400 mb-3">
            <FilePenLine className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            No channel drafts queued
          </p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs">
            {readOnly
              ? 'Read-only permission active. Channel drafts can only be edited when unmuted.'
              : `Drafts are strictly for posting or scheduling dispatches to ${publisherConfig.targetChannel || '@united_editor'} on Telegram.`}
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
          {orderedDrafts.map((draft) => {
            const hasAmharic = Boolean(draft.amharicText.trim());
            const previewText =
              draft.amharicText.trim() || draft.sourceText.trim() || 'Untitled draft';
            const isPublished = draft.status === 'published';
            const isScheduled =
              draft.status === 'scheduled' &&
              typeof draft.scheduledFor === 'number' &&
              Number.isFinite(draft.scheduledFor);
            const isSending = sendingDraftId === draft.id;
            const isPolishing = polishingDraftId === draft.id;

            const cleanPacingReason =
              !isPublished && draft.pacingReason
                ? (isScheduled && draft.queueOrder
                    ? draft.pacingReason.replace(/^#\d+\s*·\s*/, '')
                    : draft.pacingReason
                  ).trim()
                : '';

            return (
              <div
                key={draft.id}
                data-testid={`draft-row-${draft.id}`}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3 sm:px-4 py-3.5 border-b border-neutral-200 dark:border-neutral-900 hover:bg-neutral-50/70 dark:hover:bg-neutral-950/70 transition-colors"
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
                  {(isScheduled || isPublished || Boolean(cleanPacingReason)) && (
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      {isPublished ? (
                        <span className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-300">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Sent to Telegram</span>
                        </span>
                      ) : isScheduled && draft.scheduledFor ? (
                        <span className="inline-flex items-center gap-1 text-neutral-900 dark:text-neutral-100 font-semibold">
                          <CalendarClock className="w-3 h-3" />
                          <span>
                            {draft.queueOrder ? `#${draft.queueOrder} · ` : ''}
                            {draft.preferredDaypart && draft.preferredDaypart !== 'off_hours'
                              ? `${DAYPART_LABELS[draft.preferredDaypart] ?? draft.preferredDaypart} · `
                              : ''}
                            {formatScheduledTimeLabel(draft.scheduledFor)}
                          </span>
                        </span>
                      ) : null}
                      {cleanPacingReason && (
                        <span className="text-neutral-500 truncate">{cleanPacingReason}</span>
                      )}
                    </div>
                  )}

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
                    {typeof draft.sourceViewsCount === 'number' && draft.sourceViewsCount > 0 && (
                      <span>{draft.sourceViewsCount} views</span>
                    )}
                  </div>
                </button>

                {!readOnly && (
                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {!isPublished && (
                      <>
                        {onPolishDraft && (
                          <button
                            type="button"
                            disabled={isPolishing || isSending}
                            onClick={() => void handlePolishItem(draft.id)}
                            aria-label={`Polish draft: ${previewText.slice(0, 32)}`}
                            data-testid={`polish-draft-${draft.id}`}
                            title={`Final Journalist AI · Humanize for ${publisherConfig.targetChannel || '@united_editor'}`}
                            className="h-8 px-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1 disabled:opacity-45 transition-colors cursor-pointer"
                          >
                            {isPolishing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Wand2 className="w-3.5 h-3.5" />
                            )}
                            <span>{isPolishing ? 'Polishing' : 'Polish'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onScheduleSingleDraft(draft.id)}
                          aria-label={`Schedule draft: ${previewText.slice(0, 32)}`}
                          data-testid={`schedule-draft-${draft.id}`}
                          className="h-8 px-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>{isScheduled ? 'Re-pace' : 'Schedule'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void handleDirectSend(draft.id)}
                          aria-label={`Send draft to channel: ${previewText.slice(0, 32)}`}
                          data-testid={`send-draft-${draft.id}`}
                          className="h-8 px-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-medium flex items-center gap-1.5 hover:opacity-85 disabled:opacity-45 transition-opacity cursor-pointer"
                        >
                          {isSending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>{isSending ? 'Sending' : 'Send Now'}</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => onDeleteDraft(draft.id)}
                      aria-label={`Delete draft: ${previewText.slice(0, 32)}`}
                      data-testid={`delete-draft-${draft.id}`}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
