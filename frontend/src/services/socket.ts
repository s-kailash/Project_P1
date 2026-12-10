import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '../stores/auth';
import { refreshAccessToken } from './api';

let socket: Socket | null = null;

/**
 * One shared Socket.IO connection per tab. The auth callback runs on every
 * (re)connection, so reconnects always use the latest access token.
 */
export function getSocket(): Socket {
  if (!socket) {
    socket = io({
      path: '/socket.io',
      transports: ['websocket'],
      autoConnect: false,
      auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
    });
    socket.on('connect_error', async (err) => {
      if (err.message === 'UNAUTHORIZED') {
        // Access token likely expired: refresh, then let socket.io retry.
        if (await refreshAccessToken()) socket?.connect();
      }
    });
  }
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
}
