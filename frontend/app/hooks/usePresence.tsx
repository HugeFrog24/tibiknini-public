import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import UserContext from '../contexts/UserContext';

interface OnlineUser {
  user: string;
  is_online: boolean;
  status: 'online' | 'away';
}

interface PresenceValue {
  onlineUsers: OnlineUser[];
  isConnected: boolean;
}

const PresenceContext = createContext<PresenceValue>({ onlineUsers: [], isConnected: false });

export function PresenceProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading } = useContext(UserContext);
  const [statuses, setStatuses] = useState<Record<string, 'online' | 'away'>>({});
  const [isConnected, setIsConnected] = useState(false);
  const userId = !isLoading && isAuthenticated ? user?.id : undefined;

  useEffect(() => {
    if (userId == null) {
      setStatuses({});
      setIsConnected(false);
      return;
    }
    setStatuses({});
    setIsConnected(false);
    let active = true;
    let socket: WebSocket | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retry = 0;

    function connect() {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${window.location.host}/ws/presence/`);
      socket.onopen = () => {
        if (!active) return;
        retry = 0;
        setIsConnected(true);
        socket?.send(JSON.stringify({ type: 'presence', status: document.hidden ? 'away' : 'online' }));
      };
      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'presence_snapshot' && Array.isArray(message.users)) {
            const next: Record<string, 'online' | 'away'> = {};
            for (const item of message.users) {
              if (Number.isSafeInteger(item.user_id) && item.user_id > 0 &&
                  (item.status === 'online' || item.status === 'away')) {
                next[String(item.user_id)] = item.status;
              }
            }
            setStatuses(next);
          } else if (message.type === 'presence_update' && Number.isSafeInteger(message.user_id) && message.user_id > 0) {
            setStatuses((previous) => {
              const next = { ...previous };
              if (message.status === 'online' || message.status === 'away') next[String(message.user_id)] = message.status;
              else if (message.status === 'offline') delete next[String(message.user_id)];
              return next;
            });
          }
        } catch (error) {
          console.error('Invalid presence message:', error);
        }
      };
      socket.onclose = () => {
        if (!active) return;
        setIsConnected(false);
        setStatuses({});
        retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(retry++, 5)));
      };
      socket.onerror = () => setIsConnected(false);
    }

    function onVisibilityChange() {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'presence', status: document.hidden ? 'away' : 'online' }));
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    connect();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      socket?.close();
    };
  }, [userId]);

  const onlineUsers = useMemo(() => Object.entries(statuses)
    .map(([user, status]) => ({ user, status, is_online: true }))
    .sort((a, b) => Number(a.user) - Number(b.user)), [statuses]);
  const value = useMemo(() => ({ onlineUsers, isConnected }), [onlineUsers, isConnected]);
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

export default function usePresence() {
  return useContext(PresenceContext);
}
