import { Alert, Box, Button, Card, CardContent, Container, FormControl, MenuItem, Select, TextField, Typography } from "@mui/material";
import { data, Form, Link, useActionData, useLoaderData, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireSameOrigin } from "../auth/account.server";
import { requireStaff } from "../auth/route-permissions.server";
import { listContactMessages, readBoundedText, setContactMessageStatus } from "../content/site-communication.server";
import type { Route } from "./+types/_app.contact.inbox";

export const middleware: Route.MiddlewareFunction[] = [requireStaff];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const status = url.searchParams.get("status") || "OPEN";
  const search = (url.searchParams.get("q") || "").trim();
  return data(await listContactMessages(request, page, status, search), { headers: { "cache-control": "no-store" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  requireSameOrigin(request);
  if (!(request.headers.get("content-type") || "").startsWith("application/x-www-form-urlencoded")) {
    throw new Response("Expected form data", { status: 415 });
  }
  const body = await readBoundedText(request, 1024);
  const form = new URLSearchParams(body);
  const id = Number(form.get("id"));
  await setContactMessageStatus(request, id, form.get("status") || "");
  return data({ success: true }, { headers: { "cache-control": "no-store" } });
}

export default function ContactInbox() {
  const { messages, hasMore, page, status, search } = useLoaderData<typeof loader>();
  const actionResult = useActionData<typeof action>();
  return <Container maxWidth="md" sx={{ py: 4 }}>
    <Typography variant="h4" component="h1" gutterBottom>Contact inbox</Typography>
    {actionResult?.success && <Alert severity="success" sx={{ mb: 2 }}>Message status saved.</Alert>}
    <Form method="get"><FormControl sx={{ mb: 3, minWidth: 180 }}>
      <Select key={status} name="status" defaultValue={status} inputProps={{ "aria-label": "Message status" }}>
        <MenuItem value="OPEN">Open</MenuItem><MenuItem value="CLOSED">Closed</MenuItem><MenuItem value="ALL">All</MenuItem>
      </Select>
    </FormControl> <TextField name="q" label="Search messages" defaultValue={search} sx={{ mb: 3, mr: 1 }} />
      <Button type="submit" variant="outlined">Filter</Button></Form>
    <Box sx={{ display: "grid", gap: 2 }}>
      {messages.map((item) => <Card key={item.id}><CardContent>
        <Typography variant="h6">{item.subject}</Typography>
        <Typography color="text.secondary">From {item.name} &lt;{item.email}&gt; · {new Date(item.created_at).toLocaleString()} · {item.status}</Typography>
        <Typography color="text.secondary">IP {item.ip_address} · Updated {new Date(item.updated_at).toLocaleString()}</Typography>
        <Typography sx={{ whiteSpace: "pre-wrap", mt: 2 }}>{item.message}</Typography>
        <Form method="post" style={{ marginTop: 16 }}>
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="status" value={item.status === "OPEN" ? "CLOSED" : "OPEN"} />
          <Button type="submit" variant="outlined">{item.status === "OPEN" ? "Close" : "Reopen"}</Button>
        </Form>
      </CardContent></Card>)}
      {messages.length === 0 && <Typography>No messages in this view.</Typography>}
    </Box>
    <Box sx={{ display: "flex", gap: 2, mt: 3 }}>
      {page > 1 && <Button component={Link} to={`?status=${status}&q=${encodeURIComponent(search)}&page=${page - 1}`}>Previous</Button>}
      {hasMore && <Button component={Link} to={`?status=${status}&q=${encodeURIComponent(search)}&page=${page + 1}`}>Next</Button>}
    </Box>
  </Container>;
}
