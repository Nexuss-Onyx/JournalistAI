import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Phone,
  QrCode,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';

interface TelegramSessionGateProps {
  role: 'owner' | 'admin';
  inviteCode: string;
  authError: string | null;
  apiConfigured: boolean;
  sessionConfigured: boolean;
  retrying: boolean;
  isModal?: boolean;
  onClose?: () => void;
  onRetry: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSessionConnected: () => Promise<void>;
}

type AuthTab = 'phone' | 'qr';
type AuthStep = 'entry' | 'code' | 'password' | 'done';

export function TelegramSessionGate({
  role,
  inviteCode,
  authError,
  apiConfigured,
  sessionConfigured,
  retrying,
  isModal = false,
  onClose,
  onRetry,
  onSignOut,
  onSessionConnected,
}: TelegramSessionGateProps) {
  const isOwner = role === 'owner';

  const [authTab, setAuthTab] = useState<AuthTab>('phone');
  const [step, setStep] = useState<AuthStep>('entry');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordHint, setPasswordHint] = useState('');
  const [deliveryLabel, setDeliveryLabel] = useState('');
  const [flowId, setFlowId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [wipedNotice, setWipedNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [newSessionString, setNewSessionString] = useState<string | null>(null);
  const [copiedSession, setCopiedSession] = useState(false);
  const qrPollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (qrPollTimerRef.current !== null) {
        window.clearInterval(qrPollTimerRef.current);
      }
    };
  }, []);

  function authHeaders(): HeadersInit {
    return {
      'Content-Type': 'application/json',
      'x-invite-code': inviteCode,
    };
  }

  function stopQrPolling() {
    if (qrPollTimerRef.current !== null) {
      window.clearInterval(qrPollTimerRef.current);
      qrPollTimerRef.current = null;
    }
  }

  async function cancelActiveFlow() {
    stopQrPolling();
    if (!flowId) return;
    const currentId = flowId;
    setFlowId(null);
    await fetch('/api/telegram/auth/cancel', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ flowId: currentId }),
    }).catch(() => {});
  }

  async function handleWipeSession() {
    if (!isOwner || wiping || busy) return;
    setWiping(true);
    setLocalError(null);
    setWipedNotice(null);
    await cancelActiveFlow();
    try {
      const res = await fetch('/api/telegram/auth/wipe', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ ownerCode: inviteCode }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Could not wipe the previous Telegram session.');
        return;
      }
      setStep('entry');
      setCodeInput('');
      setPasswordInput('');
      setQrDataUrl(null);
      setWipedNotice('Previous Telegram session wiped. Sign in once to activate for all devices.');
      await onRetry();
    } catch {
      setLocalError('Network error while wiping Telegram session.');
    } finally {
      setWiping(false);
    }
  }

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || !phoneNumber.trim() || busy) return;
    setBusy(true);
    setLocalError(null);
    setWipedNotice(null);
    try {
      const res = await fetch('/api/telegram/auth/send-code', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ phoneNumber: phoneNumber.trim(), ownerCode: inviteCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        flowId?: string;
        stage?: 'code' | 'authenticated';
        deliveryLabel?: string;
        sessionString?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Could not send Telegram verification code.');
        return;
      }
      if (data.stage === 'authenticated') {
        setNewSessionString(data.sessionString ?? null);
        setStep('done');
        return;
      }
      setFlowId(data.flowId ?? null);
      setDeliveryLabel(data.deliveryLabel || 'Telegram verification code');
      setCodeInput('');
      setStep('code');
    } catch {
      setLocalError('Network error while contacting Telegram.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendCode() {
    if (!flowId || busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      const res = await fetch('/api/telegram/auth/resend-code', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ flowId, ownerCode: inviteCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        deliveryLabel?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Could not resend code.');
        return;
      }
      if (data.deliveryLabel) {
        setDeliveryLabel(data.deliveryLabel);
      }
    } catch {
      setLocalError('Network error while resending code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!flowId || !codeInput.trim() || busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      const res = await fetch('/api/telegram/auth/verify-code', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ flowId, code: codeInput.trim(), ownerCode: inviteCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: 'authenticated' | 'requires_2fa';
        hint?: string;
        sessionString?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Incorrect verification code.');
        return;
      }
      if (data.status === 'requires_2fa') {
        setPasswordHint(data.hint || '');
        setPasswordInput('');
        setStep('password');
        return;
      }
      setFlowId(null);
      setNewSessionString(data.sessionString ?? null);
      setStep('done');
    } catch {
      setLocalError('Network error while verifying code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify2FA(e: React.FormEvent) {
    e.preventDefault();
    if (!flowId || !passwordInput || busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      const res = await fetch('/api/telegram/auth/verify-2fa', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ flowId, password: passwordInput, ownerCode: inviteCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: 'authenticated';
        sessionString?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setLocalError(data.error || 'Incorrect 2FA password.');
        return;
      }
      stopQrPolling();
      setFlowId(null);
      setNewSessionString(data.sessionString ?? null);
      setStep('done');
    } catch {
      setLocalError('Network error while verifying 2FA password.');
    } finally {
      setBusy(false);
    }
  }

  async function startQrLogin() {
    if (!isOwner || busy) return;
    setBusy(true);
    setLocalError(null);
    setWipedNotice(null);
    await cancelActiveFlow();
    try {
      const res = await fetch('/api/telegram/auth/qr/start', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ ownerCode: inviteCode }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        flowId?: string;
        qrUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.flowId || !data.qrUrl) {
        setLocalError(data.error || 'Could not generate Telegram QR code.');
        return;
      }

      const dataUrl = await QRCode.toDataURL(data.qrUrl, {
        width: 220,
        margin: 2,
        color: { dark: '#0a0a0a', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
      setFlowId(data.flowId);

      const activeFlowId = data.flowId;
      qrPollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const pollRes = await fetch('/api/telegram/auth/qr/poll', {
              method: 'POST',
              headers: authHeaders(),
              body: JSON.stringify({ flowId: activeFlowId, ownerCode: inviteCode }),
            });
            const pollData = (await pollRes.json()) as {
              ok?: boolean;
              status?: 'pending' | 'authenticated' | 'requires_2fa';
              qrUrl?: string;
              hint?: string;
              sessionString?: string | null;
              error?: string;
            };
            if (!pollRes.ok || !pollData.ok) {
              stopQrPolling();
              setLocalError(pollData.error || 'QR login expired. Generate a fresh code.');
              return;
            }
            if (pollData.status === 'pending' && pollData.qrUrl) {
              const refreshed = await QRCode.toDataURL(pollData.qrUrl, {
                width: 220,
                margin: 2,
                color: { dark: '#0a0a0a', light: '#ffffff' },
              });
              setQrDataUrl(refreshed);
            } else if (pollData.status === 'requires_2fa') {
              stopQrPolling();
              setPasswordHint(pollData.hint || '');
              setPasswordInput('');
              setStep('password');
            } else if (pollData.status === 'authenticated') {
              stopQrPolling();
              setFlowId(null);
              setNewSessionString(pollData.sessionString ?? null);
              setStep('done');
            }
          } catch {
            // Keep polling on transient network blip
          }
        })();
      }, 2000);
    } catch {
      setLocalError('Could not initialize QR login.');
    } finally {
      setBusy(false);
    }
  }

  function handleCopySessionString() {
    if (!newSessionString) return;
    navigator.clipboard?.writeText(newSessionString).catch(() => {});
    setCopiedSession(true);
    window.setTimeout(() => setCopiedSession(false), 1800);
  }

  const displayError = localError || authError;

  const containerClass = isModal
    ? 'fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto'
    : 'min-h-screen bg-white text-neutral-950 dark:bg-black dark:text-neutral-50 flex items-center justify-center px-4 py-10 transition-colors';

  const cardClass = isModal
    ? 'relative w-full max-w-[420px] rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 p-6 shadow-2xl flex flex-col items-center text-center'
    : 'w-full max-w-[400px] flex flex-col items-center text-center';

  return (
    <div data-testid="telegram-env-gate" className={containerClass}>
      <div className={cardClass}>
        {isModal && onClose && (
          <button
            type="button"
            aria-label="Close Telegram session settings"
            data-testid="close-telegram-modal-btn"
            onClick={() => {
              void cancelActiveFlow();
              onClose();
            }}
            className="absolute right-4 top-4 w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <BrandMark className="w-12 h-12 text-neutral-950 dark:text-white mb-4" />

        <h1 className="text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
          {step === 'done'
            ? 'Telegram session active'
            : isOwner
              ? 'Connect Telegram session'
              : 'Waiting for Telegram session'}
        </h1>

        <p className="mt-2 text-xs text-neutral-500 leading-relaxed">
          {step === 'done'
            ? 'Saved persistently on this server. Invited admins use the workspace directly without seeing Telegram login prompts.'
            : isOwner
              ? displayError ||
                'Sign in once to link your Telegram account. The session stays saved on this server across restarts.'
              : 'Everyone shares one workspace Telegram session managed by the owner.'}
        </p>

        {wipedNotice && (
          <div className="mt-3 w-full p-3 rounded-xl border border-neutral-300 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs text-neutral-700 dark:text-neutral-300 text-left">
            {wipedNotice}
          </div>
        )}

        {localError && step !== 'done' && (
          <div
            role="alert"
            className="mt-3 w-full p-3 rounded-xl border border-neutral-300 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200 text-left"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{localError}</span>
          </div>
        )}

        {isOwner && step === 'done' && (
          <div className="mt-5 w-full space-y-3 text-left">
            {newSessionString && (
              <div className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 space-y-2">
                <p className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  Saved on this server automatically. Only copy into{' '}
                  <code className="font-mono">SESSION_STRING</code> for stateless serverless
                  deploys, and never run the same session on two active servers at once (causes 406).
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate text-[11px] font-mono text-neutral-800 dark:text-neutral-200 bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 rounded-lg px-2.5 py-1.5">
                    {`${newSessionString.slice(0, 14)}••••••••${newSessionString.slice(-8)}`}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopySessionString}
                    className="h-8 px-3 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedSession ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSession ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              data-testid="enter-workspace-btn"
              onClick={() => void onSessionConnected()}
              className="w-full h-11 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <span>Continue to workspace</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {isOwner && apiConfigured && step !== 'done' && (
          <div className="mt-5 w-full rounded-2xl border border-neutral-200 dark:border-neutral-900 bg-neutral-50/70 dark:bg-neutral-950/70 p-4 text-left space-y-3.5">
            {step === 'entry' && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-neutral-200/70 dark:bg-neutral-900">
                <button
                  type="button"
                  onClick={() => {
                    void cancelActiveFlow();
                    setAuthTab('phone');
                    setLocalError(null);
                  }}
                  className={`h-8 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    authTab === 'phone'
                      ? 'bg-white text-neutral-950 dark:bg-black dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Phone</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('qr');
                    setLocalError(null);
                    void startQrLogin();
                  }}
                  className={`h-8 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    authTab === 'qr'
                      ? 'bg-white text-neutral-950 dark:bg-black dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR code</span>
                </button>
              </div>
            )}

            {step === 'entry' && authTab === 'phone' && (
              <form onSubmit={(e) => void handleSendCode(e)} className="space-y-3">
                <div>
                  <label
                    htmlFor="tg-phone-input"
                    className="block text-[11px] font-medium text-neutral-500 mb-1.5"
                  >
                    Owner Telegram phone number
                  </label>
                  <input
                    id="tg-phone-input"
                    type="tel"
                    value={phoneNumber}
                    disabled={busy}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+251912345678"
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-sm font-mono text-neutral-950 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-neutral-950 dark:focus:border-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!phoneNumber.trim() || busy}
                  data-testid="tg-send-code-btn"
                  className="w-full h-10 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <span>Send login code</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </form>
            )}

            {step === 'entry' && authTab === 'qr' && (
              <div className="flex flex-col items-center text-center space-y-3">
                {qrDataUrl ? (
                  <div className="p-2.5 rounded-2xl bg-white border border-neutral-200">
                    <img src={qrDataUrl} alt="Telegram login QR code" className="w-44 h-44" />
                  </div>
                ) : (
                  <div className="w-44 h-44 rounded-2xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
                  </div>
                )}
                <p className="text-[11px] text-neutral-500">
                  Open Telegram &gt; Settings &gt; Devices &gt; Link Desktop Device.
                </p>
                <button
                  type="button"
                  onClick={() => void startQrLogin()}
                  disabled={busy}
                  className="h-9 px-4 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>Refresh QR</span>
                </button>
              </div>
            )}

            {step === 'code' && (
              <form onSubmit={(e) => void handleVerifyCode(e)} className="space-y-3">
                <div>
                  <label
                    htmlFor="tg-otp-input"
                    className="block text-[11px] font-medium text-neutral-500 mb-1"
                  >
                    Code sent via {deliveryLabel}
                  </label>
                  <input
                    id="tg-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    value={codeInput}
                    disabled={busy}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="12345"
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-sm font-mono tracking-widest text-neutral-950 dark:text-white focus:outline-none focus:border-neutral-950 dark:focus:border-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!codeInput.trim() || busy}
                  className="w-full h-10 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>Verify code</span>}
                </button>
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => void handleResendCode()}
                    disabled={busy}
                    className="text-neutral-600 dark:text-neutral-400 hover:underline cursor-pointer"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void cancelActiveFlow();
                      setStep('entry');
                    }}
                    className="text-neutral-500 hover:underline cursor-pointer"
                  >
                    Change number
                  </button>
                </div>
              </form>
            )}

            {step === 'password' && (
              <form onSubmit={(e) => void handleVerify2FA(e)} className="space-y-3">
                <div>
                  <label
                    htmlFor="tg-2fa-input"
                    className="block text-[11px] font-medium text-neutral-500 mb-1"
                  >
                    Two-step verification password{passwordHint ? ` (Hint: ${passwordHint})` : ''}
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="tg-2fa-input"
                      type="password"
                      autoFocus
                      value={passwordInput}
                      disabled={busy}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Cloud password"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-sm text-neutral-950 dark:text-white focus:outline-none focus:border-neutral-950 dark:focus:border-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={!passwordInput || busy}
                  className="w-full h-10 px-4 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>Unlock Telegram</span>}
                </button>
              </form>
            )}
          </div>
        )}

        {step !== 'done' && (
          <div className="mt-5 w-full flex flex-col gap-2.5">
            {isOwner && sessionConfigured && (
              <button
                type="button"
                disabled={wiping || busy}
                data-testid="wipe-telegram-session-btn"
                onClick={() => void handleWipeSession()}
                className="w-full h-11 px-5 rounded-full border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
              >
                {wiping ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Wipe logged-in session</span>
              </button>
            )}

            <button
              type="button"
              disabled={retrying}
              data-testid="retry-env-session-btn"
              onClick={() => void onRetry()}
              className="w-full h-11 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black text-sm font-semibold hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
            >
              {retrying ? 'Checking...' : 'Retry'}
            </button>

            <button
              type="button"
              data-testid="env-gate-signout-btn"
              onClick={() => {
                void cancelActiveFlow();
                if (isModal && onClose) {
                  onClose();
                } else {
                  void onSignOut();
                }
              }}
              className="w-full h-11 px-5 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            >
              {isModal ? 'Cancel' : 'Sign out'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
