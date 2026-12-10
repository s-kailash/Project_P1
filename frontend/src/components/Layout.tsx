import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useActiveWorkspace, useAuthStore } from '../stores/auth';
import { useCan } from '../hooks/queries';
import { useWorkspaceRealtime } from '../hooks/useRealtime';
import { authApi } from '../services/endpoints';
import { disconnectSocket } from '../services/socket';
import { RoleBadge } from './badges';

const nav: { to: string; label: string; permission?: string }[] = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/incidents', label: 'Incidents' },
  { to: '/services', label: 'Services' },
  { to: '/teams', label: 'Teams' },
  { to: '/members', label: 'Members' },
  { to: '/audit-logs', label: 'Audit log', permission: 'audit:read' },
  { to: '/webhooks', label: 'Webhooks', permission: 'webhook:manage' },
  { to: '/api-keys', label: 'API keys', permission: 'apikey:manage' },
  { to: '/settings', label: 'Settings' },
];

function NavItem({
  to,
  label,
  permission,
  onNavigate,
}: (typeof nav)[number] & { onNavigate: () => void }) {
  const allowed = useCan(permission ?? 'workspace:read');
  if (!allowed) return null;
  return (
    <NavLink
      to={to}
      onClick={onNavigate}
      className={({ isActive }) =>
        clsx(
          'block rounded-md px-3 py-2 text-sm font-medium',
          isActive
            ? 'bg-slate-800 text-white'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
        )
      }
    >
      {label}
    </NavLink>
  );
}

export function Layout() {
  useWorkspaceRealtime();
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, workspaces, setActiveWorkspace, clear } = useAuthStore();
  const active = useActiveWorkspace();

  const switchWorkspace = (id: string) => {
    if (id === '__new') return navigate('/onboarding');
    setActiveWorkspace(id);
    queryClient.removeQueries({ queryKey: ['ws'] });
    navigate('/dashboard');
  };

  const logout = async () => {
    await authApi.logout().catch(() => undefined);
    disconnectSocket();
    queryClient.clear();
    clear();
    navigate('/login');
  };

  const sidebar = (
    <div className="flex h-full flex-col gap-6 bg-slate-900 px-4 py-5">
      <div className="flex items-center gap-2 px-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 font-bold text-white">
          O
        </div>
        <span className="text-lg font-semibold text-white">OpsHub</span>
      </div>
      <div>
        <label
          htmlFor="ws-switch"
          className="px-2 text-xs font-medium uppercase tracking-wide text-slate-400"
        >
          Workspace
        </label>
        <select
          id="ws-switch"
          value={active?.id ?? ''}
          onChange={(e) => switchWorkspace(e.target.value)}
          className="mt-1 block w-full rounded-md border-0 bg-slate-800 px-3 py-2 text-sm text-white ring-1 ring-slate-700 focus:ring-2 focus:ring-indigo-500"
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
          <option value="__new">+ New workspace</option>
        </select>
      </div>
      <nav className="flex-1 space-y-1" aria-label="Main">
        {nav.map((item) => (
          <NavItem key={item.to} {...item} onNavigate={() => setMenuOpen(false)} />
        ))}
      </nav>
      <div className="border-t border-slate-800 pt-4">
        <p className="truncate px-2 text-sm font-medium text-white">{user?.name}</p>
        <p className="truncate px-2 text-xs text-slate-400">{user?.email}</p>
        <div className="mt-2 flex items-center justify-between px-2">
          {active && <RoleBadge role={active.role} />}
          <button
            type="button"
            onClick={logout}
            className="text-xs text-slate-300 hover:text-white"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-64 lg:block">{sidebar}</aside>
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="rounded p-1 text-slate-600"
            aria-label="Open menu"
          >
            ☰
          </button>
          <span className="font-semibold">{active?.name ?? 'OpsHub'}</span>
        </header>
        {user && !user.emailVerifiedAt && <VerifyBanner />}
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function VerifyBanner() {
  const [sent, setSent] = useState(false);
  return (
    <div className="bg-amber-50 px-4 py-2 text-center text-sm text-amber-800">
      Please verify your email address.{' '}
      {sent ? (
        'Verification email sent.'
      ) : (
        <button
          type="button"
          className="font-medium underline"
          onClick={() => authApi.resendVerification().then(() => setSent(true))}
        >
          Resend link
        </button>
      )}
    </div>
  );
}
