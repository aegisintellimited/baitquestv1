import React from 'react';
import { Trophy, RefreshCw } from 'lucide-react';
import type { LeaderboardResponse } from '../types';

interface LeaderboardViewProps {
  data: LeaderboardResponse | null;
  loading: boolean;
  onRefresh: () => void;
}

export function LeaderboardView({ data, loading, onRefresh }: LeaderboardViewProps) {
  const entries = data?.entries || [];
  const currentId = data?.current_participant_id || null;

  return (
    <div className="space-y-8">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Annual Season Leaderboard
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Learning-first standings reward consistent weekly participation first, then mission completions, then average official score. Equal records share the same rank.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </section>

      {/* Ranking Priority Strip */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          ['1st priority', 'Official Participation', 'Missions started with at least one scored decision'],
          ['2nd priority', 'Official Completions', 'Total official missions completed this season'],
          ['3rd priority', 'Average Score', 'Mean normalized score (0–100%) on completed runs'],
        ].map(([order, title, desc]) => (
          <div
            key={order}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-1"
          >
            <p className="text-xs font-medium bq-accent-text">{order}</p>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{desc}</p>
          </div>
        ))}
      </section>

      {/* Standings Table */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading standings...
          </div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trophy className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No active participants ranked yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Once participants join and complete official missions, standings will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3.5 px-6 w-20">Rank</th>
                  <th className="py-3.5 px-4">Participant</th>
                  <th className="py-3.5 px-4">Department</th>
                  <th className="py-3.5 px-4 text-right">Participated</th>
                  <th className="py-3.5 px-4 text-right">Completed</th>
                  <th className="py-3.5 px-6 text-right">Avg Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {entries.map((entry) => {
                  const isSelf = currentId !== null && entry.participant_id === currentId;
                  return (
                    <tr
                      key={entry.participant_id}
                      className={
                        isSelf
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors'
                      }
                    >
                      <td className="py-4 px-6 font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        #{entry.rank}
                      </td>
                      <td className="py-4 px-4 text-slate-900 dark:text-slate-100">
                        <span>{entry.display_name}</span>
                        {isSelf && (
                          <span className="ml-2 text-xs font-semibold bq-accent-text">(You)</span>
                        )}
                      </td>
                      <td className="py-4 px-4 text-slate-600 dark:text-slate-400">
                        {entry.department || '—'}
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {entry.participation_count}
                      </td>
                      <td className="py-4 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {entry.completion_count}
                      </td>
                      <td className="py-4 px-6 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {entry.avg_score !== null ? `${entry.avg_score}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
