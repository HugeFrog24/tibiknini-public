import * as React from "react";
import { Link, redirect, useFetcher, useLoaderData, useNavigate, type LoaderFunctionArgs } from "react-router";
import { Alert, Box, Button, Card, CardContent, Container, Pagination, Stack, Typography } from "@mui/material";
import { toast } from "react-toastify";
import { listNotifications, notificationStats, type NotificationItem } from "../content/notifications.server";

type ActionData = { success?: boolean; error?: string };

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  let notifications;
  try { notifications = await listNotifications(request); }
  catch (error) {
    if (error instanceof Response && error.status === 404 && url.searchParams.has("page")) {
      throw redirect(url.searchParams.get("unread_only") === "true" ?
        "/notifications?unread_only=true" : "/notifications");
    }
    throw error;
  }
  const stats = await notificationStats(request);
  return { notifications, stats, page: Number(url.searchParams.get("page") || 1),
    unreadOnly: url.searchParams.get("unread_only") === "true" };
}

export default function NotificationsPage() {
  const { notifications, stats, page, unreadOnly } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<ActionData>();
  const [error, setError] = React.useState("");
  const handled = React.useRef<ActionData | undefined>(undefined);
  const pending = fetcher.state !== "idle";

  React.useEffect(() => {
    const data = fetcher.data;
    if (pending || !data || data === handled.current) return;
    handled.current = data;
    if (data.success) {
      setError("");
      window.dispatchEvent(new Event("notifications:changed"));
      toast.success("Notifications updated.");
    } else setError(data.error || "Notification change failed");
  }, [fetcher.data, pending]);

  function submit(path: string, method: "patch" | "post" | "delete",
    body: Record<string, string | number | boolean>) {
    if (pending) return;
    setError("");
    fetcher.submit(body, { method, encType: "application/json", action: path });
  }

  function itemAction(item: NotificationItem, method: "patch" | "delete",
    body: Record<string, string | number | boolean>) {
    submit(`/account/notifications/${item.id}`, method, body);
  }

  const pageLink = (next: number) => `/notifications?page=${next}${unreadOnly ? "&unread_only=true" : ""}`;
  return <Container maxWidth="md" sx={{ py: 3 }}>
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, mb: 3 }}>
      <Box>
        <Typography variant="h4" component="h1">Notifications</Typography>
        <Typography variant="body2" color="text.secondary">{stats.unread_count} unread of {stats.total_count}</Typography>
      </Box>
      <Button component={Link} to="/notifications/preferences" variant="outlined">Preferences</Button>
    </Box>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: "wrap" }}>
      <Button component={Link} to="/notifications" variant={unreadOnly ? "outlined" : "contained"}>All</Button>
      <Button component={Link} to="/notifications?unread_only=true" variant={unreadOnly ? "contained" : "outlined"}>Unread</Button>
      <Button disabled={pending || stats.unread_count === 0} onClick={() => submit("/account/notifications/bulk", "post", {})}>
        Mark all read
      </Button>
      <Button disabled={pending || stats.read_count === 0} onClick={() => submit("/account/notifications/bulk", "delete", { scope: "read" })}>
        Clear read
      </Button>
      <Button disabled={pending || stats.total_count === 0} color="error" onClick={() => {
        if (window.confirm("Delete all your notifications?")) {
          submit("/account/notifications/bulk", "delete", { scope: "all" });
        }
      }}>Clear all</Button>
    </Stack>
    {notifications.results.length === 0 ? <Alert severity="info">No notifications found.</Alert> :
      <Stack spacing={2}>
        {notifications.results.map((item) => <Card key={item.id} sx={{ bgcolor: item.is_read ? undefined : "action.hover" }}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
              <Box>
                <Typography variant="h6">{item.title}</Typography>
                <Typography variant="body2" color="text.secondary">{item.notification_type_display} · {item.time_since}</Typography>
                {item.message && <Typography sx={{ mt: 1 }}>{item.message}</Typography>}
                {item.actor && <Typography variant="body2">From {item.actor.username}</Typography>}
              </Box>
              {!item.is_read && <Typography color="primary.main">New</Typography>}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              {item.content_url && <Button component={Link} to={item.content_url}>Open content</Button>}
              <Button disabled={pending} onClick={() => itemAction(item, "patch", { is_read: !item.is_read })}>
                Mark {item.is_read ? "unread" : "read"}
              </Button>
              <Button disabled={pending} color="error" onClick={() => itemAction(item, "delete", {})}>Delete</Button>
            </Stack>
          </CardContent>
        </Card>)}
      </Stack>}
    {notifications.page_count > 1 && <Box sx={{ display: "flex", justifyContent: "center", mt: 3 }}>
      <Pagination count={notifications.page_count} page={page}
        onChange={(_, next) => navigate(pageLink(next))} />
    </Box>}
  </Container>;
}
