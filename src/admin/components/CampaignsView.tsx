import React, { useEffect, useState } from 'react';
import {
  Archive,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Download,
  Pause,
  Play,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../api';
import type {
  Campaign,
  CampaignAnalytics,
  ChallengeFrequency,
  Organisation,
  Participant,
  PublicMission,
} from '../types';

interface CampaignsViewProps {
  openCreateTrigger?: number;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const FREQUENCY_OPTIONS: Array<{ value: ChallengeFrequency; label: string; detail: string }> = [
  { value: 'hourly', label: 'Hourly', detail: '1 challenge per hour' },
  { value: 'daily', label: 'Daily', detail: '1 challenge per day' },
  { value: 'weekly', label: 'Weekly', detail: '1 challenge per week' },
  { value: 'monthly', label: 'Monthly', detail: '1 challenge per month' },
  { value: 'quarterly', label: 'Quarterly', detail: '1 challenge per quarter' },
  { value: 'annually', label: 'Annually', detail: '1 challenge per year' },
];

const FREQUENCY_LABELS: Record<string, string> = Object.fromEntries(
  FREQUENCY_OPTIONS.map((o) => [o.value, o.label])
);

const TIMEZONES = [
  'Africa/Lagos',
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
];

export const CampaignsView: React.FC<CampaignsViewProps> = ({ openCreateTrigger = 0 }) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [missions, setMissions] = useState<PublicMission[]>([]);
  const [activePeople, setActivePeople] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected campaign report
  const [report, setReport] = useState<CampaignAnalytics | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  // Create campaign modal
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [orgDefaultFrequency, setOrgDefaultFrequency] = useState<ChallengeFrequency>('weekly');
  const [orgDefaultTimezone, setOrgDefaultTimezone] = useState('Africa/Lagos');
  const [challengeFrequency, setChallengeFrequency] = useState<ChallengeFrequency>('weekly');
  const [releaseWeekday, setReleaseWeekday] = useState(3); // Thursday
  const [releaseHour, setReleaseHour] = useState(18);
  const [selectedMissions, setSelectedMissions] = useState<string[]>([]);
  const [enrollScope, setEnrollScope] = useState<'all' | 'selected'>('all');
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  // Edit campaign schedule modal
  const [scheduleTarget, setScheduleTarget] = useState<Campaign | null>(null);
  const [editFrequency, setEditFrequency] = useState<ChallengeFrequency>('weekly');
  const [editTimezone, setEditTimezone] = useState('Africa/Lagos');
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleErr, setScheduleErr] = useState<string | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);

  // Manage campaign participants modal
  const [manageTarget, setManageTarget] = useState<Campaign | null>(null);
  const [manageSelectedIds, setManageSelectedIds] = useState<string[]>([]);
  const [manageLoading, setManageLoading] = useState(false);
  const [manageSaving, setManageSaving] = useState(false);
  const [manageErr, setManageErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [cRes, mRes, pRes, oRes] = await Promise.all([
        apiRequest<{ campaigns: Campaign[] }>('/api/operator/campaigns'),
        apiRequest<{ missions: PublicMission[] }>('/api/operator/missions'),
        apiRequest<{ participants: Participant[] }>('/api/operator/participants?status=active&limit=200'),
        apiRequest<{ organisation: Organisation | null }>('/api/operator/organisation'),
      ]);
      setCampaigns(cRes.campaigns || []);
      setMissions(mRes.missions || []);
      setActivePeople(pRes.participants || []);
      if (oRes.organisation) {
        const defaultFreq = (oRes.organisation.challenge_frequency || 'weekly') as ChallengeFrequency;
        setOrgDefaultFrequency(defaultFreq);
        setOrgDefaultTimezone(oRes.organisation.timezone || 'UTC');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load campaigns.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (openCreateTrigger > 0) {
      setSelectedMissions(missions.slice(0, 5).map((m) => m.id));
      setEnrollScope('all');
      setSelectedPeople([]);
      setShowCreate(true);
    }
  }, [openCreateTrigger, missions]);

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    setCreateErr(null);
    if (selectedMissions.length === 0) {
      setCreateErr('Select at least one mission for the campaign.');
      return;
    }
    if (enrollScope === 'selected' && selectedPeople.length === 0) {
      setCreateErr('Select at least one participant, or choose "All active participants".');
      return;
    }
    setCreateBusy(true);
    try {
      await apiRequest('/api/operator/campaigns', {
        method: 'POST',
        body: {
          name: name.trim(),
          description: description.trim() || undefined,
          challenge_frequency: challengeFrequency,
          timezone: orgDefaultTimezone,
          release_weekday: releaseWeekday,
          release_hour: releaseHour,
          mission_ids: selectedMissions,
          participant_ids: enrollScope === 'selected' ? selectedPeople : undefined,
        },
      });
      setName('');
      setDescription('');
      setChallengeFrequency(orgDefaultFrequency);
      setEnrollScope('all');
      setSelectedPeople([]);
      setShowCreate(false);
      await load();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Could not create campaign.');
    } finally {
      setCreateBusy(false);
    }
  }

  function openEditSchedule(campaign: Campaign) {
    setScheduleTarget(campaign);
    setEditFrequency((campaign.challenge_frequency || orgDefaultFrequency || 'weekly') as ChallengeFrequency);
    setEditTimezone(campaign.timezone || orgDefaultTimezone || 'UTC');
    setScheduleErr(null);
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!scheduleTarget) return;
    setScheduleSaving(true);
    setScheduleErr(null);
    try {
      const res = await apiRequest<{ rescheduled_future_assignments: number }>(
        `/api/operator/campaigns/${encodeURIComponent(scheduleTarget.campaign_id)}/schedule`,
        {
          method: 'PATCH',
          body: {
            challenge_frequency: editFrequency,
            timezone: editTimezone,
          },
        }
      );
      setScheduleTarget(null);
      setScheduleNotice(
        `Updated schedule to ${FREQUENCY_LABELS[editFrequency] || editFrequency} (${editTimezone}). Rescheduled ${res.rescheduled_future_assignments || 0} upcoming assignment(s); completed progress preserved.`
      );
      setTimeout(() => setScheduleNotice(null), 4500);
      await load();
    } catch (err) {
      setScheduleErr(err instanceof Error ? err.message : 'Could not update schedule.');
    } finally {
      setScheduleSaving(false);
    }
  }

  async function openManageParticipants(campaign: Campaign) {
    setManageTarget(campaign);
    setManageLoading(true);
    setManageErr(null);
    try {
      const detail = await apiRequest<{
        participants: Array<{ participant_id: string }>;
      }>(`/api/operator/campaigns/${encodeURIComponent(campaign.campaign_id)}`);
      setManageSelectedIds((detail.participants || []).map((p) => p.participant_id));
    } catch (err) {
      setManageErr(err instanceof Error ? err.message : 'Could not load enrolled participants.');
      setManageSelectedIds([]);
    } finally {
      setManageLoading(false);
    }
  }

  async function handleSaveParticipants() {
    if (!manageTarget) return;
    setManageSaving(true);
    setManageErr(null);
    try {
      await apiRequest(
        `/api/operator/campaigns/${encodeURIComponent(manageTarget.campaign_id)}/participants`,
        {
          method: 'PUT',
          body: { participant_ids: manageSelectedIds, replace: true },
        }
      );
      setManageTarget(null);
      await load();
    } catch (err) {
      setManageErr(err instanceof Error ? err.message : 'Could not update campaign participants.');
    } finally {
      setManageSaving(false);
    }
  }

  async function handleTransition(campaignId: string, action: string) {
    setError(null);
    try {
      await apiRequest(`/api/operator/campaigns/${encodeURIComponent(campaignId)}/transition`, {
        method: 'POST',
        body: { action },
      });
      await load();
      if (report?.campaign.campaign_id === campaignId) {
        await openReport(campaignId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Campaign transition failed.');
    }
  }

  async function openReport(campaignId: string) {
    setReportLoading(true);
    setError(null);
    try {
      const data = await apiRequest<CampaignAnalytics>(
        `/api/operator/campaigns/${encodeURIComponent(campaignId)}/analytics`
      );
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setReportLoading(false);
    }
  }

  function toggleMission(id: string) {
    setSelectedMissions((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  const statusTone = (status: string) => {
    if (status === 'active') return 'text-emerald-700 dark:text-emerald-400';
    if (status === 'paused') return 'text-amber-700 dark:text-amber-400';
    if (status === 'completed') return 'text-blue-700 dark:text-blue-400';
    return 'text-slate-500 dark:text-slate-400';
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Schedule awareness campaigns using your verified mission packages and export reconciled compliance reports.
        </p>
        <button
          type="button"
          onClick={() => {
            setSelectedMissions(missions.map((m) => m.id));
            setChallengeFrequency(orgDefaultFrequency);
            setEnrollScope('all');
            setSelectedPeople([]);
            setCreateErr(null);
            setShowCreate(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New campaign
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {scheduleNotice && (
        <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-sm text-emerald-700 dark:text-emerald-300">
          {scheduleNotice}
        </div>
      )}

      {/* Campaign List */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading campaigns…
          </div>
        ) : campaigns.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No campaigns created yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Create a campaign to assign missions from your {missions.length}-mission catalog to specific participants or your entire organisation.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {campaigns.map((c) => (
              <div
                key={c.campaign_id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {c.name}
                    </h3>
                    <span className={`text-xs font-medium capitalize ${statusTone(c.status)}`}>
                      {c.status}
                    </span>
                  </div>
                  {c.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">{c.description}</p>
                  )}
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {c.mission_count || 0} missions · {c.participant_count || 0} enrolled ·{' '}
                    {c.completed_assignments || 0}/{c.assignment_count || 0} completed ·{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {FREQUENCY_LABELS[c.challenge_frequency || 'weekly'] || 'Weekly'}
                    </span>{' '}
                    ({c.timezone})
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {c.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => handleTransition(c.campaign_id, 'launch')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Launch
                    </button>
                  )}
                  {c.status === 'active' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleTransition(c.campaign_id, 'pause')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        Pause
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTransition(c.campaign_id, 'complete')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Complete
                      </button>
                    </>
                  )}
                  {c.status === 'paused' && (
                    <button
                      type="button"
                      onClick={() => handleTransition(c.campaign_id, 'resume')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Resume
                    </button>
                  )}
                  {(c.status === 'completed' || c.status === 'draft') && (
                    <button
                      type="button"
                      onClick={() => handleTransition(c.campaign_id, 'archive')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Archive
                    </button>
                  )}
                  {['draft', 'active', 'paused'].includes(c.status) && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditSchedule(c)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        Schedule
                      </button>
                      <button
                        type="button"
                        onClick={() => openManageParticipants(c)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Users className="w-3.5 h-3.5" />
                        Participants
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => openReport(c.campaign_id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    Report
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inline Campaign Analytics & Export Panel */}
      {(reportLoading || report) && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {reportLoading ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Computing reconciled analytics…
            </div>
          ) : (
            report && (
              <>
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Campaign Report — {report.campaign.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Department metrics are pinned to assignment-time snapshots for historical audit stability.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadFile(
                          `/api/operator/campaigns/${encodeURIComponent(report.campaign.campaign_id)}/export.csv`,
                          `campaign-${report.campaign.campaign_id}.csv`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => setReport(null)}
                      className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Executive Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Assignments</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {report.executive_summary.total_assignments}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Participation</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {report.executive_summary.participation_rate}%
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Completion</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {report.executive_summary.completion_rate}%
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Average score</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {report.executive_summary.avg_score !== null
                        ? `${report.executive_summary.avg_score}`
                        : '—'}
                    </div>
                  </div>
                </div>

                {/* Department Breakdown */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
                  <div className="p-5">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
                      Department breakdown
                    </h4>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                          <th className="py-2">Department</th>
                          <th className="py-2 text-right">Completed</th>
                          <th className="py-2 text-right">Avg score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {report.departments.map((d) => (
                          <tr key={d.department}>
                            <td className="py-2 font-medium text-slate-900 dark:text-slate-100">
                              {d.department}
                            </td>
                            <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                              {d.completed}/{d.assigned} ({d.completion_rate}%)
                            </td>
                            <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                              {d.avg_score !== null ? d.avg_score : '—'}
                            </td>
                          </tr>
                        ))}
                        {report.departments.length === 0 && (
                          <tr>
                            <td colSpan={3} className="py-4 text-slate-500 dark:text-slate-400">
                              Launch this campaign to generate assignments.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="p-5">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
                      Mission breakdown
                    </h4>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                          <th className="py-2">Mission</th>
                          <th className="py-2 text-right">Completed</th>
                          <th className="py-2 text-right">Avg score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {report.missions.map((m) => (
                          <tr key={m.mission_id}>
                            <td className="py-2 font-mono text-slate-900 dark:text-slate-100">
                              {m.mission_id}
                            </td>
                            <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                              {m.completed}/{m.assigned} ({m.completion_rate}%)
                            </td>
                            <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                              {m.avg_score !== null ? m.avg_score : '—'}
                            </td>
                          </tr>
                        ))}
                        {report.missions.length === 0 && (
                          <tr>
                            <td colSpan={3} className="py-4 text-slate-500 dark:text-slate-400">
                              No mission assignments generated yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )
          )}
        </section>
      )}

      {/* Create Campaign Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Create awareness campaign
              </h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createErr && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {createErr}
              </div>
            )}

            <form onSubmit={handleCreateCampaign} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Campaign name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Q1 Phishing & Fraud Awareness Pilot"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Five-week baseline campaign for all active employees"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Challenge frequency *
                </label>
                <select
                  value={challengeFrequency}
                  onChange={(e) => setChallengeFrequency(e.target.value as ChallengeFrequency)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {FREQUENCY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.detail}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Assigns one challenge per scheduling period in {orgDefaultTimezone} with no duplicate period assignments.
                </p>
              </div>

              {challengeFrequency === 'weekly' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Preferred rollover day
                    </label>
                    <select
                      value={releaseWeekday}
                      onChange={(e) => setReleaseWeekday(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {WEEKDAYS.map((day, idx) => (
                        <option key={day} value={idx}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Preferred hour (local)
                    </label>
                    <select
                      value={releaseHour}
                      onChange={(e) => setReleaseHour(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Select missions ({selectedMissions.length} of {missions.length} selected)
                  </label>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedMissions(missions.map((m) => m.id))}
                      className="text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      Select all
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedMissions([])}
                      className="text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {missions.map((m) => (
                    <label
                      key={m.id}
                      className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedMissions.includes(m.id)}
                        onChange={() => toggleMission(m.id)}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {m.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {m.estimated_minutes} min · v{m.version}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Assign participants (users only see missions in their assigned campaigns)
                </label>
                <div className="flex items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={enrollScope === 'all'}
                      onChange={() => setEnrollScope('all')}
                    />
                    All active participants ({activePeople.length})
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={enrollScope === 'selected'}
                      onChange={() => setEnrollScope('selected')}
                    />
                    Choose specific people
                  </label>
                </div>

                {enrollScope === 'selected' && (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 pt-1">
                    {activePeople.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No active participants yet. Add people under the People tab first.
                      </p>
                    ) : (
                      activePeople.map((p) => (
                        <label
                          key={p.participant_id}
                          className="flex items-center gap-2.5 p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={selectedPeople.includes(p.participant_id)}
                            onChange={() =>
                              setSelectedPeople((prev) =>
                                prev.includes(p.participant_id)
                                  ? prev.filter((id) => id !== p.participant_id)
                                  : [...prev, p.participant_id]
                              )
                            }
                          />
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {p.full_name || p.display_alias || p.external_id}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 font-mono">
                            {p.external_id}
                          </span>
                          {p.department && (
                            <span className="text-slate-400">· {p.department}</span>
                          )}
                        </label>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createBusy}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {createBusy ? 'Creating…' : 'Create draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Campaign Participants Modal */}
      {manageTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Campaign participants
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {manageTarget.name} · {manageSelectedIds.length} assigned
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {manageErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {manageErr}
              </div>
            )}

            {manageLoading ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading enrolled participants…
              </div>
            ) : activePeople.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No active participants available.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-end gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setManageSelectedIds(activePeople.map((p) => p.participant_id))}
                    className="text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    Select all
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={() => setManageSelectedIds([])}
                    className="text-slate-500 dark:text-slate-400 hover:underline"
                  >
                    Clear
                  </button>
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {activePeople.map((p) => (
                    <label
                      key={p.participant_id}
                      className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={manageSelectedIds.includes(p.participant_id)}
                        onChange={() =>
                          setManageSelectedIds((prev) =>
                            prev.includes(p.participant_id)
                              ? prev.filter((id) => id !== p.participant_id)
                              : [...prev, p.participant_id]
                          )
                        }
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {p.full_name || p.display_alias || p.external_id}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{p.external_id}</span>
                          {p.department ? ` · ${p.department}` : ''}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Only enrolled participants will see and play this campaign&apos;s missions in the player portal.
            </p>

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={manageSaving}
                onClick={() => setManageTarget(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={manageSaving || manageLoading}
                onClick={handleSaveParticipants}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {manageSaving ? 'Saving…' : 'Save participants'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Edit Campaign Schedule Modal */}
      {scheduleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Challenge frequency &amp; schedule
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {scheduleTarget.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScheduleTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {scheduleErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {scheduleErr}
              </div>
            )}

            <form onSubmit={handleSaveSchedule} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Challenge frequency
                </label>
                <select
                  value={editFrequency}
                  onChange={(e) => setEditFrequency(e.target.value as ChallengeFrequency)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {FREQUENCY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.detail}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Campaign timezone
                </label>
                <select
                  value={editTimezone}
                  onChange={(e) => setEditTimezone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Only upcoming unreleased challenges are recalculated onto new calendar period boundaries. All completed missions, active attempts, scores, XP, and badges remain untouched.
              </p>

              <div className="flex justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={scheduleSaving}
                  onClick={() => setScheduleTarget(null)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={scheduleSaving}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {scheduleSaving ? 'Updating…' : 'Save schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
