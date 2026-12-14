import { Box, Button, Card, CardContent, Container, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requireSuperuser } from "../auth/route-permissions.server";
import { listAdminUsers } from "../content/admin-users.server";
import type { Route } from "./+types/_app.admin.users";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const search = (url.searchParams.get("q") || "").trim();
  const state = url.searchParams.get("state") || "all";
  return data(await listAdminUsers(request, page, search, state), { headers: { "cache-control": "no-store" } });
}

export default function AdminUsers() {
  const { users, count, page, page_count: pageCount, state, search } = useLoaderData<typeof loader>();
  const query = `state=${encodeURIComponent(state)}&q=${encodeURIComponent(search)}`;
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
      <Box><Typography variant="h4" component="h1">Users</Typography>
        <Typography color="text.secondary">{count} users in this view</Typography></Box>
      <Button component={Link} to="/manage/users/new" variant="contained">Add user</Button>
    </Stack>
    <Form method="get" action="/manage/users"><Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 3 }}>
      <TextField name="state" label="Account state" select defaultValue={state} size="small" sx={{ minWidth: 170 }}>
        <MenuItem value="all">All</MenuItem><MenuItem value="active">Active</MenuItem>
        <MenuItem value="inactive">Inactive</MenuItem><MenuItem value="staff">Staff</MenuItem>
        <MenuItem value="superusers">Superusers</MenuItem>
      </TextField>
      <TextField name="q" label="Search users" defaultValue={search} size="small" />
      <Button type="submit" variant="outlined">Filter</Button>
    </Stack></Form>
    <Stack spacing={2}>
      {users.map((user) => <Card key={user.id}><CardContent>
        <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" spacing={1}>
          <Box><Typography variant="h6">{user.username} <Typography component="span" color="text.secondary">#{user.id}</Typography></Typography>
            <Typography>{user.first_name} {user.last_name} · {user.email}</Typography>
            <Typography color="text.secondary" variant="body2">
              {user.is_active ? "Active" : "Inactive"} · {user.is_superuser ? "Superuser" : user.is_staff ? "Staff" : "Member"}
              {" · "}{user.session_count} live sessions · {user.auth_imported ? "Auth imported" : "Legacy only"}
            </Typography></Box>
          <Box><Button component={Link} to={`/manage/users/${user.id}`} variant="outlined">Manage user</Button></Box>
        </Stack>
      </CardContent></Card>)}
      {users.length === 0 && <Typography>No users found.</Typography>}
    </Stack>
    <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
      {page > 1 && <Button component={Link} to={`?${query}&page=${page - 1}`}>Previous</Button>}
      {page < pageCount && <Button component={Link} to={`?${query}&page=${page + 1}`}>Next</Button>}
    </Stack>
  </Container>;
}
