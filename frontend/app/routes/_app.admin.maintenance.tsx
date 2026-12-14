import { Box, Button, Card, CardContent, Container, Stack, Typography } from "@mui/material";
import { data, Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requireSuperuser } from "../auth/route-permissions.server";
import { getAdminMaintenance } from "../content/admin-maintenance.server";
import type { Route } from "./+types/_app.admin.maintenance";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  return data(await getAdminMaintenance(request), { headers: { "cache-control": "no-store" } });
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <Box><Typography color="text.secondary" variant="caption">{label}</Typography>
    <Typography variant="h6">{value}</Typography></Box>;
}

export default function AdminMaintenance() {
  const { reports_30_days: reports, mail, retention } = useLoaderData<typeof loader>();
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Typography variant="h4" component="h1" gutterBottom>Maintenance</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Current database counts and pending mail · read only</Typography>
    <Stack spacing={3}>
      <Card><CardContent><Typography variant="h6" gutterBottom>Moderation · last 30 days</Typography>
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(5, 1fr)" } }}>
          <Metric label="Reports" value={reports.total} /><Metric label="Pending" value={reports.pending} />
          <Metric label="Upheld" value={reports.upheld} /><Metric label="Rejected" value={reports.rejected} />
          <Metric label="Warnings" value={reports.warnings} />
        </Box>
        <Button component={Link} to="/reports" sx={{ mt: 2 }}>Review reports</Button>
      </CardContent></Card>
      <Card><CardContent><Typography variant="h6" gutterBottom>Mail outbox</Typography>
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(5, 1fr)" } }}>
          <Metric label="Pending" value={mail.pending} /><Metric label="Due" value={mail.due} />
          <Metric label="Retrying" value={mail.retrying} /><Metric label="Leased" value={mail.leased} />
          <Metric label="Delivered" value={mail.delivered} />
        </Box>
        <Typography color="text.secondary" sx={{ mt: 2 }}>
          Last delivery: {mail.last_delivered || "none"}. Pending jobs retry automatically when SMTP is configured.
        </Typography>
        <Stack spacing={1} sx={{ mt: 2 }}>
          {mail.pending_items.map((item) => <Box key={item.id} sx={{ p: 1, border: "1px solid", borderColor: "divider", overflowWrap: "anywhere" }}>
            <Typography variant="body2">#{item.id} · {item.subject} · {item.recipient}</Typography>
            <Typography variant="caption" color="text.secondary">
              Attempts: {item.attempts} · Next try: {item.available_at}
              {item.last_error ? ` · ${item.last_error}` : ""}
            </Typography>
          </Box>)}
          {mail.pending_items.length === 0 && <Typography>No pending mail.</Typography>}
        </Stack>
        <Button component={Link} to="/settings" sx={{ mt: 2 }}>Email settings</Button>
      </CardContent></Card>
      <Card><CardContent><Typography variant="h6" gutterBottom>Historical records</Typography>
        <Typography>{retention.read_notifications} read notifications older than 30 days</Typography>
        <Typography>{retention.moderation_actions} moderation actions older than 90 days</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          The former Django cleanup tasks are retired. These records are preserved until a retention policy is set.
        </Typography>
        <Button component={Link} to="/manage/records/actions" sx={{ mt: 2 }}>Inspect moderation actions</Button>
      </CardContent></Card>
      <Card><CardContent><Typography variant="h6" gutterBottom>Legacy scheduler</Typography>
        <Typography color="text.secondary">
          Celery beat schedules are archived for inspection. Current mail delivery uses the Node outbox worker;
          legacy group permissions and scheduled cleanup tasks are not used by the unified app.
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 2 }}>
          <Button component={Link} to="/manage/records/periodic-tasks">Inspect periodic tasks</Button>
          <Button component={Link} to="/manage/records/groups">Inspect legacy groups</Button>
        </Stack>
      </CardContent></Card>
    </Stack>
  </Container>;
}
