import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { apiRequest, setAdminToken } from '../api';
import type { AdminUser } from '../types';

interface AuthFlowsProps {
  bootstrapped: boolean;
  inviteToken: string | null;
  onAuthenticated: (admin: AdminUser) => void;
  onClearInvite: () => void;
}

const COMMON_TIMEZONES = [
  'UTC',
  'Europe/London',
  'Africa/Lagos',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
];

export const AuthFlows: React.FC<AuthFlowsProps> = ({
  bootstrapped,
  inviteToken,
  onAuthenticated,
  onClearInvite,
}) => {
  // --- Shared states ---
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // --- Bootstrap / Invite Accept states ---
  const [setupStep, setSetupStep] = useState<'account' | 'totp' | 'recovery'>('account');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [orgTimezone, setOrgTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );

  const [setupToken, setSetupToken] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pendingAdmin, setPendingAdmin] = useState<AdminUser | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // --- Invite preview ---
  const [inviteInfo, setInviteInfo] = useState<{
    email: string;
    full_name: string;
    role: string;
    expires_at: string;
  } | null>(null);
  const [inviteChecking, setInviteChecking] = useState(Boolean(inviteToken));

  // --- Login states ---
  const [loginStep, setLoginStep] = useState<'credentials' | 'mfa'>('credentials');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);

  useEffect(() => {
    if (!inviteToken) {
      setInviteChecking(false);
      return;
    }
    setInviteChecking(true);
    setError(null);
    apiRequest<{ valid: boolean; email: string; full_name: string; role: string; expires_at: string }>(
      `/api/admin/invites/preview?token=${encodeURIComponent(inviteToken)}`
    )
      .then((res) => {
        setInviteInfo(res);
        setEmail(res.email);
        setFullName(res.full_name);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Invite link is invalid or expired.');
      })
      .finally(() => setInviteChecking(false));
  }, [inviteToken]);

  const isInviteFlow = Boolean(inviteToken);
  const isBootstrapFlow = !isInviteFlow && !bootstrapped;

  async function handleStartSetup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      if (isInviteFlow && inviteToken) {
        const res = await apiRequest<{
          setup_token: string;
          totp_secret: string;
          qr_data_url: string;
        }>('/api/admin/invites/accept/start', {
          method: 'POST',
          body: { invite_token: inviteToken, password },
        });
        setSetupToken(res.setup_token);
        setTotpSecret(res.totp_secret);
        setQrDataUrl(res.qr_data_url);
        setSetupStep('totp');
      } else {
        const res = await apiRequest<{
          setup_token: string;
          totp_secret: string;
          qr_data_url: string;
        }>('/api/admin/bootstrap/start', {
          method: 'POST',
          body: { full_name: fullName.trim(), email: email.trim(), password },
        });
        setSetupToken(res.setup_token);
        setTotpSecret(res.totp_secret);
        setQrDataUrl(res.qr_data_url);
        setSetupStep('totp');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start setup.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifySetupTotp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = isInviteFlow
        ? '/api/admin/invites/accept/verify'
        : '/api/admin/bootstrap/verify';
      const body = isInviteFlow
        ? { setup_token: setupToken, totp_code: totpCode.trim() }
        : {
            setup_token: setupToken,
            totp_code: totpCode.trim(),
            organisation_name: orgName.trim() || undefined,
            organisation_timezone: orgTimezone,
          };

      const res = await apiRequest<{
        admin: AdminUser;
        token: string;
        recovery_codes: string[];
      }>(endpoint, { method: 'POST', body });

      setAdminToken(res.token);
      setRecoveryCodes(res.recovery_codes);
      setPendingAdmin(res.admin);
      setSetupStep('recovery');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoginCredentials(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ mfa_token: string }>('/api/admin/auth/login', {
        method: 'POST',
        body: { email: loginEmail.trim(), password: loginPassword },
      });
      setMfaToken(res.mfa_token);
      setMfaCode('');
      setUseRecovery(false);
      setLoginStep('mfa');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoginVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ admin: AdminUser; token: string }>(
        '/api/admin/auth/verify-2fa',
        {
          method: 'POST',
          body: { mfa_token: mfaToken, code: mfaCode.trim(), use_recovery_code: useRecovery },
        }
      );
      setAdminToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed.');
    } finally {
      setLoading(false);
    }
  }

  function copyToClipboard(text: string, which: 'secret' | 'codes') {
    navigator.clipboard.writeText(text).then(() => {
      if (which === 'secret') {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 1800);
      } else {
        setCopiedCodes(true);
        setTimeout(() => setCopiedCodes(false), 1800);
      }
    });
  }

  function downloadRecoveryCodes() {
    const content = [
      'BaitQuest Admin 2FA Recovery Codes',
      `Account: ${pendingAdmin?.email || email}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each code can be used once if you lose access to your authenticator app:',
      '',
      ...recoveryCodes,
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'baitquest-admin-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Invite loading state ---
  if (inviteChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-400">Verifying admin invitation…</p>
        </div>
      </div>
    );
  }

  // --- Bootstrap or Invite Setup Wizard ---
  if (isBootstrapFlow || isInviteFlow) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center py-12 px-4 sm:px-6">
        <div className="w-full max-w-lg mx-auto">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-blue-700 text-white flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                BaitQuest Admin
              </span>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Step {setupStep === 'account' ? '1' : setupStep === 'totp' ? '2' : '3'} of 3
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            {isInviteFlow && !inviteInfo && error ? (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Invitation unavailable
                </h1>
                <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
                <button
                  type="button"
                  onClick={onClearInvite}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                >
                  Go to Admin Sign-In
                </button>
              </div>
            ) : setupStep === 'account' ? (
              <form onSubmit={handleStartSetup} className="space-y-5">
                <div>
                  <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {isInviteFlow ? 'Accept Admin Invitation' : 'Set up your primary administrator'}
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    {isInviteFlow
                      ? `Create a password for ${inviteInfo?.email}, then configure mandatory two-factor authentication.`
                      : 'Create the first administrator account for this deployment. You will configure mandatory 2FA next before this setup locks permanently.'}
                  </p>
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
                    {error}
                  </div>
                )}

                {!isInviteFlow && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Full name
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Ada Lovelace"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Work email
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="security@company.com"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </>
                )}

                {isInviteFlow && inviteInfo && (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-300">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {inviteInfo.full_name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {inviteInfo.email} · Role: {inviteInfo.role}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 10 characters"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Confirm password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  {loading ? 'Preparing 2FA…' : 'Continue to 2FA Setup'}
                </button>
              </form>
            ) : setupStep === 'totp' ? (
              <form onSubmit={handleVerifySetupTotp} className="space-y-5">
                <div>
                  <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                    Connect your authenticator app
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    Scan this QR code with Google Authenticator, 1Password, or Authy, then enter the
                    6-digit code to activate your account.
                  </p>
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
                    {error}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="Two-factor authentication QR code"
                      className="w-40 h-40 rounded-lg bg-white p-2 border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                      <Smartphone className="w-3.5 h-3.5" />
                      Manual entry key
                    </div>
                    <div className="font-mono text-xs break-all bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 text-slate-800 dark:text-slate-200 select-all">
                      {totpSecret}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(totpSecret, 'secret')}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedSecret ? 'Copied key' : 'Copy secret key'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    6-digit verification code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    autoFocus
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full px-3.5 py-2.5 text-base font-mono tracking-widest rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {!isInviteFlow && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Optional: name your organisation now
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={orgName}
                        onChange={(e) => setOrgName(e.target.value)}
                        placeholder="Organisation name"
                        className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <select
                        value={orgTimezone}
                        onChange={(e) => setOrgTimezone(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {COMMON_TIMEZONES.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || totpCode.length !== 6}
                  className="w-full px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  {loading ? 'Verifying…' : 'Verify 2FA & Activate Account'}
                </button>
              </form>
            ) : (
              <div className="space-y-5">
                <div>
                  <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                    Save your recovery codes
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                    Store these 8 single-use codes in your password manager. They are shown only once
                    and let you sign in if you lose your authenticator device.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm tabular-nums text-slate-800 dark:text-slate-200">
                  {recoveryCodes.map((code) => (
                    <div key={code} className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
                      {code}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => copyToClipboard(recoveryCodes.join('\n'), 'codes')}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    {copiedCodes ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copiedCodes ? 'Copied' : 'Copy all'}
                  </button>
                  <button
                    type="button"
                    onClick={downloadRecoveryCodes}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    Download .txt
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (isInviteFlow) onClearInvite();
                    if (pendingAdmin) onAuthenticated(pendingAdmin);
                  }}
                  className="w-full px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                >
                  I’ve saved these codes — Open Dashboard
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- Standard Admin Sign-In + Mandatory 2FA ---
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="w-full max-w-md mx-auto">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-lg bg-blue-700 text-white flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            BaitQuest Admin
          </span>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          {loginStep === 'credentials' ? (
            <form onSubmit={handleLoginCredentials} className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Sign in to Admin Console
                </h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Enter your administrator credentials to continue to 2FA verification.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  autoFocus
                  autoComplete="username"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                <Lock className="w-4 h-4" />
                {loading ? 'Checking…' : 'Continue'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginVerifyMfa} className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Two-factor verification
                </h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  {useRecovery
                    ? 'Enter one of your single-use recovery codes.'
                    : `Enter the 6-digit code from your authenticator app for ${loginEmail}.`}
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {useRecovery ? 'Recovery code' : '6-digit code'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={mfaCode}
                  onChange={(e) =>
                    setMfaCode(
                      useRecovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, '').slice(0, 6)
                    )
                  }
                  placeholder={useRecovery ? 'A1B2C-D3E4F' : '123456'}
                  className="w-full px-3.5 py-2.5 text-base font-mono tracking-widest rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !mfaCode.trim()}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                <KeyRound className="w-4 h-4" />
                {loading ? 'Verifying…' : 'Verify & Sign In'}
              </button>

              <div className="flex items-center justify-between pt-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseRecovery(!useRecovery);
                    setMfaCode('');
                    setError(null);
                  }}
                  className="text-blue-700 dark:text-blue-400 hover:underline"
                >
                  {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginStep('credentials');
                    setError(null);
                  }}
                  className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
