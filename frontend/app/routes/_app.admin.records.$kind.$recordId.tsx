import { Box, Button, Card, CardContent, Container, Typography } from "@mui/material";
import { data, Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requireSuperuser } from "../auth/route-permissions.server";
import { getAdminRecord } from "../content/admin-records.server";
import type { Route } from "./+types/_app.admin.records.$kind.$recordId";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  return data(await getAdminRecord(request, params.kind || "", params.recordId || ""),
    { headers: { "cache-control": "no-store" } });
}

function display(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

export default function AdminRecordDetail() {
  const { kind, title, id, fields } = useLoaderData<typeof loader>();
  return <Container maxWidth="md" sx={{ py: 4 }}>
    <Button component={Link} to={`/manage/records/${kind}`} sx={{ mb: 2 }}>Back to {title.toLowerCase()}</Button>
    <Typography variant="h4" component="h1" gutterBottom>{title} #{id}</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Archived record · read only</Typography>
    <Card><CardContent>
      {Object.entries(fields).map(([key, value]) => <Box key={key} sx={{ py: 1, borderBottom: "1px solid", borderColor: "divider" }}>
        <Typography color="text.secondary" variant="caption" sx={{ textTransform: "capitalize" }}>{key.replace(/_/g, " ")}</Typography>
        <Typography component="pre" sx={{ my: 0.5, font: "inherit", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {display(value)}
        </Typography>
        {(key === "user_id" || key === "recipient_id" || key === "author_id" || key === "follower_id" ||
          key === "following_id" || key === "actor_id" || key === "performed_by_id" || key === "issued_by_id") &&
          value != null && <Button component={Link} to={`/manage/users/${value}`} size="small">Manage user</Button>}
      </Box>)}
    </CardContent></Card>
  </Container>;
}
