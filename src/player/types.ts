export type PresentationMode = 'game' | 'friendly' | 'corporate';

export type PlayerTab = 'missions' | 'progress' | 'leaderboard' | 'practice';

export interface PublicMission {
  id: string;
  version: string;
  title: string;
  description: string;
  estimated_minutes: number;
  time_limit_seconds?: number;
  learning_objectives: string[];
  content_license: string | null;
  scene_count: number;
}

export interface HotspotRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MissionHotspot {
  id: string;
  label: string;
  region?: HotspotRegion;
}

export interface MissionChoiceOption {
  id: string;
  label: string;
}

export interface MissionDndItem {
  id: string;
  label: string;
}

export interface MissionDndZone {
  id: string;
  label: string;
  accepts_multiple?: boolean;
}

export interface MissionInteraction {
  id: string;
  type: 'inspect' | 'hotspot' | 'single_choice' | 'drag_and_drop';
  prompt: string;
  asset_id?: string;
  response_required?: boolean;
  hotspots?: MissionHotspot[];
  options?: MissionChoiceOption[];
  items?: MissionDndItem[];
  zones?: MissionDndZone[];
  submission?: {
    allow_unplaced_items?: boolean;
    allow_multiple_items_per_zone?: boolean;
  };
}

export interface MissionScene {
  id: string;
  type: 'investigation' | 'challenge' | 'terminal' | string;
  title: string;
  body?: string;
  asset_id?: string;
  interactions?: MissionInteraction[];
  next_scene_id?: string;
}

export interface MissionDocument {
  id: string;
  version: string;
  title: string;
  description?: string;
  estimated_minutes?: number;
  learning_objectives?: string[];
  start_scene_id?: string;
  scenes: MissionScene[];
}

export interface SubmissionRecord {
  interaction_id: string;
  response: Record<string, unknown>;
  score_awarded: number;
  max_points: number;
  outcome: 'correct' | 'partial' | 'incorrect';
  feedback: string;
  submitted_at: string;
}

export interface AttemptDetail {
  attempt_id: string;
  mission_id: string;
  mission_version: string;
  participant_id: string | null;
  campaign_id: string | null;
  mode: 'official' | 'practice';
  status: 'active' | 'completed' | string;
  current_scene_id: string;
  raw_score: number;
  max_raw_score: number;
  normalized_score: number;
  time_limit_seconds?: number | null;
  expires_at?: string | null;
  timed_out?: boolean;
  server_now?: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  submissions: Record<string, SubmissionRecord>;
  mission: MissionDocument;
  resumed?: boolean;
}

export interface XpAward {
  event_key: string;
  reason: string;
  xp_delta: number;
}

export interface BadgeUnlock {
  badge_id: string;
  name: string;
  xp_awarded: number;
}

export interface SubmitResponseResult {
  attempt_id: string;
  interaction_id: string;
  score_awarded: number;
  max_points: number;
  outcome: 'correct' | 'partial' | 'incorrect';
  feedback: string;
  raw_score: number;
  normalized_score: number;
  status: string;
  current_scene_id: string;
  scene_completed: boolean;
  mission_completed: boolean;
  timed_out?: boolean;
  auto_graded_on_timeout?: boolean;
  attempt?: AttemptDetail;
  mode: 'official' | 'practice';
  progression: {
    xp_awarded: XpAward[];
    badges_unlocked: BadgeUnlock[];
  };
  replayed: boolean;
}

export interface PlayerLevel {
  level: number;
  name: string;
  minXp: number;
  nextXp: number | null;
  total_xp: number;
  xp_to_next: number;
  progress_pct: number;
}

export interface PlayerBadge {
  id: string;
  name: string;
  category: 'engagement' | 'skill';
  xpBonus: number;
  description: string;
  unlocked: boolean;
  awarded_at: string | null;
}

export interface XpLedgerItem {
  entry_id: string;
  reason: string;
  xp_delta: number;
  created_at: string;
}

export interface PlayerProgression {
  level: PlayerLevel;
  badges: PlayerBadge[];
  recent_xp: XpLedgerItem[];
}

export interface PlayerParticipant {
  participant_id: string;
  organisation_id: string;
  external_id: string;
  full_name: string | null;
  display_alias: string | null;
  email?: string | null;
  department: string | null;
  business_unit?: string | null;
  status: string;
}

export interface PlayerAttemptSummary {
  attempt_id: string;
  mission_id: string;
  mission_version: string;
  mode: 'official' | 'practice';
  status: string;
  raw_score: number;
  max_raw_score: number;
  normalized_score: number;
  time_limit_seconds?: number | null;
  expires_at?: string | null;
  timed_out?: boolean;
  created_at: string;
  completed_at: string | null;
}

export type ChallengeFrequency =
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'annually';

export interface PlayerAssignment {
  assignment_id: string;
  campaign_id: string;
  mission_id: string;
  mission_version: string;
  position: number;
  status: string;
  scheduled_release_at: string | null;
  released_at: string | null;
  due_at: string | null;
  period_key?: string | null;
  attempt_id: string | null;
  completed_at: string | null;
  campaign_name: string;
  challenge_frequency?: ChallengeFrequency;
  campaign_timezone?: string;
}

export interface ScheduleSummary {
  frequency: ChallengeFrequency;
  timezone: string;
  current_period_key: string;
  next_available_at: string;
}

export interface PlayerMeResponse {
  authenticated: boolean;
  google_oidc_enabled: boolean;
  organisation: { name: string; timezone: string; challenge_frequency?: ChallengeFrequency } | null;
  schedule_summary?: ScheduleSummary | null;
  participant: PlayerParticipant | null;
  progression: PlayerProgression | null;
  attempts: PlayerAttemptSummary[];
  assignments: PlayerAssignment[];
}

export interface LeaderboardEntry {
  rank: number;
  participant_id: string;
  display_name: string;
  department: string | null;
  business_unit: string | null;
  participation_count: number;
  completion_count: number;
  avg_score: number | null;
}

export interface LeaderboardResponse {
  ranking_rules: string[];
  current_participant_id: string | null;
  entries: LeaderboardEntry[];
}

export interface InvitationPreview {
  valid: boolean;
  organisation_name: string;
  display_alias: string | null;
  department: string | null;
  email_required: boolean;
  google_oidc_enabled: boolean;
  expires_at: string;
}
