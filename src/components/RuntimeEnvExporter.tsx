import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  EnvExportDownloadResponse,
  EnvExportFieldMeta,
  EnvExportPreviewResponse,
} from '../types';

interface RuntimeEnvExporterProps {
  onFetchPreview: (options: {
    includeWasmerDefaults: boolean;
    includeRuntimeTelegramSession: boolean;
    includeCustomEnvKeys: boolean;
  }) => Promise<EnvExportPreviewResponse>;
  onExportEnv: (options: {
    selectedKeys: string[];
    includeWasmerDefaults: boolean;
    includeRuntimeTelegramSession: boolean;
    includeCustomEnvKeys: boolean;
  }) => Promise<EnvExportDownloadResponse>;
}

const CATEGORY_ORDER: EnvExportFieldMeta['category'][] = [
  'ai',
  'telegram_mtproto',
  'telegram_bot',
  'storage_db',
  'session_kv',
  'app_custom',
];

const CATEGORY_LABELS: Record<EnvExportFieldMeta['category'], string> = {
  ai: 'AI Engine (Gemini)',
  telegram_mtproto: 'Telegram MTProto Session',
  telegram_bot: 'Telegram Bot Publisher',
  storage_db: 'Wasmer Storage & Database',
  session_kv: 'Session & Migration Backup',
  app_custom: 'App & Custom Environment',
};

function formatSourceLabel(field: EnvExportFieldMeta): string {
  if (!field.present) return 'Not set';
  if (field.source === 'runtime_session') return 'Active MTProto session';
  if (field.source === 'workspace_config') return 'Workspace config';
  if (field.source === 'wasmer_default') return 'Wasmer /data default';
  if (field.sourceEnvKey && field.sourceEnvKey !== field.key) {
    return `From ${field.sourceEnvKey}`;
  }
  return 'Runtime env';
}

export function RuntimeEnvExporter({
  onFetchPreview,
  onExportEnv,
}: RuntimeEnvExporterProps) {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [includeWasmerDefaults, setIncludeWasmerDefaults] = useState(true);
  const [includeRuntimeTelegramSession, setIncludeRuntimeTelegramSession] = useState(true);
  const [includeCustomEnvKeys, setIncludeCustomEnvKeys] = useState(false);

  const [preview, setPreview] = useState<EnvExportPreviewResponse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const hasUserCustomizedSelectionRef = React.useRef(false);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await onFetchPreview({
        includeWasmerDefaults,
        includeRuntimeTelegramSession,
        includeCustomEnvKeys,
      });
      if (!res.ok) {
        setError(res.error || 'Could not inspect runtime environment variables.');
        return;
      }
      setPreview(res);
      setSelectedKeys((prev) => {
        if (!hasUserCustomizedSelectionRef.current) {
          return new Set(
            res.fields.filter((f) => f.present && f.defaultSelected).map((f) => f.key)
          );
        }
        const presentSet = new Set(res.fields.filter((f) => f.present).map((f) => f.key));
        const next = new Set<string>();
        prev.forEach((k) => {
          if (presentSet.has(k)) next.add(k);
        });
        return next;
      });
    } catch {
      setError('Network error while inspecting runtime secrets.');
    } finally {
      setLoading(false);
    }
  }, [
    onFetchPreview,
    includeWasmerDefaults,
    includeRuntimeTelegramSession,
    includeCustomEnvKeys,
  ]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const presentFields = useMemo(
    () => (preview?.fields ?? []).filter((f) => f.present),
    [preview]
  );

  const groupedFields = useMemo(() => {
    const map = new Map<EnvExportFieldMeta['category'], EnvExportFieldMeta[]>();
    for (const cat of CATEGORY_ORDER) {
      map.set(cat, []);
    }
    for (const field of preview?.fields ?? []) {
      const arr = map.get(field.category) ?? [];
      arr.push(field);
      map.set(field.category, arr);
    }
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      fields: map.get(cat) ?? [],
    })).filter((g) => g.fields.length > 0);
  }, [preview]);

  function toggleKey(key: string) {
    hasUserCustomizedSelectionRef.current = true;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function selectAllPresent() {
    hasUserCustomizedSelectionRef.current = true;
    setSelectedKeys(new Set(presentFields.map((f) => f.key)));
  }

  function selectRecommendedDefaults() {
    hasUserCustomizedSelectionRef.current = true;
    setSelectedKeys(
      new Set(presentFields.filter((f) => f.defaultSelected).map((f) => f.key))
    );
  }

  function clearSelection() {
    hasUserCustomizedSelectionRef.current = true;
    setSelectedKeys(new Set());
  }

  async function handleDownloadDotEnv() {
    if (exporting || selectedKeys.size === 0) return;
    setExporting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await onExportEnv({
        selectedKeys: Array.from(selectedKeys),
        includeWasmerDefaults,
        includeRuntimeTelegramSession,
        includeCustomEnvKeys,
      });
      if (!res.ok || !res.content) {
        setError(res.error || 'Could not export environment file.');
        return;
      }
      const fileName = res.fileName || 'journalistai-wasmer.env';
      const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatusMessage(
        `Downloaded ${res.exportedCount ?? selectedKeys.size} variables to ${fileName}.`
      );
    } catch {
      setError('Failed to generate .env download.');
    } finally {
      setExporting(false);
    }
  }

  async function handleCopyDotEnv() {
    if (copying || selectedKeys.size === 0) return;
    setCopying(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await onExportEnv({
        selectedKeys: Array.from(selectedKeys),
        includeWasmerDefaults,
        includeRuntimeTelegramSession,
        includeCustomEnvKeys,
      });
      if (!res.ok || !res.content) {
        setError(res.error || 'Could not export environment secrets.');
        return;
      }
      await navigator.clipboard?.writeText(res.content);
      setCopied(true);
      setStatusMessage(
        `Copied ${res.exportedCount ?? selectedKeys.size} variables in .env format.`
      );
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setError('Failed to copy .env content to clipboard.');
    } finally {
      setCopying(false);
    }
  }

  const runtimeLabel =
    preview?.runtimePlatform === 'vercel'
      ? 'Vercel Runtime'
      : preview?.runtimePlatform === 'wasmer'
        ? 'Wasmer Edge'
        : 'Server Runtime';

  return (
    <section
      role="tabpanel"
      data-testid="profile-panel-settings"
      className="divide-y divide-neutral-200 dark:divide-neutral-900"
    >
      {/* Header & Action Bar */}
      <div className="px-4 py-4 bg-neutral-50/40 dark:bg-neutral-950/40 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <FileCode2 className="w-4 h-4 text-neutral-800 dark:text-neutral-200 shrink-0" />
              <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                Runtime Secrets &amp; .env Exporter
              </h3>
              {preview && (
                <span
                  data-testid="env-exporter-platform-label"
                  className="text-[11px] font-mono text-neutral-500"
                >
                  · {runtimeLabel} · {preview.presentCount} detected
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-neutral-500 leading-relaxed">
              Gather configured API keys, Telegram credentials, active MTProto session, and Wasmer storage defaults into a single <code className="font-mono">.env</code> file for migration. Values stay masked until exported.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadPreview()}
            disabled={loading}
            aria-label="Rescan runtime environment variables"
            data-testid="env-exporter-refresh-btn"
            className="min-h-[36px] px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Rescan</span>
          </button>
        </div>

        {/* Options toggles */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-neutral-700 dark:text-neutral-300">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeRuntimeTelegramSession}
              onChange={(e) => {
                hasUserCustomizedSelectionRef.current = false;
                setIncludeRuntimeTelegramSession(e.target.checked);
              }}
              className="rounded border-neutral-400 dark:border-neutral-700 accent-neutral-950 dark:accent-white"
            />
            <span>Include active MTProto session</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeWasmerDefaults}
              onChange={(e) => {
                hasUserCustomizedSelectionRef.current = false;
                setIncludeWasmerDefaults(e.target.checked);
              }}
              className="rounded border-neutral-400 dark:border-neutral-700 accent-neutral-950 dark:accent-white"
            />
            <span>Include Wasmer /data volume paths</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeCustomEnvKeys}
              onChange={(e) => {
                hasUserCustomizedSelectionRef.current = false;
                setIncludeCustomEnvKeys(e.target.checked);
              }}
              className="rounded border-neutral-400 dark:border-neutral-700 accent-neutral-950 dark:accent-white"
            />
            <span>Scan custom env variables</span>
          </label>
        </div>

        {/* Quick selection + Export CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={selectRecommendedDefaults}
              disabled={loading}
              className="h-8 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-45"
            >
              Recommended
            </button>
            <button
              type="button"
              onClick={selectAllPresent}
              disabled={loading || presentFields.length === 0}
              className="h-8 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-45"
            >
              Select all ({presentFields.length})
            </button>
            <button
              type="button"
              onClick={clearSelection}
              disabled={loading || selectedKeys.size === 0}
              className="h-8 px-3 rounded-full border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-500 hover:text-neutral-950 dark:hover:text-white cursor-pointer disabled:opacity-45"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyDotEnv()}
              disabled={loading || copying || selectedKeys.size === 0}
              data-testid="export-env-copy-btn"
              className="min-h-[38px] px-3.5 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {copying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : copied ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Copied .env' : 'Copy .env'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadDotEnv()}
              disabled={loading || exporting || selectedKeys.size === 0}
              data-testid="export-env-download-btn"
              className="min-h-[38px] px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer disabled:opacity-45"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Export .env ({selectedKeys.size})</span>
            </button>
          </div>
        </div>

        {statusMessage && !error && (
          <div
            role="status"
            data-testid="env-exporter-status"
            className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {preview && preview.requiredMissingKeys.length > 0 && (
          <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-700 dark:text-neutral-300" />
            <span>
              Not configured in this runtime:{' '}
              <span className="font-mono text-neutral-900 dark:text-neutral-200">
                {preview.requiredMissingKeys.join(', ')}
              </span>
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-2.5 rounded-xl border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black flex items-center gap-2 text-xs text-neutral-900 dark:text-neutral-100"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Checklist Groups */}
      {loading && !preview ? (
        <div className="px-4 py-10 flex items-center justify-center gap-2 text-xs text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Scanning runtime environment...</span>
        </div>
      ) : (
        groupedFields.map((group) => (
          <div key={group.category} className="divide-y divide-neutral-200/70 dark:divide-neutral-900">
            <div className="px-4 py-2.5 bg-neutral-50/70 dark:bg-neutral-950/60 flex items-center justify-between">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                {group.label}
              </h4>
              <span className="text-[11px] font-mono tabular-nums text-neutral-500">
                {group.fields.filter((f) => f.present).length}/{group.fields.length}
              </span>
            </div>

            {group.fields.map((field) => {
              const checked = field.present && selectedKeys.has(field.key);
              return (
                <label
                  key={field.key}
                  data-testid={`env-row-${field.key}`}
                  className={`px-4 py-3 flex items-start gap-3 transition-colors ${
                    field.present
                      ? 'hover:bg-neutral-50 dark:hover:bg-neutral-950/60 cursor-pointer'
                      : 'opacity-55 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!field.present}
                    onChange={() => toggleKey(field.key)}
                    className="mt-1 rounded border-neutral-400 dark:border-neutral-700 accent-neutral-950 dark:accent-white shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono font-semibold text-neutral-950 dark:text-white truncate">
                          {field.key}
                        </span>
                        {field.requiredForWasmer && (
                          <span className="text-[10px] font-medium uppercase tracking-wide text-neutral-500">
                            Required
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-neutral-500 shrink-0">
                        {field.present ? field.maskedValue : 'Not set'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-neutral-500 leading-snug">
                      {field.description} ·{' '}
                      <span className="text-neutral-700 dark:text-neutral-300">
                        {formatSourceLabel(field)}
                      </span>
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        ))
      )}
    </section>
  );
}
