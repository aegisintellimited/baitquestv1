import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api';
import type { OverviewData, PublicMission } from '../types';

interface OverviewViewProps {
  onNavigate: (tab: 'overview' | 'people' | 'campaigns' | 'settings', subTab?: string) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({ onNavigate }) => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [missions, setMissions] = useState<PublicMission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [ov, ms] = await Promise.all([
        apiRequest<OverviewData>('/api/operator/overview'),
        apiRequest<{ missions: PublicMission[] }>('/api/operator/missions'),
      ]);
      setData(ov);
      setMissions(ms.missions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
        {error || 'Unable to load dashboard overview.'}
      </div>
    );
  }

  const checklistItems = [
    {
      done: data.checklist.organisation_configured,
      title: 'Configure your organisation profile',
      desc: 'Set your organisation name, timezone, and allowed email domains.',
      actionLabel: 'Open Settings',
      onClick: () => onNavigate('settings', 'organisation'),
    },
    {
      done: data.checklist.participants_enrolled,
      title: 'Add or import your participant roster',
      desc: 'Upload a CSV roster or add employees individually, then share invitation links.',
      actionLabel: 'Manage People',
      onClick: () => onNavigate('people'),
    },
    {
      done: data.checklist.campaign_launched,
      title: 'Launch your first awareness campaign',
      desc: 'Select from your discovered missions and assign them to enrolled participants.',
      actionLabel: 'Create Campaign',
      onClick: () => onNavigate('campaigns'),
    },
    {
      done: data.checklist.backup_verified,
      title: 'Verify an online SQLite backup',
      desc: 'Take a non-blocking snapshot before running live pilot campaigns.',
      actionLabel: 'Run Backup',
      onClick: () => onNavigate('settings', 'compliance'),
    },
  ];

  const allChecklistDone = checklistItems.every((i) => i.done);

  return (
    <div className="space-y-8">
      {/* 4-column flat KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active participants
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {data.kpis.active_participants}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.kpis.total_participants} total on roster
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active campaigns
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {data.kpis.active_campaigns}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.kpis.total_campaigns} total configured
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Official completion rate
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {data.kpis.completion_rate}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across official attempts
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Average mission score
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {data.kpis.avg_score !== null ? `${data.kpis.avg_score} / 100` : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.kpis.active_admins} verified admin{data.kpis.active_admins === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Pilot launch checklist */}
      {!allChecklistDone && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Pilot launch checklist
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Complete these steps to run your first controlled security awareness campaign.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums">
              {checklistItems.filter((i) => i.done).length} / {checklistItems.length} complete
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {checklistItems.map((item) => (
              <div
                key={item.title}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  {item.done ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div
                      className={`text-sm font-medium ${
                        item.done
                          ? 'text-slate-500 dark:text-slate-400 line-through'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </div>
                {!item.done && (
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {item.actionLabel}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Auto-discovered mission catalogue */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Discovered mission library
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Loaded dynamically from your missions directory without restarting the server.
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Mission</th>
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4 text-right">Est. time</th>
                <th className="py-3 px-6 text-right">Version</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {missions.map((m) => (
                <tr
                  key={m.id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <td className="py-3.5 px-6">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{m.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {m.description}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                    {m.id}
                  </td>
                  <td className="py-3.5 px-4 text-right text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    {m.estimated_minutes} min
                  </td>
                  <td className="py-3.5 px-6 text-right font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    {m.version}
                  </td>
                </tr>
              ))}
              {missions.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No mission packages found in your configured missions directory.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
