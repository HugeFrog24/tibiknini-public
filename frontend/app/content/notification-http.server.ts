import { NotificationInputError } from "./notifications.server";

export const PRIVATE_JSON = { "cache-control": "private, no-store" };

export function notificationError(error: unknown) {
  if (error instanceof NotificationInputError) {
    return Response.json({ error: "Invalid notification request", fields: error.fields },
      { status: error.status, headers: PRIVATE_JSON });
  }
  if (error instanceof Response) return Response.json({ error: error.statusText || "Request failed" }, {
    status: error.status, headers: PRIVATE_JSON,
  });
  console.error("Notification request failed:", error);
  return Response.json({ error: "Notifications are temporarily unavailable" },
    { status: 503, headers: PRIVATE_JSON });
}
