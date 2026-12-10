import React from 'react';
import { Award, CheckCircle2, RotateCcw, Trophy, ArrowLeft, Clock } from 'lucide-react';
import type { AttemptDetail, BadgeUnlock, XpAward } from '../types';

interface CompletionViewProps {
  attempt: AttemptDetail;
  earnedXp: XpAward[];
  unlockedBadges: BadgeUnlock[];
  authenticated: boolean;
  onReturnMissions: () => void;
  onViewLeaderboard: () => void;
  onReplayPractice: (missionId: string) => void;
}

export function CompletionView({
  attempt,
  earnedXp,
  unlockedBadges,
  authenticated,
  onReturnMissions,
  onViewLeaderboard,
  onReplayPractice,
}: CompletionViewProps) {
  const terminalScene = (attempt.mission.scenes || []).find((s) => s.type === 'terminal');
  const totalXpGained = earnedXp.reduce((sum, x) => sum + x.xp_delta, 0);
  const scorePct = Math.round(attempt.normalized_score);
  const timedOut = Boolean(attempt.timed_out);

  const scoreVerdict = timedOut
    ? 'Automatically graded when the mission timer reached 00:00'
    : scorePct >= 80
    ? 'Strong security instincts'
    : scorePct >= 50
    ? 'Solid progress — review the takeaways below'
    : 'Good learning run — replay in Practice to reinforce';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 pb-6 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-2">
            <p className="text-xs font-semibold bq-accent-text">
              {attempt.mode === 'practice'
                ? timedOut
                  ? 'Practice Run · Time Expired · Auto-Graded'
                  : 'Practice Run Complete · Official stats unchanged'
                : timedOut
                ? 'Official Mission · Time Expired · Auto-Graded'
                : 'Official Mission Complete'}
            </p>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-50">
              {timedOut
                ? 'Time Expired — Auto-Graded'
                : terminalScene?.title || 'Mission Complete'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {timedOut
                ? `The mission countdown for "${attempt.mission.title}" reached 00:00 before all decisions were submitted. Any tasks you submitted in time kept their earned score, and unsubmitted tasks received 0 pts.`
                : terminalScene?.body ||
                  `You completed "${attempt.mission.title}". Review the key lessons below.`}
            </p>
          </div>

          <div className="shrink-0 text-left sm:text-right">
            <div className="text-4xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {scorePct}%
            </div>
            <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
              {Math.round(attempt.raw_score)} / {attempt.max_raw_score} raw pts
            </p>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1">
              {scoreVerdict}
            </p>
          </div>
        </div>

        {timedOut && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Your official grade for this mission is final. You can use{' '}
              <strong className="font-semibold">Replay in Practice</strong> below to walk through all remaining tasks without affecting official stats.
            </span>
          </div>
        )}

        {/* Official XP & Unlocked Badges (when awarded) */}
        {(totalXpGained > 0 || unlockedBadges.length > 0) && (
          <div className="rounded-xl bq-accent-surface border p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Award className="w-4 h-4 shrink-0" />
                <span>Season Rewards Earned</span>
              </div>
              {totalXpGained > 0 && (
                <span className="font-mono font-bold text-sm tabular-nums">
                  +{totalXpGained} XP
                </span>
              )}
            </div>

            {earnedXp.length > 0 && (
              <ul className="space-y-1 text-xs">
                {earnedXp.map((x) => (
                  <li key={x.event_key} className="flex items-center justify-between gap-3">
                    <span>{x.reason}</span>
                    <span className="font-mono font-semibold tabular-nums">+{x.xp_delta} XP</span>
                  </li>
                ))}
              </ul>
            )}

            {unlockedBadges.length > 0 && (
              <div className="pt-2 border-t border-current/15 space-y-1">
                <p className="text-xs font-semibold">New badges unlocked:</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
                  {unlockedBadges.map((b) => (
                    <span key={b.badge_id} className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {b.name}
                      {b.xp_awarded > 0 ? ` (+${b.xp_awarded} XP)` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Key Learning Objectives */}
        {attempt.mission.learning_objectives && attempt.mission.learning_objectives.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Key Learning Takeaways
            </h2>
            <ul className="space-y-2">
              {attempt.mission.learning_objectives.map((obj, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300"
                >
                  <CheckCircle2 className="w-4 h-4 bq-accent-text shrink-0 mt-0.5" />
                  <span>{obj}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Decision Review */}
        {Object.keys(attempt.submissions).length > 0 && (
          <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Decision Feedback Summary
            </h2>
            <div className="space-y-2.5">
              {Object.values(attempt.submissions).map((sub) => (
                <div
                  key={sub.interaction_id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="capitalize text-slate-700 dark:text-slate-300">
                      {sub.response?.timed_out
                        ? 'Timed out (auto-graded)'
                        : sub.outcome === 'correct'
                        ? 'Correct'
                        : sub.outcome === 'partial'
                        ? 'Partially correct'
                        : 'Needs review'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      +{sub.score_awarded} / {sub.max_points} pts
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {sub.feedback}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onReturnMissions}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bq-btn-primary cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Missions</span>
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            {authenticated && (
              <button
                type="button"
                onClick={onViewLeaderboard}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Trophy className="w-4 h-4" />
                <span>Leaderboard</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onReplayPractice(attempt.mission_id)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Replay in Practice</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
