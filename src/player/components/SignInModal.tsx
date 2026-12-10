import React, { useEffect, useState } from 'react';
import { X, Mail, KeyRound, ArrowRight, AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { playerRequest, setPlayerToken, PlayerApiError } from '../api';
import type { InvitationPreview } from '../types';

interface SignInModalProps {
  open: boolean;
  onClose: () => void;
  googleOidcEnabled: boolean;
  organisationName: string | null;
  initialInviteToken?: string | null;
  initialError?: string | null;
  onSignedIn: () => Promise<void>;
}

export function SignInModal({
  open,
  onClose,
  googleOidcEnabled,
  organisationName,
  initialInviteToken = null,
  initialError = null,
  onSignedIn,
}: SignInModalProps) {
  const [inviteToken, setInviteToken] = useState(initialInviteToken || '');
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [showInviteForm, setShowInviteForm] = useState(Boolean(initialInviteToken));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [isEmbedded, setIsEmbedded] = useState(false);

  useEffect(() => {
    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }
  }, []);

  useEffect(() => {
    if (initialInviteToken) {
      setInviteToken(initialInviteToken);
      setShowInviteForm(true);
    }
  }, [initialInviteToken]);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    const trimmed = inviteToken.trim();
    if (!open || !trimmed || trimmed.length < 8) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setError(null);

    playerRequest<InvitationPreview>(
      `/api/player/invitations/preview?token=${encodeURIComponent(trimmed)}`
    )
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          if (trimmed.length >= 16) {
            setError(err instanceof PlayerApiError ? err.message : 'Invitation link could not be verified.');
          }
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, inviteToken]);

  if (!open) return null;

  function handleGoogleStart() {
    setBusy(true);
    setError(null);
    const trimmed = inviteToken.trim();
    const target = trimmed
      ? `/api/player/oidc/google/start?invite_token=${encodeURIComponent(trimmed)}`
      : '/api/player/oidc/google/start';
    window.location.assign(target);
  }

  async function handleLocalInviteClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteToken.trim()) {
      setError('Enter your invitation code to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await playerRequest<{ authenticated: boolean; token?: string }>(
        '/api/player/invitations/claim',
        {
          method: 'POST',
          body: {
            invite_token: inviteToken.trim(),
            email: email.trim() || undefined,
          },
        }
      );
      if (res.token) {
        setPlayerToken(res.token);
      }
      // Clean ?invite= from the browser address bar after claiming
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', '/player/');
      }
      await onSignedIn();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim invitation.');
    } finally {
      setBusy(false);
    }
  }

  const effectiveGoogle = preview ? preview.google_oidc_enabled : googleOidcEnabled;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="signin-dialog-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2
              id="signin-dialog-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              {preview ? `Join ${preview.organisation_name}` : 'Sign in to BaitQuest'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {preview
                ? 'Activate your organisation participant profile to track official progress.'
                : `Sign in to save official scores, XP, badges, and leaderboard progress${
                    organisationName ? ` for ${organisationName}` : ''
                  }.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 -mr-1 -mt-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {preview && (
            <div className="p-4 rounded-xl bq-accent-surface border space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Invitation verified</span>
              </div>
              <p className="text-xs opacity-90">
                {preview.display_alias ? `Profile: ${preview.display_alias}` : 'Participant invitation'}
                {preview.department ? ` · ${preview.department}` : ''}
                {preview.email_required ? ' · Email verification required' : ''}
              </p>
            </div>
          )}

          {effectiveGoogle && (
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleStart}
                className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl font-semibold text-sm bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {busy
                    ? 'Redirecting to Google...'
                    : preview
                    ? 'Continue with Google to claim invite'
                    : 'Continue with Google'}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              {isEmbedded && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Tip: Google Sign-In works best in a full browser tab (use Open in New Tab if the preview pane blocks the redirect).
                </p>
              )}
            </div>
          )}

          {!showInviteForm ? (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
              <button
                type="button"
                onClick={() => setShowInviteForm(true)}
                className="text-sm font-medium bq-accent-text hover:underline cursor-pointer"
              >
                Have an organisation invitation code?
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleLocalInviteClaim}
              className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800"
            >
              <div>
                <label
                  htmlFor="invite-token-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Invitation code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="invite-token-input"
                    type="text"
                    value={inviteToken}
                    onChange={(e) => setInviteToken(e.target.value)}
                    placeholder="Paste invite token from your administrator"
                    className="w-full pl-9 pr-3 py-2.5 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                {previewLoading && (
                  <p className="mt-1 text-xs text-slate-500">Checking invitation...</p>
                )}
              </div>

              {(preview?.email_required || !effectiveGoogle) && (
                <div>
                  <label
                    htmlFor="invite-email-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Work email {preview?.email_required ? '(required)' : '(optional)'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="invite-email-input"
                      type="email"
                      required={Boolean(preview?.email_required)}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !inviteToken.trim()}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Activating profile...' : 'Activate invitation directly'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
