export interface AdminUser {
  admin_id: string;
  email: string;
  full_name: string;
  role: 'owner' | 'admin';
  status: 'pending_2fa' | 'active' | 'disabled';
  totp_verified: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface AdminInvite {
  invite_id: string;
  email: string;
  full_name: string;
  role: 'owner' | 'admin';
  invited_by: string | null;
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export type ChallengeFrequency =
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'annually';

export interface SchedulePeriodInfo {
  frequency: ChallengeFrequency;
  timezone: string;
  period_key: string;
  period_start_at: string;
  period_end_at: string;
  next_available_at: string;
}

export interface Organisation {
  organisation_id: string;
  name: string;
  timezone: string;
  challenge_frequency?: ChallengeFrequency;
  schedule_updated_at?: string | null;
  current_period?: SchedulePeriodInfo | null;
  domain_whitelist: string | null;
  compliance_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthStatus {
  bootstrapped: boolean;
  admin_count: number;
  authenticated: boolean;
  admin: AdminUser | null;
  organisation: Organisation | null;
}

export interface OverviewData {
  organisation: Organisation | null;
  kpis: {
    active_participants: number;
    total_participants: number;
    active_campaigns: number;
    total_campaigns: number;
    completion_rate: number;
    avg_score: number | null;
    missions_available: number;
    active_admins: number;
  };
  checklist: {
    organisation_configured: boolean;
    participants_enrolled: boolean;
    campaign_launched: boolean;
    backup_verified: boolean;
  };
}

export interface PublicMission {
  id: string;
  version: string;
  title: string;
  description: string;
  estimated_minutes: number;
  learning_objectives: string[];
  scene_count: number;
}

export interface Participant {
  participant_id: string;
  organisation_id: string;
  external_id: string;
  full_name: string | null;
  display_alias: string | null;
  email?: string | null;
  department: string | null;
  business_unit: string | null;
  status: 'active' | 'inactive' | 'excluded';
  claimed?: boolean;
  google_linked?: boolean;
  active_invite_count?: number;
  total_invite_count?: number;
  completed_missions?: number;
  created_at: string;
}

export interface Campaign {
  campaign_id: string;
  organisation_id: string;
  name: string;
  description: string | null;
  status: 'draft' | 'active' | 'paused' | 'completed' | 'archived';
  timezone: string;
  challenge_frequency?: ChallengeFrequency;
  current_period?: SchedulePeriodInfo | null;
  release_weekday: number;
  release_hour: number;
  release_minute: number;
  start_date: string | null;
  end_date: string | null;
  mission_count?: number;
  participant_count?: number;
  assignment_count?: number;
  completed_assignments?: number;
  created_at: string;
}

export interface CampaignAnalytics {
  campaign: Campaign;
  executive_summary: {
    total_assignments: number;
    participated: number;
    completed: number;
    participation_rate: number;
    completion_rate: number;
    avg_score: number | null;
  };
  departments: Array<{
    department: string;
    assigned: number;
    participated: number;
    completed: number;
    completion_rate: number;
    avg_score: number | null;
  }>;
  missions: Array<{
    mission_id: string;
    mission_version: string;
    assigned: number;
    participated: number;
    completed: number;
    completion_rate: number;
    avg_score: number | null;
  }>;
}

export interface AuditEvent {
  event_id: string;
  occurred_at: string;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string;
  outcome: string;
  metadata: Record<string, unknown>;
}

export interface RetentionPolicy {
  policy_id: string;
  data_class: string;
  retention_days: number | null;
  anonymise_not_delete: number;
  policy_note: string | null;
  updated_at: string;
}

export interface BackupRecord {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface OidcConfigStatus {
  google_oidc_configured: boolean;
  has_client_id: boolean;
  has_client_secret: boolean;
  configured_redirect_uri: string | null;
  active_callback_uri: string;
  session_secret_configured: boolean;
}
