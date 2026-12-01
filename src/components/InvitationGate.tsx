import React, { useState } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Moon, Sun } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface InvitationGateProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onVerifyCode: (rawCode: string) => Promise<{ ok: boolean; error?: string }>;
}

export function InvitationGate({
  darkMode,
  onToggleTheme,
  onVerifyCode,
}: InvitationGateProps) {
  const [codeInput, setCodeInput] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!codeInput.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await onVerifyCode(codeInput);
      if (!res.ok) {
        setError(res.error || 'Invalid invitation code.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="invitation-gate"
      className="min-h-screen bg-white text-neutral-950 dark:bg-black dark:text-neutral-50 flex flex-col transition-colors"
    >
      <div className="h-14 px-4 sm:px-6 flex items-center justify-end">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      <main className="flex-1 flex items-center justify-center px-4 pb-16">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="w-full max-w-[360px] flex flex-col items-center text-center"
        >
          <BrandMark className="w-14 h-14 text-neutral-950 dark:text-white mb-6" />

          <h1 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
            Invitation code
          </h1>
          <p className="mt-1.5 text-xs text-neutral-500">
            Enter your invitation code to continue.
          </p>

          <div className="mt-6 w-full relative">
            <input
              type={showCode ? 'text' : 'password'}
              autoComplete="off"
              autoFocus
              value={codeInput}
              disabled={submitting}
              onChange={(e) => {
                setCodeInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Invitation code"
              aria-label="Invitation code"
              data-testid="invitation-code-input"
              className="w-full h-12 pl-4 pr-11 rounded-xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-800 text-sm font-mono tracking-wider text-neutral-950 dark:text-white placeholder:font-sans placeholder:tracking-normal placeholder:text-neutral-400 focus:outline-none focus:border-neutral-950 dark:focus:border-white transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowCode((prev) => !prev)}
              aria-label={showCode ? 'Hide invitation code' : 'Show invitation code'}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {error && (
            <div
              role="alert"
              data-testid="invitation-error"
              className="mt-3 w-full p-3 rounded-xl border border-neutral-300 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200 text-left"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!codeInput.trim() || submitting}
            data-testid="invitation-submit-btn"
            className="mt-4 w-full h-12 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-35 transition-opacity cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </main>
    </div>
  );
}
