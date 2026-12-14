import { Box, Button, Card, CardContent, Container, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requireSuperuser } from "../auth/route-permissions.server";
import { listAdminRecords } from "../content/admin-records.server";
import type { Route } from "./+types/_app.admin.records.$kind";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  return data(await listAdminRecords(request, params.kind || "", page,
    (url.searchParams.get("q") || "").trim()), { headers: { "cache-control": "no-store" } });
}

function display(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function label(key: string) {
  return key.replace(/_/g, " ");
}

export default function AdminRecords() {
  const { kind, title, columns, kinds, count, page, page_count: pageCount, search, rows } = useLoaderData<typeof loader>();
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Typography variant="h4" component="h1" gutterBottom>{title}</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>{count} records in this view · read only</Typography>
    <TextField select label="Record type" value={kind} onChange={(event) => {
      window.location.assign(`/manage/records/${event.target.value}`);
    }} size="small" sx={{ mb: 3, minWidth: 240 }}>
      {kinds.map((entry) => <MenuItem key={entry.kind} value={entry.kind}>{entry.title}</MenuItem>)}
    </TextField>
    <Form method="get" action={`/manage/records/${kind}`}><Stack direction="row" spacing={1} sx={{ mb: 3 }}>
      <TextField name="q" label={`Search ${title.toLowerCase()}`} defaultValue={search} size="small" />
      <Button type="submit" variant="outlined">Search</Button>
    </Stack></Form>
    <Stack spacing={2}>
      {rows.map((row) => <Card key={String(row.id)}><CardContent>
        <Box sx={{ display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" } }}>
          {columns.map((column) => <Box key={column} sx={{ minWidth: 0 }}>
            <Typography color="text.secondary" variant="caption" sx={{ textTransform: "capitalize" }}>{label(column)}</Typography>
            <Typography sx={{ overflowWrap: "anywhere" }}>
              {display(row[column]).slice(0, 200)}{display(row[column]).length > 200 ? "…" : ""}
            </Typography>
          </Box>)}
        </Box>
        <Button component={Link} to={`/manage/records/${kind}/${row.id}`} sx={{ mt: 2 }}>Inspect record</Button>
      </CardContent></Card>)}
      {rows.length === 0 && <Typography>No records found.</Typography>}
    </Stack>
    <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
      {page > 1 && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page - 1}`}>Previous</Button>}
      {page < pageCount && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page + 1}`}>Next</Button>}
    </Stack>
  </Container>;
}
