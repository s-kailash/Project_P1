import type { Role } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      /** Set by authenticate(). */
      auth?: {
        userId: string;
        sessionId?: string;
        apiKey?: { id: string; workspaceId: string; role: Role };
      };
      /** Set by resolveWorkspace() after membership has been verified server-side. */
      workspace?: { id: string; role: Role };
    }
  }
}

export {};
