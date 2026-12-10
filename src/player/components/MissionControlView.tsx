import React from 'react';
import {
  Play,
  RotateCcw,
  CheckCircle2,
  ArrowRight,
  Clock,
  Lock,
  CalendarClock,
  ShieldAlert,
  Award,
  Trophy,
  Sun,
  Moon,
} from 'lucide-react';
import type {
  PlayerMeResponse,
  PublicMission,
  PresentationMode,
  LeaderboardEntry,
} from '../types';

interface MissionControlViewProps {
  me: PlayerMeResponse | null;
  missions: PublicMission[];
  leaderboardRank: LeaderboardEntry | null;
  presentation: PresentationMode;
  onChangePresentation: (mode: PresentationMode) => void;
  dark: boolean;
  onToggleDark: () => void;
  startingMissionId: string | null;
  onStartMission: (missionId: string, mode: 'official' | 'practice', campaignId?: string | null) => void;
  onOpenSignIn: () => void;
  onNavigateTab: (tab: 'progress' | 'leaderboard' | 'practice') => void;
}

const FREQUENCY_LABELS: Record<string, string> = {
  hourly: 'Hourly (1 per hour)',
  daily: 'Daily (1 per day)',
  weekly: 'Weekly (1 per week)',
  monthly: 'Monthly (1 per month)',
  quarterly: 'Quarterly (1 per quarter)',
  annually: 'Annually (1 per year)',
};

function formatDateInZone(iso: string | null, timeZone?: string, withTime = false) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone || undefined,
      month: 'short',
      day: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(d);
  } catch {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
}

function isFutureScheduled(asgn?: { status?: string; scheduled_release_at?: string | null }) {
  if (!asgn || asgn.status !== 'scheduled' || !asgn.scheduled_release_at) return false;
  const ts = new Date(asgn.scheduled_release_at).getTime();
  return !Number.isNaN(ts) && ts > Date.now();
}

export function MissionControlView({
  me,
  missions,
  leaderboardRank,
  presentation,
  onChangePresentation,
  dark,
  onToggleDark,
  startingMissionId,
  onStartMission,
  onOpenSignIn,
  onNavigateTab,
}: MissionControlViewProps) {
  const authenticated = Boolean(me?.authenticated && me.participant);
  const participant = me?.participant;
  const progression = me?.progression;
  const attempts = me?.attempts || [];
  const assignments = me?.assignments || [];

  // Map latest official attempt per mission
  const officialByMission = new Map<
    string,
    { status: string; normalized_score: number; attempt_id: string; timed_out?: boolean }
  >();
  for (const att of attempts) {
    if (att.mode === 'official' && !officialByMission.has(att.mission_id)) {
      officialByMission.set(att.mission_id, att);
    }
  }

  const officialCompletedCount = Array.from(officialByMission.values()).filter(
    (a) => a.status === 'completed'
  ).length;
  const badgesUnlockedCount = progression
    ? progression.badges.filter((b) => b.unlocked).length
    : 0;
  const totalBadges = progression ? progression.badges.length : 7;

  const activeAssignments = assignments.filter((a) => a.status !== 'completed');

  const greetingName =
    participant?.display_alias || participant?.full_name || participant?.external_id || null;

  const presentationHeadline =
    presentation === 'corporate'
      ? 'Security Awareness Briefings'
      : presentation === 'friendly'
      ? 'Everyday Security Scenarios'
      : 'Mission Control';

  const presentationSubtitle =
    presentation === 'corporate'
      ? 'Complete assigned interactive scenarios to build verified threat-detection and data-protection readiness.'
      : presentation === 'friendly'
      ? 'Practice spotting realistic phishing, privacy slips, and workplace traps in short 3–5 minute exercises.'
      : 'Investigate real-world evidence, make the right call under pressure, and level up your security instincts.';

  return (
    <div className="space-y-10">
      {/* Hero + Workspace Controls Row */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {me?.organisation?.name || 'BaitQuest Training'}
            {greetingName ? ` · Welcome back, ${greetingName}` : ' · Interactive Security Training'}
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            {presentationHeadline}
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            {presentationSubtitle}
          </p>
        </div>

        {/* Workspace theme & appearance controls (placed in workspace toolbar, never top bar) */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            role="group"
            aria-label="Presentation style"
          >
            {(
              [
                ['game', 'Game'],
                ['friendly', 'Friendly'],
                ['corporate', 'Corporate'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangePresentation(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  presentation === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{dark ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </section>

      {/* Signed-Out Sign-In Callout OR Signed-In 4-Column KPI Strip */}
      {!authenticated ? (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Sign in to access your assigned campaign missions
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Missions are scoped to the awareness campaigns assigned to you by your organisation. Sign in with your Google work account or private invitation link to begin.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenSignIn}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold bq-btn-primary whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2"
            >
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Level & XP */}
          <button
            type="button"
            onClick={() => onNavigateTab('progress')}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Current level</span>
              <span className="font-mono tabular-nums">
                Lv {progression?.level.level || 1}
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold text-slate-900 dark:text-slate-50">
                {progression?.level.name || 'Rookie'}
              </span>
              <span className="text-sm font-mono font-semibold bq-accent-text tabular-nums">
                {progression?.level.total_xp || 0} XP
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bq-accent-bg transition-all duration-300"
                style={{ width: `${progression?.level.progress_pct || 0}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {progression?.level.nextXp
                ? `${progression.level.xp_to_next} XP to next level`
                : 'Top level reached'}
            </p>
          </button>

          {/* Official Completions */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Official missions</span>
              <CheckCircle2 className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {officialCompletedCount}{' '}
              <span className="text-sm font-normal text-slate-400">/ {missions.length}</span>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              {activeAssignments.length > 0
                ? `${activeAssignments.length} campaign assignment${activeAssignments.length === 1 ? '' : 's'} open`
                : 'Up to date on available missions'}
            </p>
          </div>

          {/* Badges Earned */}
          <button
            type="button"
            onClick={() => onNavigateTab('progress')}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Badges earned</span>
              <Award className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {badgesUnlockedCount}{' '}
              <span className="text-sm font-normal text-slate-400">/ {totalBadges}</span>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              View trophy shelf &amp; milestones
            </p>
          </button>

          {/* Season Standing */}
          <button
            type="button"
            onClick={() => onNavigateTab('leaderboard')}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Season standing</span>
              <Trophy className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {leaderboardRank ? `#${leaderboardRank.rank}` : '—'}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {leaderboardRank?.avg_score !== null && leaderboardRank?.avg_score !== undefined
                ? `Avg score ${leaderboardRank.avg_score}% · Learning-first`
                : 'Complete a mission to rank'}
            </p>
          </button>
        </section>
      )}

      {/* Assigned Campaign Missions (when present) */}
      {authenticated && activeAssignments.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50">
                Assigned for your team
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Official campaign missions count toward your team participation and season XP.
              </p>
            </div>
            {me?.schedule_summary && (
              <div className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                <CalendarClock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  Cadence:{' '}
                  <strong className="font-semibold text-slate-900 dark:text-slate-200">
                    {FREQUENCY_LABELS[me.schedule_summary.frequency] || me.schedule_summary.frequency}
                  </strong>{' '}
                  ({me.schedule_summary.timezone})
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeAssignments.map((asgn) => {
              const mission = missions.find((m) => m.id === asgn.mission_id);
              const title = mission?.title || asgn.mission_id;
              const desc = mission?.description || 'Assigned organisation scenario.';
              const official = officialByMission.get(asgn.mission_id);
              const tz = asgn.campaign_timezone || me?.organisation?.timezone;
              const dueLabel = formatDateInZone(asgn.due_at, tz, false);
              const lockedFuture = isFutureScheduled(asgn);
              const unlockLabel = lockedFuture
                ? formatDateInZone(asgn.scheduled_release_at, tz, true)
                : null;
              const isStarting = startingMissionId === asgn.mission_id;

              return (
                <div
                  key={asgn.assignment_id}
                  className={`rounded-2xl bg-white dark:bg-slate-900 border p-6 flex flex-col justify-between gap-5 ${
                    lockedFuture
                      ? 'border-slate-200/80 dark:border-slate-800/80 opacity-85'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 flex-wrap">
                      <span className="bq-accent-text font-semibold">{asgn.campaign_name}</span>
                      {asgn.period_key && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{asgn.period_key}</span>
                        </>
                      )}
                      {dueLabel && !lockedFuture && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Due {dueLabel}</span>
                        </>
                      )}
                      {mission && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{mission.estimated_minutes} min timed</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                      {title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {desc}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {lockedFuture
                        ? `Unlocks ${unlockLabel || 'next period'}`
                        : official?.status === 'active'
                        ? 'In progress'
                        : 'Official attempt ready'}
                    </span>
                    {lockedFuture ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 whitespace-nowrap shrink-0 cursor-not-allowed"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Scheduled</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isStarting}
                        onClick={() => onStartMission(asgn.mission_id, 'official', asgn.campaign_id)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>
                          {isStarting
                            ? 'Loading...'
                            : official?.status === 'active'
                            ? 'Resume Mission'
                            : 'Start Official Mission'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Campaign Missions List (strictly scoped to assigned campaigns) */}
      {authenticated && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50">
                Your Campaign Missions
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {missions.length > 0
                  ? `${missions.length} scenario${missions.length === 1 ? '' : 's'} assigned through your organisation campaigns.`
                  : 'Missions from campaigns you are enrolled in will appear here.'}
              </p>
            </div>
          </div>

          {missions.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
              <ShieldAlert className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No campaign missions assigned yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                Once your administrator enrolls you in an active awareness campaign, your assigned scenarios will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {missions.map((mission) => {
                const official = officialByMission.get(mission.id);
                const matchingAssignments = assignments.filter((a) => a.mission_id === mission.id);
                const linkedAssignment =
                  matchingAssignments.find((a) => !isFutureScheduled(a)) || matchingAssignments[0];
                const lockedFuture =
                  matchingAssignments.length > 0 &&
                  matchingAssignments.every((a) => isFutureScheduled(a));
                const tz = linkedAssignment?.campaign_timezone || me?.organisation?.timezone;
                const unlockLabel = lockedFuture
                  ? formatDateInZone(linkedAssignment?.scheduled_release_at || null, tz, true)
                  : null;
                const isCompleted = official?.status === 'completed';
                const isActive = official?.status === 'active';
                const isStarting = startingMissionId === mission.id;

                return (
                  <article
                    key={mission.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-6 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          {linkedAssignment?.campaign_name && (
                            <>
                              <span className="bq-accent-text font-semibold truncate max-w-[180px]">
                                {linkedAssignment.campaign_name}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            {mission.estimated_minutes} min timed
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {mission.scene_count || 1} stage{(mission.scene_count || 1) === 1 ? '' : 's'}
                          </span>
                        </div>

                        {isCompleted && (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums whitespace-nowrap shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {Math.round(official.normalized_score)}%
                          </span>
                        )}
                        {isActive && (
                          <span className="font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                            In progress
                          </span>
                        )}
                        {!isCompleted && !isActive && lockedFuture && (
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                            <Lock className="w-3 h-3" />
                            Upcoming
                          </span>
                        )}
                      </div>

                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                        {mission.title}
                      </h3>

                      <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                        {mission.description}
                      </p>

                      {mission.learning_objectives.length > 0 && (
                        <ul className="pt-1 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                          {mission.learning_objectives.slice(0, 2).map((obj, idx) => (
                            <li key={idx} className="truncate">
                              — {obj}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {isCompleted
                          ? official?.timed_out
                            ? 'Auto-graded (time expired)'
                            : 'Official score recorded'
                          : lockedFuture
                          ? `Unlocks ${unlockLabel || 'next period'}`
                          : 'Official +50 XP available'}
                      </span>

                      {isCompleted ? (
                        <button
                          type="button"
                          disabled={isStarting}
                          onClick={() =>
                            onStartMission(
                              mission.id,
                              'practice',
                              linkedAssignment?.campaign_id || null
                            )
                          }
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{isStarting ? 'Loading...' : 'Practice Replay'}</span>
                        </button>
                      ) : lockedFuture ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 whitespace-nowrap shrink-0 cursor-not-allowed"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Scheduled</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isStarting}
                          onClick={() =>
                            onStartMission(
                              mission.id,
                              'official',
                              linkedAssignment?.campaign_id || null
                            )
                          }
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>
                            {isStarting
                              ? 'Loading...'
                              : isActive
                              ? 'Resume Mission'
                              : 'Start Mission'}
                          </span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
