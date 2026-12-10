import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, ChevronDown, AlertCircle, X, Shield, UserCog } from 'lucide-react';
import { playerRequest, setPlayerToken, PlayerApiError } from './api';
import { SignInModal } from './components/SignInModal';
import { ProfileModal } from './components/ProfileModal';
import { MissionControlView } from './components/MissionControlView';
import { ProgressView } from './components/ProgressView';
import { LeaderboardView } from './components/LeaderboardView';
import { PracticeVaultView } from './components/PracticeVaultView';
import { GameplayView } from './components/GameplayView';
import { CompletionView } from './components/CompletionView';
import type {
  AttemptDetail,
  BadgeUnlock,
  LeaderboardResponse,
  PlayerMeResponse,
  PlayerTab,
  PresentationMode,
  PublicMission,
  XpAward,
} from './types';

function readStoredPresentation(): PresentationMode {
  const val = localStorage.getItem('bq_player_presentation');
  if (val === 'friendly' || val === 'corporate' || val === 'game') return val;
  return 'game';
}

function readStoredDark(): boolean {
  const val = localStorage.getItem('bq_player_dark');
  if (val === 'true') return true;
  if (val === 'false') return false;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
}

export function App() {
  const [tab, setTab] = useState<PlayerTab>('missions');
  const [presentation, setPresentation] = useState<PresentationMode>(readStoredPresentation);
  const [dark, setDark] = useState<boolean>(readStoredDark);

  const [me, setMe] = useState<PlayerMeResponse | null>(null);
  const [missions, setMissions] = useState<PublicMission[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  // Active gameplay / completion state
  const [activeAttempt, setActiveAttempt] = useState<AttemptDetail | null>(null);
  const [completedState, setCompletedState] = useState<{
    attempt: AttemptDetail;
    earnedXp: XpAward[];
    unlockedBadges: BadgeUnlock[];
  } | null>(null);
  const [startingMissionId, setStartingMissionId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Sign-in modal, profile modal & profile menu
  const [signInOpen, setSignInOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [urlInviteToken, setUrlInviteToken] = useState<string | null>(null);
  const [urlOidcError, setUrlOidcError] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Apply theme & dark mode attributes on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.setAttribute('data-presentation', presentation);
    localStorage.setItem('bq_player_dark', String(dark));
    localStorage.setItem('bq_player_presentation', presentation);
  }, [dark, presentation]);

  // Close profile dropdown on outside click
  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Inspect ?invite= and ?auth_error= / ?oidc_error= query parameters on first load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('invite');
    const oidcErr = params.get('auth_error') || params.get('oidc_error');
    if (invite) {
      setUrlInviteToken(invite);
      setSignInOpen(true);
    } else if (oidcErr) {
      setUrlOidcError(oidcErr);
      setSignInOpen(true);
      window.history.replaceState({}, '', '/player/');
    }
  }, []);

  const loadLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    try {
      const lb = await playerRequest<LeaderboardResponse>('/api/player/leaderboard');
      setLeaderboard(lb);
    } catch {
      // Non-fatal
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const refreshPlayerData = useCallback(async () => {
    try {
      const [meRes, missionsRes, lbRes] = await Promise.all([
        playerRequest<PlayerMeResponse>('/api/player/me'),
        playerRequest<{ missions: PublicMission[] }>('/api/missions'),
        playerRequest<LeaderboardResponse>('/api/player/leaderboard').catch(() => null),
      ]);
      setMe(meRes);
      setMissions(missionsRes.missions || []);
      if (lbRes) setLeaderboard(lbRes);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load player data.');
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    refreshPlayerData();
  }, [refreshPlayerData]);

  async function handleStartMission(
    missionId: string,
    mode: 'official' | 'practice' = 'official',
    campaignId: string | null = null
  ) {
    setBannerError(null);
    setStartingMissionId(missionId);
    try {
      const attempt = await playerRequest<AttemptDetail>(
        `/api/missions/${encodeURIComponent(missionId)}/attempts`,
        {
          method: 'POST',
          body: {
            mode,
            campaign_id: campaignId || undefined,
          },
        }
      );
      setCompletedState(null);
      setActiveAttempt(attempt);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof PlayerApiError && err.data?.code === 'OFFICIAL_ALREADY_COMPLETED') {
        const wasTimedOut = Boolean(err.data?.timed_out);
        setBannerError(
          wasTimedOut
            ? 'Your official attempt timed out and was automatically graded. Use Practice Replay to play again.'
            : 'You already completed your official attempt for this mission. Use Practice Replay to play again.'
        );
      } else {
        setBannerError(err instanceof Error ? err.message : 'Could not start mission.');
      }
    } finally {
      setStartingMissionId(null);
    }
  }

  async function handleMissionCompleted(
    completedAttempt: AttemptDetail,
    earnedXp: XpAward[],
    unlockedBadges: BadgeUnlock[]
  ) {
    setActiveAttempt(null);
    setCompletedState({ attempt: completedAttempt, earnedXp, unlockedBadges });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await refreshPlayerData();
  }

  async function handleSignOut() {
    setProfileMenuOpen(false);
    try {
      await playerRequest('/api/player/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setPlayerToken(null);
    setActiveAttempt(null);
    setCompletedState(null);
    await refreshPlayerData();
  }

  const authenticated = Boolean(me?.authenticated && me.participant);
  const displayName =
    me?.participant?.display_alias ||
    me?.participant?.full_name ||
    me?.participant?.external_id ||
    'Account';

  const currentRankEntry =
    authenticated && leaderboard
      ? leaderboard.entries.find((e) => e.participant_id === me?.participant?.participant_id) || null
      : null;

  const navItems: Array<[PlayerTab, string]> = [
    ['missions', 'Missions'],
    ['progress', 'Progress'],
    ['leaderboard', 'Leaderboard'],
    ['practice', 'Practice'],
  ];

  const isPlayingOrDebrief = Boolean(activeAttempt || completedState);

  return (
    <div className="min-h-screen flex flex-col text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveAttempt(null);
              setCompletedState(null);
              setTab('missions');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            BaitQuest
          </button>

          {/* Zone 2: 4 clean single-line text navigation links */}
          <nav
            className="hidden md:flex items-center gap-7 text-sm font-medium"
            aria-label="Primary navigation"
          >
            {navItems.map(([key, label]) => {
              const active = !isPlayingOrDebrief && tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveAttempt(null);
                    setCompletedState(null);
                    setTab(key);
                    if (key === 'leaderboard') loadLeaderboard();
                  }}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    active
                      ? 'border-current bq-accent-text font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {!authenticated ? (
              <button
                type="button"
                onClick={() => {
                  setUrlOidcError(null);
                  setSignInOpen(true);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bq-btn-primary whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign in
              </button>
            ) : (
              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((o) => !o)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[200px]"
                >
                  <span className="truncate">{displayName}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg p-2 z-40">
                    <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {displayName}
                      </p>
                      {me?.participant?.email && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {me.participant.email}
                        </p>
                      )}
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        Lv {me?.progression?.level.level || 1} {me?.progression?.level.name || 'Rookie'} ·{' '}
                        {me?.progression?.level.total_xp || 0} XP
                        {me?.participant?.external_id ? ` · ${me.participant.external_id}` : ''}
                      </p>
                    </div>
                    <div className="pt-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setProfileOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <UserCog className="w-3.5 h-3.5 text-slate-400" />
                        <span>Edit profile</span>
                      </button>
                      <a
                        href="/admin/"
                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Shield className="w-3.5 h-3.5 text-slate-400" />
                        <span>Admin Console</span>
                      </a>
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Mobile compact nav row (only on <md screens) */}
        <nav
          className="md:hidden flex items-center justify-around border-t border-slate-100 dark:border-slate-800 px-2 py-1.5 text-xs font-medium"
          aria-label="Mobile navigation"
        >
          {navItems.map(([key, label]) => {
            const active = !isPlayingOrDebrief && tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setActiveAttempt(null);
                  setCompletedState(null);
                  setTab(key);
                  if (key === 'leaderboard') loadLeaderboard();
                }}
                className={`px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bq-accent-text font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {bannerError && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="p-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {loadingInitial ? (
          <div className="py-20 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading BaitQuest...
          </div>
        ) : activeAttempt ? (
          <GameplayView
            initialAttempt={activeAttempt}
            onExit={() => {
              setActiveAttempt(null);
              refreshPlayerData();
            }}
            onComplete={handleMissionCompleted}
          />
        ) : completedState ? (
          <CompletionView
            attempt={completedState.attempt}
            earnedXp={completedState.earnedXp}
            unlockedBadges={completedState.unlockedBadges}
            authenticated={authenticated}
            onReturnMissions={() => {
              setCompletedState(null);
              setTab('missions');
            }}
            onViewLeaderboard={() => {
              setCompletedState(null);
              setTab('leaderboard');
              loadLeaderboard();
            }}
            onReplayPractice={(mId) => handleStartMission(mId, 'practice')}
          />
        ) : tab === 'missions' ? (
          <MissionControlView
            me={me}
            missions={missions}
            leaderboardRank={currentRankEntry}
            presentation={presentation}
            onChangePresentation={setPresentation}
            dark={dark}
            onToggleDark={() => setDark((d) => !d)}
            startingMissionId={startingMissionId}
            onStartMission={handleStartMission}
            onOpenSignIn={() => {
              setUrlOidcError(null);
              setSignInOpen(true);
            }}
            onNavigateTab={(next) => {
              setTab(next);
              if (next === 'leaderboard') loadLeaderboard();
            }}
          />
        ) : tab === 'progress' ? (
          <ProgressView
            me={me}
            missions={missions}
            onOpenSignIn={() => setSignInOpen(true)}
          />
        ) : tab === 'leaderboard' ? (
          <LeaderboardView
            data={leaderboard}
            loading={leaderboardLoading}
            onRefresh={loadLeaderboard}
          />
        ) : (
          <PracticeVaultView
            missions={missions}
            startingMissionId={startingMissionId}
            onStartPractice={(mId) => handleStartMission(mId, 'practice')}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {me?.organisation?.name
              ? `${me.organisation.name} · Security Awareness Training`
              : 'BaitQuest Security & Privacy Awareness'}
          </span>
          <a
            href="/admin/"
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            Admin Console
          </a>
        </div>
      </footer>

      <SignInModal
        open={signInOpen}
        onClose={() => setSignInOpen(false)}
        googleOidcEnabled={Boolean(me?.google_oidc_enabled)}
        organisationName={me?.organisation?.name || null}
        initialInviteToken={urlInviteToken}
        initialError={urlOidcError}
        onSignedIn={refreshPlayerData}
      />

      <ProfileModal
        open={profileOpen}
        participant={me?.participant || null}
        onClose={() => setProfileOpen(false)}
        onSaved={refreshPlayerData}
      />
    </div>
  );
}
