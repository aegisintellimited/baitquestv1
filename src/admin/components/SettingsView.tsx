import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  DatabaseBackup,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type {
  AdminInvite,
  AdminUser,
  AuditEvent,
  BackupRecord,
  ChallengeFrequency,
  OidcConfigStatus,
  Organisation,
  RetentionPolicy,
  SchedulePeriodInfo,
} from '../types';

interface SettingsViewProps {
  initialSubTab?: string;
  currentAdmin: AdminUser;
}

const TIMEZONES = [
  'Africa/Lagos',
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
];

const FREQUENCY_OPTIONS: Array<{ value: ChallengeFrequency; label: string; detail: string }> = [
  { value: 'hourly', label: 'Hourly', detail: 'One challenge per calendar hour' },
  { value: 'daily', label: 'Daily', detail: 'One challenge per calendar day' },
  { value: 'weekly', label: 'Weekly', detail: 'One challenge per calendar week (ISO Monday–Sunday)' },
  { value: 'monthly', label: 'Monthly', detail: 'One challenge per calendar month' },
  { value: 'quarterly', label: 'Quarterly', detail: 'One challenge per calendar quarter (Q1–Q4)' },
  { value: 'annually', label: 'Annually', detail: 'One challenge per calendar year' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  initialSubTab = 'organisation',
  currentAdmin,
}) => {
  const [subTab, setSubTab] = useState<'organisation' | 'admins' | 'oidc' | 'compliance'>(
    (['organisation', 'admins', 'oidc', 'compliance'].includes(initialSubTab)
      ? initialSubTab
      : 'organisation') as 'organisation' | 'admins' | 'oidc' | 'compliance'
  );

  // Organisation
  const [orgForm, setOrgForm] = useState({
    name: '',
    timezone: 'Africa/Lagos',
    challenge_frequency: 'weekly' as ChallengeFrequency,
    apply_to_active_campaigns: false,
    domain_whitelist: '',
    compliance_notes: '',
  });
  const [currentPeriod, setCurrentPeriod] = useState<SchedulePeriodInfo | null>(null);
  const [orgSaved, setOrgSaved] = useState<string | null>(null);
  const [orgErr, setOrgErr] = useState<string | null>(null);

  // Admins & Invites
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'owner'>('admin');
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [adminErr, setAdminErr] = useState<string | null>(null);
  const [deleteAdminTarget, setDeleteAdminTarget] = useState<AdminUser | null>(null);
  const [deleteAdminBusy, setDeleteAdminBusy] = useState(false);

  // OIDC & Integrations
  const [oidcConfig, setOidcConfig] = useState<OidcConfigStatus | null>(null);

  // Compliance: Audit, Retention, Backups
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [chainCheck, setChainCheck] = useState<{ valid: boolean; checked: number } | null>(null);
  const [policies, setPolicies] = useState<RetentionPolicy[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);

  useEffect(() => {
    if (['organisation', 'admins', 'oidc', 'compliance'].includes(initialSubTab)) {
      setSubTab(initialSubTab as 'organisation' | 'admins' | 'oidc' | 'compliance');
    }
  }, [initialSubTab]);

  async function loadAll() {
    const [orgRes, admRes, oidcRes, audRes, retRes, bakRes] = await Promise.all([
      apiRequest<{ organisation: Organisation | null }>('/api/operator/organisation'),
      apiRequest<{ admins: AdminUser[]; invites: AdminInvite[] }>('/api/admin/admins'),
      apiRequest<OidcConfigStatus>('/api/operator/oidc-config'),
      apiRequest<{ items: AuditEvent[] }>('/api/operator/audit-events?limit=40'),
      apiRequest<{ policies: RetentionPolicy[] }>('/api/operator/retention-policies'),
      apiRequest<{ backups: BackupRecord[] }>('/api/operator/backups'),
    ]);

    if (orgRes.organisation) {
      setOrgForm({
        name: orgRes.organisation.name || '',
        timezone: orgRes.organisation.timezone || 'UTC',
        challenge_frequency: (orgRes.organisation.challenge_frequency || 'weekly') as ChallengeFrequency,
        apply_to_active_campaigns: false,
        domain_whitelist: orgRes.organisation.domain_whitelist || '',
        compliance_notes: orgRes.organisation.compliance_notes || '',
      });
      setCurrentPeriod(orgRes.organisation.current_period || null);
    }
    setAdmins(admRes.admins || []);
    setInvites(admRes.invites || []);
    setOidcConfig(oidcRes);
    setAuditEvents(audRes.items || []);
    setPolicies(retRes.policies || []);
    setBackups(bakRes.backups || []);
  }

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  async function handleSaveOrg(e: React.FormEvent) {
    e.preventDefault();
    setOrgErr(null);
    setOrgSaved(null);
    try {
      const res = await apiRequest<{
        organisation: Organisation;
        rescheduled_future_assignments?: number;
      }>('/api/operator/organisation', { method: 'POST', body: orgForm });
      if (res.organisation?.current_period) {
        setCurrentPeriod(res.organisation.current_period);
      }
      const resched = res.rescheduled_future_assignments || 0;
      setOrgSaved(
        resched > 0
          ? `Organisation settings saved. Updated ${resched} upcoming scheduled assignment(s); all completed history and scores preserved.`
          : 'Organisation settings saved. Existing user progress and scores are preserved.'
      );
      setOrgForm((prev) => ({ ...prev, apply_to_active_campaigns: false }));
      setTimeout(() => setOrgSaved(null), 4000);
    } catch (err) {
      setOrgErr(err instanceof Error ? err.message : 'Save failed.');
    }
  }

  async function handleInviteAdmin(e: React.FormEvent) {
    e.preventDefault();
    setAdminErr(null);
    setCreatedInviteUrl(null);
    try {
      const res = await apiRequest<{ invite_url: string }>('/api/admin/invites', {
        method: 'POST',
        body: { email: inviteEmail.trim(), full_name: inviteName.trim(), role: inviteRole },
      });
      setCreatedInviteUrl(res.invite_url);
      setInviteEmail('');
      setInviteName('');
      await loadAll();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Could not create admin invite.');
    }
  }

  async function handleToggleAdmin(admin: AdminUser) {
    setAdminErr(null);
    try {
      await apiRequest(`/api/admin/admins/${encodeURIComponent(admin.admin_id)}`, {
        method: 'PATCH',
        body: { status: admin.status === 'active' ? 'disabled' : 'active' },
      });
      await loadAll();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Could not update admin.');
    }
  }

  async function handleDeleteAdmin() {
    if (!deleteAdminTarget) return;
    setDeleteAdminBusy(true);
    setAdminErr(null);
    try {
      await apiRequest(`/api/admin/admins/${encodeURIComponent(deleteAdminTarget.admin_id)}`, {
        method: 'DELETE',
      });
      setDeleteAdminTarget(null);
      await loadAll();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Could not delete administrator.');
      setDeleteAdminTarget(null);
    } finally {
      setDeleteAdminBusy(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    try {
      await apiRequest(`/api/admin/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Could not revoke invite.');
    }
  }

  async function handleRegenerateAdminInvite(inv: AdminInvite) {
    setAdminErr(null);
    try {
      const res = await apiRequest<{ invite_url: string }>('/api/admin/invites', {
        method: 'POST',
        body: { full_name: inv.full_name, email: inv.email, role: inv.role },
      });
      setCreatedInviteUrl(res.invite_url);
      await loadAll();
    } catch (err) {
      setAdminErr(err instanceof Error ? err.message : 'Could not regenerate admin invite.');
    }
  }

  async function handleVerifyAuditChain() {
    const res = await apiRequest<{ valid: boolean; checked: number }>('/api/operator/audit-events/verify');
    setChainCheck(res);
  }

  async function handleCreateBackup() {
    setBackupBusy(true);
    try {
      await apiRequest('/api/operator/backups', { method: 'POST', body: { label: 'admin-ui' } });
      await loadAll();
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleUpdateRetention(policy: RetentionPolicy, daysStr: string) {
    const days = daysStr.trim() === '' ? null : Number(daysStr);
    await apiRequest(`/api/operator/retention-policies/${encodeURIComponent(policy.policy_id)}`, {
      method: 'PATCH',
      body: { retention_days: days },
    });
    await loadAll();
  }

  function copyValue(key: string, val: string) {
    navigator.clipboard.writeText(val).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    });
  }

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const previewCallback = `${currentOrigin}/api/player/oidc/google/callback`;

  return (
    <div className="space-y-6">
      {/* Sub-navigation segmented bar */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
        {(
          [
            ['organisation', 'Organisation'],
            ['admins', 'Admins & 2FA'],
            ['oidc', 'Google Sign-In'],
            ['compliance', 'Audit & Backups'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              subTab === id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. Organisation Settings */}
      {subTab === 'organisation' && (
        <section className="max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Organisation profile
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-5">
            Single-organisation settings for this self-hosted deployment.
          </p>

          {orgErr && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {orgErr}
            </div>
          )}
          {orgSaved && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {orgSaved}
            </div>
          )}

          <form onSubmit={handleSaveOrg} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Organisation name *
                </label>
                <input
                  type="text"
                  required
                  value={orgForm.name}
                  onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                  placeholder="Acme Financial"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default timezone
                </label>
                <select
                  value={orgForm.timezone}
                  onChange={(e) => setOrgForm({ ...orgForm, timezone: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Default challenge frequency
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
                  Controls how often new campaign challenges unlock in the organisation timezone. Prevents duplicate assignments within the same period and never resets completed progress.
                </p>
                <select
                  value={orgForm.challenge_frequency}
                  onChange={(e) =>
                    setOrgForm({
                      ...orgForm,
                      challenge_frequency: e.target.value as ChallengeFrequency,
                    })
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {FREQUENCY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.detail}
                    </option>
                  ))}
                </select>
              </div>

              {currentPeriod && (
                <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                  <span>
                    Active period:{' '}
                    <code className="font-mono text-slate-900 dark:text-slate-200">
                      {currentPeriod.period_key}
                    </code>
                  </span>
                  <span>
                    Next period starts:{' '}
                    <strong className="font-medium text-slate-900 dark:text-slate-200">
                      {new Date(currentPeriod.next_available_at).toLocaleString()}
                    </strong>
                  </span>
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={orgForm.apply_to_active_campaigns}
                  onChange={(e) =>
                    setOrgForm({ ...orgForm, apply_to_active_campaigns: e.target.checked })
                  }
                  className="mt-0.5"
                />
                <span>
                  Also reschedule future unreleased challenges in active campaigns to this frequency and timezone (preserves all completed missions, scores, and history).
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Allowed Google sign-in email domains (comma-separated, optional)
              </label>
              <input
                type="text"
                value={orgForm.domain_whitelist}
                onChange={(e) => setOrgForm({ ...orgForm, domain_whitelist: e.target.value })}
                placeholder="company.com, subsidiary.com"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal compliance notes
              </label>
              <textarea
                rows={3}
                value={orgForm.compliance_notes}
                onChange={(e) => setOrgForm({ ...orgForm, compliance_notes: e.target.value })}
                placeholder="Annual security awareness attestation policy notes…"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800"
            >
              Save changes
            </button>
          </form>
        </section>
      )}

      {/* 2. Admins & Mandatory 2FA */}
      {subTab === 'admins' && (
        <div className="space-y-6">
          {adminErr && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {adminErr}
            </div>
          )}

          {/* Invite Another Admin */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Invite another administrator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Generates a single-use setup link valid for 72 hours. New admins set their own password and mandatory 2FA on first sign-in.
            </p>

            <form onSubmit={handleInviteAdmin} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full name
                </label>
                <input
                  type="text"
                  required
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Jordan Lee"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Work email
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="jordan@company.com"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Role
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'owner')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="admin">Admin</option>
                  <option value="owner">Owner</option>
                </select>
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                Create invite
              </button>
            </form>

            {createdInviteUrl && (
              <div className="mt-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Private one-time admin setup link (copy now — shown once):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs break-all text-slate-800 dark:text-slate-200">
                    {createdInviteUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('new-admin-inv', createdInviteUrl)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    {copiedKey === 'new-admin-inv' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'new-admin-inv' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Existing Admins Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Administrator accounts
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Administrator</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">2FA</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {admins.map((a) => (
                    <tr key={a.admin_id}>
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {a.full_name}
                          {a.admin_id === currentAdmin.admin_id && (
                            <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                              (You)
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{a.email}</div>
                      </td>
                      <td className="py-3 px-4 text-xs capitalize text-slate-600 dark:text-slate-400">
                        {a.role}
                      </td>
                      <td className="py-3 px-4 text-xs text-emerald-700 dark:text-emerald-400">
                        {a.totp_verified ? 'Verified TOTP' : 'Pending'}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize text-slate-600 dark:text-slate-400">
                        {a.status}
                      </td>
                      <td className="py-3 px-6 text-right">
                        {a.admin_id === currentAdmin.admin_id ? (
                          <span className="text-xs text-slate-400">Current session</span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {a.status !== 'pending_2fa' && (
                              <button
                                type="button"
                                onClick={() => handleToggleAdmin(a)}
                                className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                {a.status === 'active' ? 'Disable' : 'Re-enable'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteAdminTarget(a)}
                              title="Permanently delete administrator"
                              aria-label={`Delete ${a.full_name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Pending Invites */}
          {invites.some((i) => !i.consumed_at && !i.revoked_at) && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Pending admin invitations
                </h3>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {invites
                  .filter((i) => !i.consumed_at && !i.revoked_at)
                  .map((inv) => (
                    <div key={inv.invite_id} className="px-6 py-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {inv.full_name} · {inv.email}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          Role: {inv.role} · Expires {new Date(inv.expires_at).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRegenerateAdminInvite(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Regenerate
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRevokeInvite(inv.invite_id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Revoke
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* 3. Google Sign-In (OIDC) Setup */}
      {subTab === 'oidc' && (
        <section className="max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Google OpenID Connect (Participant Sign-In)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Allows invited employees to claim their BaitQuest roster account using Google Sign-In with verified email matching.
              </p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                oidcConfig?.google_oidc_configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {oidcConfig?.google_oidc_configured ? 'Configured' : 'Not yet configured'}
            </span>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Authorized Redirect URI to add in Google Cloud Console
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-2 text-slate-800 dark:text-slate-200 break-all">
                {oidcConfig?.active_callback_uri || previewCallback}
              </code>
              <button
                type="button"
                onClick={() => copyValue('oidc-cb', oidcConfig?.active_callback_uri || previewCallback)}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                {copiedKey === 'oidc-cb' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'oidc-cb' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              For your VPS production deployment, also add{' '}
              <code className="text-slate-700 dark:text-slate-300">
                https://play.baitcheck.io/api/player/oidc/google/callback
              </code>
              .
            </p>
          </div>

          <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Environment variables (server-side Secrets / VPS .env)
            </div>
            <ul className="space-y-1.5 font-mono">
              <li>
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID —{' '}
                <span className="font-sans">
                  {oidcConfig?.has_client_id ? 'Set' : 'Missing'}
                </span>
              </li>
              <li>
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET —{' '}
                <span className="font-sans">
                  {oidcConfig?.has_client_secret ? 'Set' : 'Missing'}
                </span>
              </li>
              <li>
                BAITQUEST_SESSION_SECRET —{' '}
                <span className="font-sans">
                  {oidcConfig?.session_secret_configured ? 'Set' : 'Using temporary dev key'}
                </span>
              </li>
            </ul>
          </div>
        </section>
      )}

      {/* 4. Compliance: Audit Log, Retention Policies & Online Backups */}
      {subTab === 'compliance' && (
        <div className="space-y-6">
          {/* Online Backups */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Online SQLite backups
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Uses SQLite VACUUM INTO for non-blocking, consistent snapshots stored in your backup volume.
                </p>
              </div>
              <button
                type="button"
                disabled={backupBusy}
                onClick={handleCreateBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                {backupBusy ? 'Creating…' : 'Create backup now'}
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {backups.length === 0 ? (
                <div className="px-6 py-6 text-xs text-slate-500 dark:text-slate-400">
                  No backups created yet.
                </div>
              ) : (
                backups.slice(0, 8).map((b) => (
                  <div key={b.filename} className="px-6 py-3 flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-800 dark:text-slate-200">{b.filename}</span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {Math.max(1, Math.round(b.size_bytes / 1024))} KB ·{' '}
                      {new Date(b.created_at).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Retention Policies */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Data retention policies
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Data class</th>
                    <th className="py-3 px-4">Retention (days)</th>
                    <th className="py-3 px-6">Policy note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {policies.map((pol) => (
                    <tr key={pol.policy_id}>
                      <td className="py-3 px-6 font-mono text-slate-800 dark:text-slate-200">
                        {pol.data_class}
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          defaultValue={pol.retention_days ?? ''}
                          placeholder="Indefinite"
                          onBlur={(e) => handleUpdateRetention(pol, e.target.value)}
                          className="w-28 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </td>
                      <td className="py-3 px-6 text-slate-600 dark:text-slate-400">
                        {pol.policy_note || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Immutable Audit Log */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Immutable audit trail
                </h3>
                {chainCheck && (
                  <p
                    className={`text-xs mt-0.5 ${
                      chainCheck.valid
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {chainCheck.valid
                      ? `Hash chain verified across ${chainCheck.checked} event(s).`
                      : 'Hash chain mismatch detected.'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleVerifyAuditChain}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Verify hash chain
              </button>
            </div>
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-6">Time</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-6">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {auditEvents.map((evt) => (
                    <tr key={evt.event_id}>
                      <td className="py-2.5 px-6 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(evt.occurred_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                        {evt.action}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                        {evt.actor_type}: {evt.actor_id}
                      </td>
                      <td
                        className={`py-2.5 px-6 font-medium ${
                          evt.outcome === 'success'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {evt.outcome}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {/* Confirm Delete Admin Modal */}
      {deleteAdminTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Delete administrator?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteAdminTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-2 leading-relaxed">
              <p>
                Permanently remove{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {deleteAdminTarget.full_name}
                </span>{' '}
                ({deleteAdminTarget.email})? Their active sessions and 2FA credentials will be revoked immediately.
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                Historical entries in the immutable audit log are preserved.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleteAdminBusy}
                onClick={() => setDeleteAdminTarget(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              {deleteAdminTarget.status === 'active' && (
                <button
                  type="button"
                  disabled={deleteAdminBusy}
                  onClick={async () => {
                    const target = deleteAdminTarget;
                    setDeleteAdminTarget(null);
                    await handleToggleAdmin(target);
                  }}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70"
                >
                  Disable instead
                </button>
              )}
              <button
                type="button"
                disabled={deleteAdminBusy}
                onClick={handleDeleteAdmin}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleteAdminBusy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
