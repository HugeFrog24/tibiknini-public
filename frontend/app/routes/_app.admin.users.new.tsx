import { Alert, Box, Button, Card, CardContent, Container, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, redirect, useActionData, type ActionFunctionArgs } from "react-router";
import { AccountInputError, requireSameOrigin } from "../auth/account.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { readAdminForm } from "../content/admin-content.server";
import { createAdminUser } from "../content/admin-users.server";
import type { Route } from "./+types/_app.admin.users.new";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    const form = await readAdminForm(request,
      ["username", "email", "first_name", "last_name", "password", "password2"]);
    const input = Object.fromEntries(form);
    const created = await createAdminUser(request, input);
    return redirect(`/manage/users/${created.id}`);
  } catch (error) {
    if (error instanceof AccountInputError) return data({ error: Object.values(error.fields).join("; ") },
      { status: error.status });
    if (error instanceof Response) return data({ error: await error.text() }, { status: error.status });
    console.error("User creation failed:", error);
    return data({ error: "Could not create user" }, { status: 503 });
  }
}

export default function AdminNewUser() {
  const result = useActionData<typeof action>();
  return <Container maxWidth="sm" sx={{ py: 4 }}>
    <Button component={Link} to="/manage/users" sx={{ mb: 2 }}>Back to users</Button>
    <Typography variant="h4" component="h1" gutterBottom>Add user</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>
      New users start as members. You can grant staff access after creation.
    </Typography>
    {result?.error && <Alert severity="error" sx={{ mb: 2 }}>{result.error}</Alert>}
    <Card><CardContent><Form method="post" action="/manage/users/new"><Stack spacing={2}>
      <TextField name="username" label="Username" required inputProps={{ maxLength: 30 }} />
      <TextField name="email" label="Email" type="email" required />
      <TextField name="first_name" label="First name" required inputProps={{ maxLength: 150 }} />
      <TextField name="last_name" label="Last name" required inputProps={{ maxLength: 150 }} />
      <TextField name="password" label="Initial password" type="password" required />
      <TextField name="password2" label="Confirm password" type="password" required />
      <Box><Button type="submit" variant="contained">Create user</Button></Box>
    </Stack></Form></CardContent></Card>
  </Container>;
}
