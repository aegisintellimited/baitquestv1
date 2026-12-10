import React from 'react';
import { Award, Lock, CheckCircle2, ArrowRight } from 'lucide-react';
import type { PlayerMeResponse, PublicMission } from '../types';

interface ProgressViewProps {
  me: PlayerMeResponse | null;
  missions: PublicMission[];
  onOpenSignIn: () => void;
}

const LEVEL_TIERS = [
  { level: 1, name: 'Rookie', minXp: 0 },
  { level: 2, name: 'Scout', minXp: 200 },
  { level: 3, name: 'Defender', minXp: 500 },
  { level: 4, name: 'Guardian', minXp: 1000 },
  { level: 5, name: 'Sentinel', minXp: 2000 },
  { level: 6, name: 'Champion', minXp: 3500 },
  { level: 7, name: 'Legend', minXp: 6000 },
];

function formatShortDate(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ProgressView({ me, missions, onOpenSignIn }: ProgressViewProps) {
  if (!me?.authenticated || !me.progression) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-4">
        <Award className="w-8 h-8 text-slate-400 mx-auto" />
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
          Track your XP, levels, and badges
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Sign in with your organisation account or invitation link to build your verified security awareness profile across the season.
        </p>
        <button
          type="button"
          onClick={onOpenSignIn}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bq-btn-primary cursor-pointer"
        >
          <span>Sign in to view progress</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const { level, badges, recent_xp } = me.progression;
  const missionTitleById = new Map(missions.map((m) => [m.id, m.title]));
  const officialAttempts = (me.attempts || []).filter((a) => a.mode === 'official');

  return (
    <div className="space-y-10">
      {/* Header & Level Progress */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Level {level.level} of 7 · Official XP Progression
            </p>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-50">
              {level.name}
            </h1>
          </div>
          <div className="text-left sm:text-right">
            <div className="text-2xl font-bold font-mono tabular-nums bq-accent-text">
              {level.total_xp} XP
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {level.nextXp
                ? `${level.xp_to_next} XP needed for Level ${level.level + 1}`
                : 'Maximum tier achieved'}
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bq-accent-bg transition-all duration-300"
              style={{ width: `${level.progress_pct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2">
            {LEVEL_TIERS.map((tier) => {
              const reached = level.total_xp >= tier.minXp;
              const isCurrent = tier.level === level.level;
              return (
                <div
                  key={tier.level}
                  className={`rounded-xl p-3 border text-left ${
                    isCurrent
                      ? 'bq-accent-surface font-semibold'
                      : reached
                      ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      : 'bg-transparent border-slate-100 dark:border-slate-800/80 text-slate-400 dark:text-slate-600'
                  }`}
                >
                  <div className="text-xs font-mono tabular-nums">Lv {tier.level}</div>
                  <div className="text-sm font-semibold mt-0.5 truncate">{tier.name}</div>
                  <div className="text-[11px] font-mono tabular-nums opacity-75">
                    {tier.minXp} XP
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Trophy Shelf — 7 Badges */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50">
            Badges &amp; Milestones
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Earned strictly from verified official missions—practice replays never award official XP or badges.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {badges.map((badge) => (
            <div
              key={badge.id}
              className={`rounded-2xl p-5 border flex flex-col justify-between gap-4 ${
                badge.unlocked
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                  : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-800/70 opacity-75'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-500 dark:text-slate-400 capitalize">
                    {badge.category}
                    {badge.xpBonus > 0 ? ` · +${badge.xpBonus} XP bonus` : ''}
                  </span>
                  {badge.unlocked ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Earned
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Lock className="w-3.5 h-3.5" />
                      Locked
                    </span>
                  )}
                </div>

                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {badge.name}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {badge.description}
                </p>
              </div>

              {badge.unlocked && badge.awarded_at && (
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-100 dark:border-slate-800">
                  Unlocked {formatShortDate(badge.awarded_at)}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Official Attempts + XP Ledger Split */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Official Attempts */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Official Attempt History
            </h2>
          </div>
          {officialAttempts.length === 0 ? (
            <p className="p-6 text-sm text-slate-500 dark:text-slate-400">
              No official attempts recorded yet. Start a mission from Mission Control to earn your first score.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Mission</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Score</th>
                    <th className="py-3 px-6 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {officialAttempts.map((att) => (
                    <tr key={att.attempt_id}>
                      <td className="py-3.5 px-6 font-medium text-slate-900 dark:text-slate-100">
                        {missionTitleById.get(att.mission_id) || att.mission_id}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 capitalize">
                        {att.timed_out ? 'Auto-graded (time expired)' : att.status}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {Math.round(att.normalized_score)}%
                      </td>
                      <td className="py-3.5 px-6 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatShortDate(att.completed_at || att.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent XP Ledger */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Recent XP Ledger
            </h2>
          </div>
          {recent_xp.length === 0 ? (
            <p className="p-6 text-sm text-slate-500 dark:text-slate-400">
              Your XP activity will appear here as you participate in and complete official missions.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {recent_xp.map((entry) => (
                <li
                  key={entry.entry_id}
                  className="px-6 py-3.5 flex items-center justify-between gap-4 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {entry.reason}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatShortDate(entry.created_at)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums bq-accent-text whitespace-nowrap shrink-0">
                    +{entry.xp_delta} XP
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
