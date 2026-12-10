import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Info,
  ZoomIn,
  ZoomOut,
  Eye,
  EyeOff,
  GripVertical,
  FileWarning,
  Check,
} from 'lucide-react';
import { playerRequest, PlayerApiError } from '../api';
import type {
  AttemptDetail,
  BadgeUnlock,
  MissionInteraction,
  MissionScene,
  SubmissionRecord,
  SubmitResponseResult,
  XpAward,
} from '../types';

interface GameplayViewProps {
  initialAttempt: AttemptDetail;
  onExit: () => void;
  onComplete: (
    completedAttempt: AttemptDetail,
    earnedXp: XpAward[],
    unlockedBadges: BadgeUnlock[]
  ) => void;
}

function computeDeadlineMs(att: AttemptDetail): number | null {
  if (!att.expires_at) return null;
  const expMs = new Date(att.expires_at).getTime();
  if (Number.isNaN(expMs)) return null;
  const srvMs = att.server_now ? new Date(att.server_now).getTime() : Date.now();
  const baseSrvMs = Number.isNaN(srvMs) ? Date.now() : srvMs;
  return Date.now() + (expMs - baseSrvMs);
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function GameplayView({ initialAttempt, onExit, onComplete }: GameplayViewProps) {
  const [attempt, setAttempt] = useState<AttemptDetail>(initialAttempt);
  const [viewingSceneId, setViewingSceneId] = useState<string>(initialAttempt.current_scene_id);
  const [zoomed, setZoomed] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [assetFailed, setAssetFailed] = useState(false);
  const [hoveredHotspot, setHoveredHotspot] = useState<string | null>(null);

  // Per-interaction draft answers
  const [selectedHotspots, setSelectedHotspots] = useState<Record<string, string[]>>({});
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [dndMaps, setDndMaps] = useState<Record<string, Record<string, string>>>({});
  const [draggingItem, setDraggingItem] = useState<{ interactionId: string; itemId: string } | null>(
    null
  );
  const [dragOverZone, setDragOverZone] = useState<string | null>(null);

  // Submission status & accumulated progression rewards
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [earnedXp, setEarnedXp] = useState<XpAward[]>([]);
  const [unlockedBadges, setUnlockedBadges] = useState<BadgeUnlock[]>([]);

  // Countdown timer & automatic grading state
  const [deadlineMs, setDeadlineMs] = useState<number | null>(() => computeDeadlineMs(initialAttempt));
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(() => {
    const dl = computeDeadlineMs(initialAttempt);
    return dl === null ? null : Math.max(0, Math.ceil((dl - Date.now()) / 1000));
  });
  const [autoGrading, setAutoGrading] = useState(false);
  const expiryTriggeredRef = useRef(false);
  const earnedXpRef = useRef<XpAward[]>([]);
  const unlockedBadgesRef = useRef<BadgeUnlock[]>([]);
  earnedXpRef.current = earnedXp;
  unlockedBadgesRef.current = unlockedBadges;

  const playableScenes = useMemo(
    () => (attempt.mission.scenes || []).filter((s) => s.type !== 'terminal'),
    [attempt.mission.scenes]
  );

  const activeScene: MissionScene = useMemo(() => {
    const found = (attempt.mission.scenes || []).find((s) => s.id === viewingSceneId);
    if (found && found.type !== 'terminal') return found;
    return playableScenes[0] || attempt.mission.scenes[0];
  }, [attempt.mission.scenes, playableScenes, viewingSceneId]);

  const currentStageIndex = Math.max(
    0,
    playableScenes.findIndex((s) => s.id === activeScene?.id)
  );

  const interactions = activeScene?.interactions || [];

  // Identify inspect/hotspot interaction for the Evidence Stage overlay
  const inspectInteraction = useMemo(
    () => interactions.find((i) => i.type === 'inspect' || i.type === 'hotspot') || null,
    [interactions]
  );

  const activeAssetId =
    activeScene?.asset_id || interactions.find((i) => i.asset_id)?.asset_id || null;

  const assetUrl = activeAssetId
    ? `/api/missions/${encodeURIComponent(attempt.mission_id)}/assets/${encodeURIComponent(
        activeAssetId
      )}?attempt_id=${encodeURIComponent(attempt.attempt_id)}`
    : null;

  const allSceneInteractionsSubmitted =
    interactions.length > 0 &&
    interactions.every((inter) => Boolean(attempt.submissions[inter.id]));

  const mergeProgressionAndComplete = useCallback(
    (
      finalAttempt: AttemptDetail,
      extraXp: XpAward[] = [],
      extraBadges: BadgeUnlock[] = []
    ) => {
      const seenXp = new Set(earnedXpRef.current.map((x) => x.event_key));
      const mergedXp = [
        ...earnedXpRef.current,
        ...extraXp.filter((x) => !seenXp.has(x.event_key)),
      ];
      const seenBadges = new Set(unlockedBadgesRef.current.map((b) => b.badge_id));
      const mergedBadges = [
        ...unlockedBadgesRef.current,
        ...extraBadges.filter((b) => !seenBadges.has(b.badge_id)),
      ];
      onComplete(finalAttempt, mergedXp, mergedBadges);
    },
    [onComplete]
  );

  // If the attempt was already completed/timed out upon loading, go straight to debrief
  useEffect(() => {
    if (initialAttempt.status === 'completed') {
      mergeProgressionAndComplete(initialAttempt);
    }
  }, [initialAttempt, mergeProgressionAndComplete]);

  // Countdown tick & automatic server-authoritative grading at 00:00
  useEffect(() => {
    if (attempt.status !== 'active' || deadlineMs === null) return;
    let cancelled = false;

    const triggerAutoGrade = async () => {
      setAutoGrading(true);
      setSubmitError(null);
      for (let retry = 0; retry < 4 && !cancelled; retry += 1) {
        try {
          const res = await playerRequest<{
            expired: boolean;
            attempt: AttemptDetail;
            progression?: { xp_awarded: XpAward[]; badges_unlocked: BadgeUnlock[] };
          }>(`/api/attempts/${encodeURIComponent(attempt.attempt_id)}/expire`, {
            method: 'POST',
          });
          if (cancelled) return;
          if (res.expired || res.attempt.status === 'completed') {
            mergeProgressionAndComplete(
              res.attempt,
              res.progression?.xp_awarded || [],
              res.progression?.badges_unlocked || []
            );
            return;
          }
          // Server clock may be a fraction of a second behind client; brief wait and re-check
          if (res.attempt.expires_at && res.attempt.server_now) {
            const nextDl = computeDeadlineMs(res.attempt);
            if (nextDl !== null && nextDl - Date.now() > 2000) {
              setDeadlineMs(nextDl);
              expiryTriggeredRef.current = false;
              setAutoGrading(false);
              return;
            }
          }
        } catch (err) {
          if (cancelled) return;
          setSubmitError(
            err instanceof Error
              ? err.message
              : 'Time expired. Unable to reach grading server—retrying.'
          );
        }
        await new Promise((r) => setTimeout(r, 650));
      }
      if (!cancelled) {
        setAutoGrading(false);
      }
    };

    const tick = () => {
      const secs = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setRemainingSeconds(secs);
      if (secs <= 0 && !expiryTriggeredRef.current) {
        expiryTriggeredRef.current = true;
        void triggerAutoGrade();
      }
    };

    tick();
    const interval = window.setInterval(tick, 250);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [attempt.attempt_id, attempt.status, deadlineMs, mergeProgressionAndComplete]);

  const timerExpiredOrLocked =
    autoGrading ||
    attempt.status !== 'active' ||
    (remainingSeconds !== null && remainingSeconds <= 0);

  function toggleHotspot(interactionId: string, hotspotId: string) {
    if (attempt.submissions[interactionId] || timerExpiredOrLocked) return;
    setSelectedHotspots((prev) => {
      const current = new Set(prev[interactionId] || []);
      if (current.has(hotspotId)) current.delete(hotspotId);
      else current.add(hotspotId);
      return { ...prev, [interactionId]: Array.from(current) };
    });
  }

  function assignDndItem(interactionId: string, itemId: string, zoneId: string) {
    if (attempt.submissions[interactionId] || timerExpiredOrLocked) return;
    setDndMaps((prev) => ({
      ...prev,
      [interactionId]: {
        ...(prev[interactionId] || {}),
        [itemId]: zoneId,
      },
    }));
  }

  async function handleSubmitInteraction(interaction: MissionInteraction) {
    if (timerExpiredOrLocked) return;
    setSubmitError(null);

    let responsePayload: Record<string, unknown> = {};
    if (interaction.type === 'inspect' || interaction.type === 'hotspot') {
      const ids = selectedHotspots[interaction.id] || [];
      if (ids.length === 0) {
        setSubmitError('Select at least one indicator on the evidence or checklist before confirming.');
        return;
      }
      responsePayload =
        interaction.type === 'hotspot'
          ? { hotspot_ids: ids }
          : { evidence_ids: ids };
    } else if (interaction.type === 'single_choice') {
      const chosen = selectedOptions[interaction.id];
      if (!chosen) {
        setSubmitError('Choose an option before submitting your decision.');
        return;
      }
      responsePayload = { option_id: chosen };
    } else if (interaction.type === 'drag_and_drop') {
      const map = dndMaps[interaction.id] || {};
      const items = interaction.items || [];
      if (Object.keys(map).length < items.length) {
        setSubmitError('Classify every item into a category before submitting.');
        return;
      }
      responsePayload = { item_zone_map: map };
    }

    setSubmittingId(interaction.id);
    const idempotencyKey = `sub-${attempt.attempt_id}-${interaction.id}`;

    try {
      const result = await playerRequest<SubmitResponseResult>(
        `/api/attempts/${encodeURIComponent(attempt.attempt_id)}/interactions/${encodeURIComponent(
          interaction.id
        )}/responses`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: {
            response: responsePayload,
            idempotency_key: idempotencyKey,
          },
        }
      );

      if (result.auto_graded_on_timeout && result.attempt) {
        mergeProgressionAndComplete(
          result.attempt,
          result.progression?.xp_awarded || [],
          result.progression?.badges_unlocked || []
        );
        return;
      }

      if (result.progression?.xp_awarded?.length) {
        setEarnedXp((prev) => {
          const seen = new Set(prev.map((x) => x.event_key));
          return [...prev, ...result.progression.xp_awarded.filter((x) => !seen.has(x.event_key))];
        });
      }
      if (result.progression?.badges_unlocked?.length) {
        setUnlockedBadges((prev) => {
          const seen = new Set(prev.map((b) => b.badge_id));
          return [
            ...prev,
            ...result.progression.badges_unlocked.filter((b) => !seen.has(b.badge_id)),
          ];
        });
      }

      const submissionRecord: SubmissionRecord = {
        interaction_id: interaction.id,
        response: responsePayload,
        score_awarded: result.score_awarded,
        max_points: result.max_points,
        outcome: result.outcome,
        feedback: result.feedback,
        submitted_at: new Date().toISOString(),
      };

      setAttempt((prev) => ({
        ...prev,
        raw_score: result.raw_score,
        normalized_score: result.normalized_score,
        status: result.status,
        current_scene_id: result.current_scene_id,
        completed_at: result.mission_completed ? new Date().toISOString() : prev.completed_at,
        submissions: {
          ...prev.submissions,
          [interaction.id]: submissionRecord,
        },
      }));
    } catch (err) {
      if (err instanceof PlayerApiError && err.status === 409) {
        try {
          const latest = await playerRequest<AttemptDetail>(
            `/api/attempts/${encodeURIComponent(attempt.attempt_id)}`
          );
          if (latest.status === 'completed') {
            mergeProgressionAndComplete(latest);
            return;
          }
        } catch {
          // fall through to show error message
        }
      }
      setSubmitError(err instanceof Error ? err.message : 'Could not submit response.');
    } finally {
      setSubmittingId(null);
    }
  }

  function handleAdvance() {
    if (attempt.status === 'completed') {
      onComplete(attempt, earnedXp, unlockedBadges);
      return;
    }
    const nextScene = (attempt.mission.scenes || []).find((s) => s.id === attempt.current_scene_id);
    if (nextScene && nextScene.type !== 'terminal') {
      setAssetFailed(false);
      setViewingSceneId(nextScene.id);
    } else {
      onComplete(attempt, earnedXp, unlockedBadges);
    }
  }

  function renderFeedback(sub: SubmissionRecord) {
    const isCorrect = sub.outcome === 'correct';
    const isPartial = sub.outcome === 'partial';
    const boxStyle = isCorrect
      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
      : isPartial
      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200';
    const label = isCorrect ? 'Correct' : isPartial ? 'Partially correct' : 'Needs review';
    const Icon = isCorrect ? CheckCircle2 : isPartial ? Info : AlertTriangle;

    return (
      <div className={`rounded-xl border p-4 space-y-1.5 ${boxStyle}`}>
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold">
            <Icon className="w-4 h-4 shrink-0" />
            {label}
          </span>
          <span className="text-xs font-mono font-semibold tabular-nums">
            +{sub.score_awarded} / {sub.max_points} pts
          </span>
        </div>
        <p className="text-sm leading-relaxed opacity-95">{sub.feedback}</p>
      </div>
    );
  }

  const inspectSubmitted = inspectInteraction
    ? Boolean(attempt.submissions[inspectInteraction.id])
    : false;
  const activeInspectSelection = inspectInteraction
    ? inspectSubmitted
      ? ((attempt.submissions[inspectInteraction.id].response?.hotspot_ids as string[]) ||
          (attempt.submissions[inspectInteraction.id].response?.evidence_ids as string[]) ||
          [])
      : selectedHotspots[inspectInteraction.id] || []
    : [];

  return (
    <div className="space-y-6">
      {/* Focused Mission Header Strip */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Missions</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold bq-accent-text">
                {attempt.mode === 'practice' ? 'Practice Replay' : 'Official Mission'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Stage {currentStageIndex + 1} of {Math.max(1, playableScenes.length)}
              </span>
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
              {attempt.mission.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-6 shrink-0">
          {remainingSeconds !== null && (
            <div className="text-right pr-6 border-r border-slate-200 dark:border-slate-800">
              <div
                className={`inline-flex items-center justify-end gap-1 text-[11px] font-medium ${
                  autoGrading || remainingSeconds <= 30
                    ? 'text-rose-700 dark:text-rose-400'
                    : remainingSeconds <= 60
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {autoGrading || remainingSeconds <= 30 ? (
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                ) : (
                  <Clock className="w-3 h-3 shrink-0" />
                )}
                <span>
                  {autoGrading
                    ? 'Time up · Grading'
                    : remainingSeconds <= 30
                    ? 'Final seconds'
                    : remainingSeconds <= 60
                    ? 'Under 1 minute'
                    : 'Time remaining'}
                </span>
              </div>
              <div
                aria-live="polite"
                className={`text-lg font-bold font-mono tabular-nums ${
                  autoGrading || remainingSeconds <= 30
                    ? 'text-rose-700 dark:text-rose-400'
                    : remainingSeconds <= 60
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-900 dark:text-slate-50'
                }`}
              >
                {formatCountdown(remainingSeconds)}
              </div>
            </div>
          )}

          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Live score
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {Math.round(attempt.normalized_score)}%
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                ({Math.round(attempt.raw_score)}/{attempt.max_raw_score})
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Split-Pane Evidence Desk (60% Evidence Stage / 40% Decision Deck) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT PANE: Interactive Evidence Stage */}
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Evidence Desk
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {inspectInteraction && !inspectSubmitted
                  ? 'Click highlighted areas directly on the artifact or use the checklist.'
                  : 'Inspect the scenario artifact carefully before deciding.'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {inspectInteraction && (
                <button
                  type="button"
                  onClick={() => setShowGuides((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {showGuides ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{showGuides ? 'Guides on' : 'Guides off'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                <span>{zoomed ? 'Fit' : 'Zoom'}</span>
              </button>
            </div>
          </div>

          <div className="p-5 sm:p-6 bg-slate-100/70 dark:bg-slate-950/70 overflow-auto">
            {assetUrl && !assetFailed ? (
              <div
                className={`relative mx-auto transition-transform duration-200 origin-top-left ${
                  zoomed ? 'w-[125%]' : 'w-full'
                }`}
              >
                <img
                  src={assetUrl}
                  alt={`Scenario evidence for ${activeScene.title}`}
                  referrerPolicy="no-referrer"
                  onError={() => setAssetFailed(true)}
                  className="w-full h-auto block rounded-xl border border-slate-200 dark:border-slate-800 bg-white shadow-xs select-none"
                />

                {/* Interactive Hotspot Region Overlays mapped from mission.yaml */}
                {inspectInteraction &&
                  (inspectInteraction.hotspots || []).map((spot, idx) => {
                    if (!spot.region) return null;
                    const isSelected = activeInspectSelection.includes(spot.id);
                    const isHovered = hoveredHotspot === spot.id;
                    const visible = showGuides || isSelected || isHovered;

                    return (
                      <button
                        key={spot.id}
                        type="button"
                        disabled={inspectSubmitted || timerExpiredOrLocked}
                        aria-pressed={isSelected}
                        aria-label={spot.label}
                        title={spot.label}
                        onMouseEnter={() => setHoveredHotspot(spot.id)}
                        onMouseLeave={() => setHoveredHotspot(null)}
                        onClick={() => toggleHotspot(inspectInteraction.id, spot.id)}
                        style={{
                          left: `${spot.region.x}%`,
                          top: `${spot.region.y}%`,
                          width: `${spot.region.width}%`,
                          height: `${spot.region.height}%`,
                        }}
                        className={`absolute rounded-lg transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'border-2 border-emerald-500 bg-emerald-500/20 shadow-sm'
                            : isHovered
                            ? 'border-2 border-sky-500 bg-sky-500/15'
                            : visible
                            ? 'border-2 border-dashed border-sky-500/60 bg-sky-500/5 hover:bg-sky-500/15'
                            : 'border border-transparent bg-transparent'
                        } ${inspectSubmitted ? 'cursor-default' : ''}`}
                      >
                        <span
                          className={`absolute -top-2.5 -left-2.5 w-6 h-6 rounded-full text-[11px] font-mono font-bold flex items-center justify-center shadow-xs transition-opacity ${
                            isSelected
                              ? 'bg-emerald-600 text-white opacity-100'
                              : visible
                              ? 'bg-slate-900 text-white opacity-95'
                              : 'opacity-0'
                          }`}
                        >
                          {isSelected ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                        </span>
                      </button>
                    );
                  })}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
                <FileWarning className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {activeScene?.title}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Review the scenario briefing and complete the interactive checks on the right.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Briefing & Interactive Decision Deck */}
        <section className="lg:col-span-5 space-y-5">
          {/* Scene Briefing */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-2.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 capitalize">
              {activeScene?.type || 'Scenario'} briefing
            </p>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50">
              {activeScene?.title}
            </h2>
            {activeScene?.body && (
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeScene.body}
              </p>
            )}
          </div>

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Interactions Stack */}
          {interactions.map((inter, index) => {
            const submitted = attempt.submissions[inter.id];
            const isBusy = submittingId === inter.id;

            return (
              <div
                key={inter.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
              >
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Task {index + 1} of {interactions.length}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-50">
                    {inter.prompt}
                  </h3>
                </div>

                {/* INSPECT / HOTSPOT */}
                {(inter.type === 'inspect' || inter.type === 'hotspot') && (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      {(inter.hotspots || []).map((spot, spotIdx) => {
                        const checked = submitted
                          ? ((submitted.response?.hotspot_ids as string[]) ||
                              (submitted.response?.evidence_ids as string[]) ||
                              []
                            ).includes(spot.id)
                          : (selectedHotspots[inter.id] || []).includes(spot.id);
                        const hovered = hoveredHotspot === spot.id;

                        return (
                          <button
                            key={spot.id}
                            type="button"
                            disabled={Boolean(submitted) || timerExpiredOrLocked}
                            onMouseEnter={() => setHoveredHotspot(spot.id)}
                            onMouseLeave={() => setHoveredHotspot(null)}
                            onClick={() => toggleHotspot(inter.id, spot.id)}
                            className={`w-full text-left px-4 py-3 rounded-xl border text-sm transition-colors flex items-center gap-3 cursor-pointer disabled:cursor-default ${
                              checked
                                ? 'bq-accent-surface font-semibold'
                                : hovered
                                ? 'border-sky-400 bg-sky-50/60 dark:bg-sky-950/30 text-slate-900 dark:text-slate-100'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-full text-xs font-mono font-bold flex items-center justify-center shrink-0 ${
                                checked
                                  ? 'bq-accent-bg text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {checked ? <Check className="w-3.5 h-3.5" /> : spotIdx + 1}
                            </span>
                            <span className="leading-snug">{spot.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {!submitted && (
                      <button
                        type="button"
                        disabled={isBusy || timerExpiredOrLocked}
                        onClick={() => handleSubmitInteraction(inter)}
                        className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 cursor-pointer"
                      >
                        {autoGrading
                          ? 'Grading mission...'
                          : isBusy
                          ? 'Checking findings...'
                          : 'Confirm Findings'}
                      </button>
                    )}
                  </div>
                )}

                {/* SINGLE CHOICE */}
                {inter.type === 'single_choice' && (
                  <div className="space-y-3">
                    <div className="space-y-2" role="radiogroup" aria-label={inter.prompt}>
                      {(inter.options || []).map((opt) => {
                        const chosen = submitted
                          ? submitted.response?.option_id === opt.id
                          : selectedOptions[inter.id] === opt.id;

                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={chosen}
                            disabled={Boolean(submitted) || timerExpiredOrLocked}
                            onClick={() =>
                              setSelectedOptions((prev) => ({ ...prev, [inter.id]: opt.id }))
                            }
                            className={`w-full text-left px-4 py-3.5 rounded-xl border text-sm transition-colors flex items-start gap-3 cursor-pointer disabled:cursor-default ${
                              chosen
                                ? 'bq-accent-surface font-semibold'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                chosen
                                  ? 'border-current'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {chosen && <span className="w-2 h-2 rounded-full bg-current" />}
                            </span>
                            <span className="leading-snug">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {!submitted && (
                      <button
                        type="button"
                        disabled={isBusy || timerExpiredOrLocked}
                        onClick={() => handleSubmitInteraction(inter)}
                        className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 cursor-pointer"
                      >
                        {autoGrading
                          ? 'Grading mission...'
                          : isBusy
                          ? 'Evaluating decision...'
                          : 'Submit Decision'}
                      </button>
                    )}
                  </div>
                )}

                {/* DRAG AND DROP (Real Drag + Accessible Click Buttons) */}
                {inter.type === 'drag_and_drop' && (
                  <div className="space-y-4">
                    {/* Drop Zones */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(inter.zones || []).map((zone) => {
                        const map = submitted
                          ? ((submitted.response?.item_zone_map as Record<string, string>) || {})
                          : dndMaps[inter.id] || {};
                        const placedItems = (inter.items || []).filter(
                          (item) => map[item.id] === zone.id
                        );
                        const isOver = dragOverZone === `${inter.id}:${zone.id}`;

                        return (
                          <div
                            key={zone.id}
                            onDragOver={(e) => {
                              if (submitted) return;
                              e.preventDefault();
                              setDragOverZone(`${inter.id}:${zone.id}`);
                            }}
                            onDragLeave={() => setDragOverZone(null)}
                            onDrop={(e) => {
                              e.preventDefault();
                              setDragOverZone(null);
                              if (
                                !submitted &&
                                draggingItem &&
                                draggingItem.interactionId === inter.id
                              ) {
                                assignDndItem(inter.id, draggingItem.itemId, zone.id);
                                setDraggingItem(null);
                              }
                            }}
                            className={`rounded-xl border-2 border-dashed p-3.5 min-h-[108px] space-y-2 transition-colors ${
                              isOver
                                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40'
                            }`}
                          >
                            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                              {zone.label}
                            </div>
                            {placedItems.length === 0 ? (
                              <p className="text-xs text-slate-400">
                                Drop messages here or select below
                              </p>
                            ) : (
                              <div className="space-y-1.5">
                                {placedItems.map((it) => (
                                  <div
                                    key={it.id}
                                    className="text-xs p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                                  >
                                    {it.label}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Draggable + Keyboard/Click-Assignable Cards */}
                    <div className="space-y-2.5">
                      {(inter.items || []).map((item) => {
                        const map = submitted
                          ? ((submitted.response?.item_zone_map as Record<string, string>) || {})
                          : dndMaps[inter.id] || {};
                        const currentZone = map[item.id];

                        return (
                          <div
                            key={item.id}
                            draggable={!submitted}
                            onDragStart={() =>
                              setDraggingItem({ interactionId: inter.id, itemId: item.id })
                            }
                            onDragEnd={() => {
                              setDraggingItem(null);
                              setDragOverZone(null);
                            }}
                            className={`rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-950/40 p-3.5 space-y-2.5 ${
                              !submitted ? 'cursor-grab active:cursor-grabbing' : ''
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {!submitted && (
                                <GripVertical className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <p className="text-sm text-slate-800 dark:text-slate-100 leading-snug">
                                {item.label}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pl-6">
                              {(inter.zones || []).map((z) => {
                                const active = currentZone === z.id;
                                return (
                                  <button
                                    key={z.id}
                                    type="button"
                                    disabled={Boolean(submitted) || timerExpiredOrLocked}
                                    onClick={() => assignDndItem(inter.id, item.id, z.id)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default ${
                                      active
                                        ? 'bq-accent-surface'
                                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {z.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {!submitted && (
                      <button
                        type="button"
                        disabled={isBusy || timerExpiredOrLocked}
                        onClick={() => handleSubmitInteraction(inter)}
                        className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold bq-btn-primary disabled:opacity-50 cursor-pointer"
                      >
                        {autoGrading
                          ? 'Grading mission...'
                          : isBusy
                          ? 'Checking classifications...'
                          : 'Submit Classifications'}
                      </button>
                    )}
                  </div>
                )}

                {submitted && renderFeedback(submitted)}
              </div>
            );
          })}

          {/* Scene Completion Continue CTA */}
          {allSceneInteractionsSubmitted && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-center justify-between gap-4">
              <div className="text-sm text-slate-600 dark:text-slate-300">
                {attempt.status === 'completed'
                  ? 'All decisions evaluated. Ready for your mission debrief.'
                  : 'Stage complete. Continue to the next stage.'}
              </div>
              <button
                type="button"
                onClick={handleAdvance}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bq-btn-primary whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{attempt.status === 'completed' ? 'View Debrief' : 'Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
