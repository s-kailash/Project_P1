import type { ReactNode } from 'react';
import { useAuthStore } from '../../stores/auth';
import { authApi } from '../../services/endpoints';

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-8 flex items-center gap-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-lg font-bold text-white">
          O
        </div>
        <span className="text-2xl font-semibold">OpsHub</span>
      </div>
      <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-lg font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-6 text-sm text-slate-600">{footer}</div>}
    </div>
  );
}

/** After login/register: store the token in memory and load the session. */
export async function startSession(accessToken: string) {
  const store = useAuthStore.getState();
  store.setAccessToken(accessToken);
  const me = await authApi.me();
  store.setSession(me.user, me.workspaces);
  return me;
}
