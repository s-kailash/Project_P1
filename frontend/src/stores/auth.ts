import { create } from 'zustand';
import type { User, WorkspaceSummary } from '../types';

const ACTIVE_WS_KEY = 'opshub.activeWorkspaceId';

function readStoredWorkspace(): string | null {
  try {
    return localStorage.getItem(ACTIVE_WS_KEY);
  } catch {
    return null;
  }
}

interface AuthState {
  /** Kept in memory only — never in localStorage — so XSS cannot read a persisted token. */
  accessToken: string | null;
  user: User | null;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  setAccessToken: (token: string | null) => void;
  setSession: (user: User, workspaces: WorkspaceSummary[]) => void;
  setActiveWorkspace: (id: string) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  workspaces: [],
  activeWorkspaceId: null,
  status: 'loading',

  setAccessToken: (accessToken) => set({ accessToken }),

  setSession: (user, workspaces) =>
    set((state) => {
      const preferred = state.activeWorkspaceId ?? readStoredWorkspace();
      const active = workspaces.find((w) => w.id === preferred)?.id ?? workspaces[0]?.id ?? null;
      return { user, workspaces, activeWorkspaceId: active, status: 'authenticated' };
    }),

  setActiveWorkspace: (id) => {
    try {
      localStorage.setItem(ACTIVE_WS_KEY, id);
    } catch {
      /* storage unavailable: preference just isn't remembered */
    }
    set({ activeWorkspaceId: id });
  },

  clear: () => set({ accessToken: null, user: null, workspaces: [], status: 'anonymous' }),
}));

export const useActiveWorkspace = () =>
  useAuthStore((s) => s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? null);
