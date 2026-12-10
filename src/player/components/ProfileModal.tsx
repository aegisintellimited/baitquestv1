import React, { useEffect, useState } from 'react';
import { X, AlertCircle, Lock } from 'lucide-react';
import { playerRequest } from '../api';
import type { PlayerParticipant } from '../types';

interface ProfileModalProps {
  open: boolean;
  participant: PlayerParticipant | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function ProfileModal({ open, participant, onClose, onSaved }: ProfileModalProps) {
  const [displayAlias, setDisplayAlias] = useState('');
  const [externalId, setExternalId] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && participant) {
      setDisplayAlias(participant.display_alias || '');
      setExternalId(participant.external_id || '');
      setFullName(participant.full_name || '');
      setError(null);
    }
  }, [open, participant]);

  if (!open || !participant) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedAlias = displayAlias.trim();
    const trimmedExt = externalId.trim();
    if (!trimmedAlias) {
      setError('Username is required.');
      return;
    }
    if (!trimmedExt) {
      setError('Employee number is required.');
      return;
    }

    setBusy(true);
    try {
      await playerRequest<{ participant: PlayerParticipant }>('/api/player/profile', {
        method: 'PATCH',
        body: {
          display_alias: trimmedAlias,
          external_id: trimmedExt,
          full_name: fullName.trim() || null,
        },
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="profile-modal-title"
              className="text-lg font-bold text-slate-900 dark:text-slate-50"
            >
              Edit Profile
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Update your username or employee number. Email stays fixed.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="player-profile-email"
              className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              <span>Email address</span>
              <span className="inline-flex items-center gap-1 font-normal text-slate-400">
                <Lock className="w-3 h-3" />
                Read-only
              </span>
            </label>
            <input
              id="player-profile-email"
              type="email"
              readOnly
              disabled
              value={participant.email || 'Not linked'}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 cursor-not-allowed"
            />
          </div>

          <div>
            <label
              htmlFor="player-profile-username"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Username *
            </label>
            <input
              id="player-profile-username"
              type="text"
              required
              maxLength={100}
              value={displayAlias}
              onChange={(e) => setDisplayAlias(e.target.value)}
              placeholder="e.g. Ada"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Shown in your header menu and across the team leaderboard.
            </p>
          </div>

          <div>
            <label
              htmlFor="player-profile-employee-id"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Employee number *
            </label>
            <input
              id="player-profile-employee-id"
              type="text"
              required
              maxLength={100}
              value={externalId}
              onChange={(e) => setExternalId(e.target.value)}
              placeholder="e.g. EMP-1001"
              className="w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div>
            <label
              htmlFor="player-profile-fullname"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Full name
            </label>
            <input
              id="player-profile-fullname"
              type="text"
              maxLength={150}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Optional"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {participant.department && (
            <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
              Department: <span className="font-medium text-slate-700 dark:text-slate-300">{participant.department}</span>
              {participant.business_unit ? ` · ${participant.business_unit}` : ''}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
