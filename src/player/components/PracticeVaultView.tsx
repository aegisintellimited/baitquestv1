import React from 'react';
import { RotateCcw, Clock, BookOpen } from 'lucide-react';
import type { PublicMission } from '../types';

interface PracticeVaultViewProps {
  missions: PublicMission[];
  startingMissionId: string | null;
  onStartPractice: (missionId: string) => void;
}

export function PracticeVaultView({
  missions,
  startingMissionId,
  onStartPractice,
}: PracticeVaultViewProps) {
  return (
    <div className="space-y-8">
      <section className="pb-6 border-b border-slate-200 dark:border-slate-800 space-y-2 max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Practice Vault
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Replay any scenario from your assigned campaigns as many times as you like to sharpen your instincts. Practice runs are completely separate and never overwrite your official scores, XP, badges, or leaderboard rank.
        </p>
      </section>

      {missions.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <BookOpen className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            No assigned scenarios available for practice yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Sign in and wait for your administrator to enroll you in an active campaign to unlock practice replays.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {missions.map((mission) => {
            const busy = startingMissionId === mission.id;
            return (
              <article
                key={mission.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>Unlimited practice</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="w-3.5 h-3.5" />
                      {mission.estimated_minutes} min timed
                    </span>
                  </div>

                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                    {mission.title}
                  </h2>

                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {mission.description}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Does not affect official stats
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onStartPractice(mission.id)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{busy ? 'Loading...' : 'Start Practice'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
