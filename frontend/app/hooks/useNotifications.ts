import { useState, useEffect, useCallback, useRef } from "react";
import { useRevalidator } from "react-router";
import type { NotificationItem } from "../content/notifications.server";

type NotificationStats = {
  total_count: number; unread_count: number; read_count: number;
  recent_count: number; by_type: Record<string, number>;
};

async function requestJson<T>(path: string, method = "GET", body?: object): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Notification request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export const useNotifications = () => {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listSequence = useRef(0);
  const countSequence = useRef(0);
  const revalidator = useRevalidator();

  const fetchNotifications = useCallback(async (unreadOnly = false, limit = 10) => {
    const sequence = ++listSequence.current;
    setIsLoading(true);
    try {
      const params = new URLSearchParams({ page_size: String(limit) });
      if (unreadOnly) params.set("unread_only", "true");
      const data = await requestJson<{ results: NotificationItem[] }>(`/account/notifications?${params}`);
      if (sequence === listSequence.current) {
        setNotifications(data.results);
        setError(null);
      }
    } catch (cause) {
      if (sequence === listSequence.current) setError("Failed to fetch notifications");
      console.error("Error fetching notifications:", cause);
    } finally {
      if (sequence === listSequence.current) setIsLoading(false);
    }
  }, []);

  const fetchUnreadCount = useCallback(async () => {
    const sequence = ++countSequence.current;
    try {
      const data = await requestJson<{ unread_count: number }>("/account/notifications/unread-count");
      if (sequence === countSequence.current) setUnreadCount(data.unread_count);
    } catch (cause) {
      console.error("Error fetching unread count:", cause);
    }
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([fetchNotifications(false, 10), fetchUnreadCount()]);
    revalidator.revalidate();
  }, [fetchNotifications, fetchUnreadCount, revalidator]);

  const mutate = useCallback(async (path: string, method: string, body: object) => {
    try {
      await requestJson(path, method, body);
      await refresh();
      return true;
    } catch (cause) {
      setError("Notification change failed");
      console.error("Notification change failed:", cause);
      return false;
    }
  }, [refresh]);

  const markAsRead = useCallback((id: number) =>
    mutate(`/account/notifications/${id}`, "PATCH", { is_read: true }), [mutate]);
  const markAllAsRead = useCallback(() =>
    mutate("/account/notifications/bulk", "POST", {}), [mutate]);
  const deleteNotification = useCallback((id: number) =>
    mutate(`/account/notifications/${id}`, "DELETE", {}), [mutate]);
  const clearAllNotifications = useCallback(() =>
    mutate("/account/notifications/bulk", "DELETE", { scope: "all" }), [mutate]);
  const clearReadNotifications = useCallback(() =>
    mutate("/account/notifications/bulk", "DELETE", { scope: "read" }), [mutate]);
  const fetchStats = useCallback(async (): Promise<NotificationStats | null> => {
    try { return await requestJson<NotificationStats>("/account/notifications/stats"); }
    catch (cause) { console.error("Error fetching notification stats:", cause); return null; }
  }, []);

  useEffect(() => {
    fetchUnreadCount();
    const interval = window.setInterval(fetchUnreadCount, 30_000);
    const changed = () => { fetchUnreadCount(); fetchNotifications(false, 10); };
    window.addEventListener("notifications:changed", changed);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("notifications:changed", changed);
      listSequence.current++;
      countSequence.current++;
    };
  }, [fetchUnreadCount, fetchNotifications]);

  return { notifications, unreadCount, isLoading, error, fetchNotifications,
    fetchUnreadCount, markAsRead, markAllAsRead, deleteNotification,
    fetchStats, clearAllNotifications, clearReadNotifications };
};
