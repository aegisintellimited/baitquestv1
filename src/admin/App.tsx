import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Flag,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, setAdminToken } from './api';
import { AuthFlows } from './components/AuthFlows';
import { CampaignsView } from './components/CampaignsView';
import { OverviewView } from './components/OverviewView';
import { PeopleView } from './components/PeopleView';
import { SettingsView } from './components/SettingsView';
import type { AdminUser, AuthStatus } from './types';

type NavTab = 'overview' | 'people' | 'campaigns' | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'people', label: 'People', icon: Users },
  { id: 'campaigns', label: 'Campaigns', icon: Flag },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const App: React.FC = () => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; status?: number } | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [settingsSubTab, setSettingsSubTab] = useState<string>('organisation');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('bq_admin_theme') === 'dark';
  });

  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('admin_invite');
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      localStorage.setItem('bq_admin_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('bq_admin_theme', 'light');
    }
  }, [dark]);

  async function refreshStatus() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiRequest<AuthStatus>('/api/admin/auth/status');
      setStatus(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setLoadError({ message: err.message, status: err.status });
      } else {
        setLoadError({
          message: err instanceof Error ? err.message : 'Unable to reach BaitQuest Admin API.',
        });
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshStatus();
  }, []);

  function handleAuthenticated(admin: AdminUser) {
    setStatus((prev) => ({
      bootstrapped: true,
      admin_count: Math.max(1, prev?.admin_count || 1),
      authenticated: true,
      admin,
      organisation: prev?.organisation || null,
    }));
  }

  function handleClearInvite() {
    setInviteToken(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('admin_invite');
    window.history.replaceState({}, '', url.pathname);
  }

  async function handleLogout() {
    await apiRequest('/api/admin/auth/logout', { method: 'POST' }).catch(() => {});
    setAdminToken(null);
    await refreshStatus();
  }

  function handleNavigate(tab: NavTab, subTab?: string) {
    setActiveTab(tab);
    if (subTab) setSettingsSubTab(subTab);
    setMobileNavOpen(false);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500 dark:text-slate-400">
        Loading BaitQuest Admin…
      </div>
    );
  }

  if (loadError || !status) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Could not load BaitQuest Admin
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 break-words">
                {loadError?.message || 'Admin API did not respond.'}
              </p>
              {loadError?.status === 404 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                  The reverse proxy returned 404 for <code className="font-mono">/api/admin/auth/status</code>. Ensure the gateway forwards <code className="font-mono">/api/admin/*</code> over HTTPS to <code className="font-mono">baitquest-runtime:8000</code>.
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => refreshStatus()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (inviteToken || !status.bootstrapped || !status.authenticated || !status.admin) {
    return (
      <AuthFlows
        bootstrapped={status.bootstrapped}
        inviteToken={inviteToken}
        onAuthenticated={handleAuthenticated}
        onClearInvite={handleClearInvite}
      />
    );
  }

  const pageTitles: Record<NavTab, string> = {
    overview: 'Overview',
    people: 'People & Invitations',
    campaigns: 'Campaigns & Reporting',
    settings: 'Settings',
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            BaitQuest
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleNavigate(id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <a
            href="/player/"
            className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span>Open Player Portal</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>

          <div className="px-3 pt-1">
            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
              {status.admin.full_name}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {status.admin.email}
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-bold text-slate-900 dark:text-slate-100">BaitQuest</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1 flex-1">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNavigate(id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                    activeTab === id
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </nav>
          </div>
          <div className="flex-1 bg-slate-950/40" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-2 -ml-2 text-slate-600 dark:text-slate-400"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline">Admin</span>
              <span className="hidden sm:inline mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {pageTitles[activeTab]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label="Toggle theme"
              onClick={() => setDark((d) => !d)}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto">
          {activeTab === 'overview' && <OverviewView onNavigate={handleNavigate} />}
          {activeTab === 'people' && <PeopleView />}
          {activeTab === 'campaigns' && <CampaignsView />}
          {activeTab === 'settings' && (
            <SettingsView initialSubTab={settingsSubTab} currentAdmin={status.admin} />
          )}
        </main>
      </div>
    </div>
  );
};
