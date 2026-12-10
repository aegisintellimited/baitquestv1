import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../api';
import type { Participant } from '../types';

interface PeopleViewProps {
  openAddTrigger?: number;
}

export const PeopleView: React.FC<PeopleViewProps> = ({ openAddTrigger = 0 }) => {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'excluded'>('all');
  const [deptFilter, setDeptFilter] = useState('');
  const [search, setSearch] = useState('');

  // Add Participant modal
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    external_id: '',
    full_name: '',
    display_alias: '',
    email: '',
    department: '',
    business_unit: '',
  });
  const [addBusy, setAddBusy] = useState(false);
  const [addErr, setAddErr] = useState<string | null>(null);

  // Edit Participant modal
  const [editTarget, setEditTarget] = useState<Participant | null>(null);
  const [editForm, setEditForm] = useState({
    external_id: '',
    full_name: '',
    display_alias: '',
    department: '',
    business_unit: '',
  });
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);

  // CSV Import modal
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [csvMode, setCsvMode] = useState<'skip_existing' | 'strict'>('skip_existing');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvResult, setCsvResult] = useState<{
    created: number;
    skipped: number;
    errors: Array<{ row: number; external_id?: string; error: string }>;
  } | null>(null);

  // Invite modal
  const [inviteTarget, setInviteTarget] = useState<Participant | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteTtlDays, setInviteTtlDays] = useState(14);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [generatedInviteMeta, setGeneratedInviteMeta] = useState<{
    regenerated: boolean;
    revoked_previous: number;
    expires_at: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [inviteErr, setInviteErr] = useState<string | null>(null);

  // Deactivate / Delete state
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Participant | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  const loadParticipants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (deptFilter) qs.set('department', deptFilter);
      if (search.trim()) qs.set('q', search.trim());

      const res = await apiRequest<{
        participants: Participant[];
        total: number;
        departments: string[];
      }>(`/api/operator/participants?${qs.toString()}`);

      setParticipants(res.participants || []);
      setTotal(res.total || 0);
      setDepartments(res.departments || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load participants.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, deptFilter, search]);

  useEffect(() => {
    loadParticipants();
  }, [loadParticipants]);

  useEffect(() => {
    if (openAddTrigger > 0) setShowAdd(true);
  }, [openAddTrigger]);

  async function handleAddParticipant(e: React.FormEvent) {
    e.preventDefault();
    setAddErr(null);
    setAddBusy(true);
    try {
      await apiRequest('/api/operator/participants', {
        method: 'POST',
        body: addForm,
      });
      setAddForm({
        external_id: '',
        full_name: '',
        display_alias: '',
        email: '',
        department: '',
        business_unit: '',
      });
      setShowAdd(false);
      await loadParticipants();
    } catch (err) {
      setAddErr(err instanceof Error ? err.message : 'Could not add participant.');
    } finally {
      setAddBusy(false);
    }
  }

  function openEditModal(p: Participant) {
    setEditErr(null);
    setEditTarget(p);
    setEditForm({
      external_id: p.external_id || '',
      full_name: p.full_name || '',
      display_alias: p.display_alias || '',
      department: p.department || '',
      business_unit: p.business_unit || '',
    });
  }

  async function handleEditParticipant(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setEditErr(null);
    setEditBusy(true);
    try {
      await apiRequest(`/api/operator/participants/${encodeURIComponent(editTarget.participant_id)}`, {
        method: 'PATCH',
        body: editForm,
      });
      setEditTarget(null);
      await loadParticipants();
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : 'Could not update participant.');
    } finally {
      setEditBusy(false);
    }
  }

  async function handleStatusChange(p: Participant, nextStatus: 'active' | 'inactive' | 'excluded') {
    setStatusBusyId(p.participant_id);
    setError(null);
    try {
      await apiRequest(`/api/operator/participants/${encodeURIComponent(p.participant_id)}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await loadParticipants();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setStatusBusyId(null);
    }
  }

  async function handleDeleteParticipant() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteErr(null);
    try {
      await apiRequest(`/api/operator/participants/${encodeURIComponent(deleteTarget.participant_id)}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      await loadParticipants();
    } catch (err) {
      setDeleteErr(err instanceof Error ? err.message : 'Could not delete participant.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleCsvImport(e: React.FormEvent) {
    e.preventDefault();
    setCsvBusy(true);
    setCsvResult(null);
    try {
      const res = await apiRequest<{
        created: number;
        skipped: number;
        errors: Array<{ row: number; external_id?: string; error: string }>;
      }>('/api/operator/participants/import-csv', {
        method: 'POST',
        body: { csv: csvText, mode: csvMode },
      });
      setCsvResult(res);
      await loadParticipants();
    } catch (err: unknown) {
      const apiErr = err as { message?: string; data?: { errors?: Array<{ row: number; external_id?: string; error: string }> } };
      setCsvResult({
        created: 0,
        skipped: 0,
        errors: apiErr?.data?.errors?.length
          ? apiErr.data.errors
          : [{ row: 0, error: apiErr?.message || 'Import failed.' }],
      });
    } finally {
      setCsvBusy(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  }

  async function issueInviteLink(target: Participant, emailVal: string, ttlDays: number) {
    setInviteBusy(true);
    setInviteErr(null);
    setCopiedLink(false);
    try {
      const res = await apiRequest<{
        invite_url: string;
        expires_at: string;
        regenerated?: boolean;
        revoked_previous?: number;
      }>(
        `/api/operator/participants/${encodeURIComponent(target.participant_id)}/invitations`,
        {
          method: 'POST',
          body: {
            email: emailVal.trim() || undefined,
            expires_in_days: ttlDays,
          },
        }
      );
      setGeneratedInviteUrl(res.invite_url);
      setGeneratedInviteMeta({
        regenerated: Boolean(res.regenerated),
        revoked_previous: Number(res.revoked_previous || 0),
        expires_at: res.expires_at,
      });
      await loadParticipants();
    } catch (err) {
      setInviteErr(err instanceof Error ? err.message : 'Could not create invitation.');
    } finally {
      setInviteBusy(false);
    }
  }

  async function handleGenerateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteTarget) return;
    await issueInviteLink(inviteTarget, inviteEmail, inviteTtlDays);
  }

  function copyInviteUrl() {
    if (!generatedInviteUrl) return;
    navigator.clipboard.writeText(generatedInviteUrl).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    });
  }

  return (
    <div className="space-y-6">
      {/* Filter toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, email, department…"
              className="pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {(['all', 'active', 'inactive', 'excluded'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {departments.length > 0 && (
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCsvResult(null);
              setShowCsv(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add person
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Roster table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">
            Showing {participants.length} of {total} participant{total === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Participant</th>
                <th className="py-3 px-4">External ID</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Account</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Loading roster…
                  </td>
                </tr>
              ) : participants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-6 text-center">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      No participants yet
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Add your first employee or upload a CSV roster to begin generating invitation links.
                    </p>
                  </td>
                </tr>
              ) : (
                participants.map((p) => (
                  <tr
                    key={p.participant_id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-6">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {p.full_name || p.display_alias || p.external_id}
                      </div>
                      {(p.display_alias && p.full_name) || p.email ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400 space-x-1.5">
                          {p.display_alias && p.full_name && <span>Username: {p.display_alias}</span>}
                          {p.display_alias && p.full_name && p.email && <span aria-hidden="true">·</span>}
                          {p.email && <span>{p.email}</span>}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {p.external_id}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {p.department || '—'}
                      {p.business_unit ? ` · ${p.business_unit}` : ''}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          p.google_linked || p.claimed
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : (p.active_invite_count || 0) > 0
                            ? 'text-blue-700 dark:text-blue-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {p.google_linked
                          ? 'Google linked'
                          : p.claimed
                          ? 'Claimed'
                          : (p.active_invite_count || 0) > 0
                          ? 'Invite pending'
                          : 'Not invited'}
                      </span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        {p.completed_missions || 0} done
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        aria-label={`Status for ${p.external_id}`}
                        value={p.status}
                        onChange={(e) =>
                          handleStatusChange(p, e.target.value as 'active' | 'inactive' | 'excluded')
                        }
                        className={`text-xs font-medium px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 ${
                          p.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : p.status === 'excluded'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="excluded">Excluded</option>
                      </select>
                    </td>
                    <td className="py-3 px-6 text-right">
                      {(() => {
                        const isReissue = Boolean(p.claimed || (p.total_invite_count || 0) > 0);
                        const isBusy = statusBusyId === p.participant_id;
                        return (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openEditModal(p)}
                              title="Edit profile (username, employee number, department)"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>

                            <button
                              type="button"
                              disabled={p.status !== 'active' || isBusy}
                              onClick={() => {
                                setInviteTarget(p);
                                setInviteEmail(p.email || '');
                                setInviteTtlDays(14);
                                setGeneratedInviteUrl(null);
                                setGeneratedInviteMeta(null);
                                setInviteErr(null);
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                            >
                              {isReissue ? (
                                <RefreshCw className="w-3.5 h-3.5" />
                              ) : (
                                <Link2 className="w-3.5 h-3.5" />
                              )}
                              {isReissue ? 'Regenerate invite' : 'Invite link'}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleStatusChange(p, p.status === 'active' ? 'inactive' : 'active')
                              }
                              title={
                                p.status === 'active'
                                  ? 'Deactivate user (revokes active sessions and pending invites)'
                                  : 'Re-activate user'
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap disabled:opacity-40 ${
                                p.status === 'active'
                                  ? 'border-amber-200 dark:border-amber-900/70 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                  : 'border-emerald-200 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                              }`}
                            >
                              {p.status === 'active' ? (
                                <>
                                  <UserX className="w-3.5 h-3.5" />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck className="w-3.5 h-3.5" />
                                  Activate
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setDeleteErr(null);
                                setDeleteTarget(p);
                              }}
                              title="Permanently delete user"
                              aria-label={`Delete ${p.full_name || p.display_alias || p.external_id}`}
                              className="inline-flex items-center justify-center p-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Participant Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Add participant
              </h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {addErr && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {addErr}
              </div>
            )}

            <form onSubmit={handleAddParticipant} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  External Employee ID *
                </label>
                <input
                  type="text"
                  required
                  value={addForm.external_id}
                  onChange={(e) => setAddForm({ ...addForm, external_id: e.target.value })}
                  placeholder="EMP-1001"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    value={addForm.full_name}
                    onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })}
                    placeholder="Ada Lovelace"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username (Display alias)
                  </label>
                  <input
                    type="text"
                    value={addForm.display_alias}
                    onChange={(e) => setAddForm({ ...addForm, display_alias: e.target.value })}
                    placeholder="Ada"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Work email (optional)
                </label>
                <input
                  type="email"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  placeholder="ada@company.com"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={addForm.department}
                    onChange={(e) => setAddForm({ ...addForm, department: e.target.value })}
                    placeholder="Finance"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business unit
                  </label>
                  <input
                    type="text"
                    value={addForm.business_unit}
                    onChange={(e) => setAddForm({ ...addForm, business_unit: e.target.value })}
                    placeholder="Retail Banking"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addBusy}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {addBusy ? 'Saving…' : 'Save participant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Participant Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Edit participant profile
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editErr && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {editErr}
              </div>
            )}

            <form onSubmit={handleEditParticipant} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email address (read-only)
                </label>
                <input
                  type="email"
                  readOnly
                  disabled
                  value={editTarget.email || 'Not linked yet'}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 cursor-not-allowed"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Email stays fixed to preserve identity and audit history.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Employee number (External ID) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={editForm.external_id}
                  onChange={(e) => setEditForm({ ...editForm, external_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username (Display alias)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={editForm.display_alias}
                    onChange={(e) => setEditForm({ ...editForm, display_alias: e.target.value })}
                    placeholder="Ada"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    maxLength={150}
                    value={editForm.full_name}
                    onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                    placeholder="Ada Lovelace"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={editForm.department}
                    onChange={(e) => setEditForm({ ...editForm, department: e.target.value })}
                    placeholder="Finance"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business unit
                  </label>
                  <input
                    type="text"
                    value={editForm.business_unit}
                    onChange={(e) => setEditForm({ ...editForm, business_unit: e.target.value })}
                    placeholder="Retail Banking"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editBusy}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {editBusy ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {showCsv && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Import participants from CSV
              </h3>
              <button
                type="button"
                onClick={() => setShowCsv(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
              <span>Required column: external_id. Optional: full_name, display_alias, email, department, business_unit, status.</span>
              <button
                type="button"
                onClick={() =>
                  apiDownloadFile('/api/operator/participants/csv-template', 'baitquest-participants-template.csv')
                }
                className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium hover:underline whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Template
              </button>
            </div>

            <form onSubmit={handleCsvImport} className="space-y-4">
              <div>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileUpload}
                  className="block w-full text-xs text-slate-600 dark:text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 dark:file:border-slate-700 file:bg-slate-50 dark:file:bg-slate-800 file:text-slate-700 dark:file:text-slate-200"
                />
              </div>

              <textarea
                rows={6}
                required
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'external_id,full_name,display_alias,department,business_unit\nEMP-1001,Ada Lovelace,Ada,Engineering,Core'}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />

              <div className="flex items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={csvMode === 'skip_existing'}
                    onChange={() => setCsvMode('skip_existing')}
                  />
                  Skip existing IDs (recommended)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={csvMode === 'strict'}
                    onChange={() => setCsvMode('strict')}
                  />
                  Reject entire file on duplicate
                </label>
              </div>

              {csvResult && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    csvResult.errors.length > 0
                      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {csvResult.errors.length === 0 ? (
                    <div className="font-medium tabular-nums">
                      Imported {csvResult.created} participant{csvResult.created === 1 ? '' : 's'}
                      {csvResult.skipped > 0 ? ` (${csvResult.skipped} skipped as existing)` : ''}.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="font-medium">Validation errors — no rows imported:</div>
                      <ul className="list-disc pl-4 space-y-0.5 max-h-32 overflow-y-auto">
                        {csvResult.errors.map((err, i) => (
                          <li key={i}>
                            Row {err.row}
                            {err.external_id ? ` (${err.external_id})` : ''}: {err.error}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowCsv(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={csvBusy || !csvText.trim()}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {csvBusy ? 'Importing…' : 'Run Import'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Participant Invite Link Modal */}
      {inviteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {inviteTarget.claimed || (inviteTarget.total_invite_count || 0) > 0
                  ? 'Regenerate single-use invite link'
                  : 'Create single-use invitation link'}
              </h3>
              <button
                type="button"
                onClick={() => setInviteTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400">
              For{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {inviteTarget.full_name || inviteTarget.display_alias || inviteTarget.external_id}
              </span>{' '}
              · {inviteTarget.external_id}
              {inviteTarget.claimed ? ' · Existing user (progress & XP preserved)' : ''}
            </div>

            {inviteErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {inviteErr}
              </div>
            )}

            {!generatedInviteUrl ? (
              <form onSubmit={handleGenerateInvite} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Bind to work email (recommended — prevents forwarding)
                  </label>
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="employee@company.com"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Stored only as a one-way cryptographic hash. Generating a fresh link revokes any prior unused link and lets existing users link Google Sign-In without losing progress.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Link expiry
                  </label>
                  <select
                    value={inviteTtlDays}
                    onChange={(e) => setInviteTtlDays(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value={7}>7 days</option>
                    <option value={14}>14 days (default)</option>
                    <option value={30}>30 days</option>
                  </select>
                </div>

                <div className="flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInviteTarget(null)}
                    className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={inviteBusy}
                    className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {inviteBusy
                      ? 'Generating…'
                      : inviteTarget.claimed || (inviteTarget.total_invite_count || 0) > 0
                      ? 'Regenerate link'
                      : 'Generate link'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                {generatedInviteMeta && (
                  <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    {generatedInviteMeta.regenerated
                      ? `Fresh invite generated${
                          generatedInviteMeta.revoked_previous > 0
                            ? ` (${generatedInviteMeta.revoked_previous} previous unused link revoked)`
                            : ''
                        }.`
                      : 'Single-use invitation link ready.'}
                  </div>
                )}
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs break-all text-slate-800 dark:text-slate-200 select-all">
                  {generatedInviteUrl}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Copy and send this private link via your internal messaging or email channel. It
                  expires in {inviteTtlDays} days and works once.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <button
                    type="button"
                    disabled={inviteBusy}
                    onClick={() => issueInviteLink(inviteTarget, inviteEmail, inviteTtlDays)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {inviteBusy ? 'Regenerating…' : 'Regenerate'}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={copyInviteUrl}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800"
                    >
                      {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copiedLink ? 'Copied' : 'Copy link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInviteTarget(null)}
                      className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Confirm Delete Participant Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Delete participant permanently?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-2 leading-relaxed">
              <p>
                You are about to permanently delete{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {deleteTarget.full_name || deleteTarget.display_alias || deleteTarget.external_id}
                </span>{' '}
                (<span className="font-mono">{deleteTarget.external_id}</span>).
              </p>
              <p>
                This removes their roster profile, linked Google sign-in, invitations, campaign assignments, mission attempts, XP, and badges. This cannot be undone.
              </p>
              {deleteTarget.status === 'active' && (
                <p className="text-slate-500 dark:text-slate-400">
                  Want to revoke access while keeping historical completion records? Choose{' '}
                  <span className="font-medium text-slate-800 dark:text-slate-200">Deactivate instead</span>.
                </p>
              )}
            </div>

            {deleteErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {deleteErr}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              {deleteTarget.status === 'active' && (
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={async () => {
                    const target = deleteTarget;
                    setDeleteTarget(null);
                    await handleStatusChange(target, 'inactive');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70"
                >
                  <UserX className="w-3.5 h-3.5" />
                  Deactivate instead
                </button>
              )}
              <button
                type="button"
                disabled={deleteBusy}
                onClick={handleDeleteParticipant}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleteBusy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
