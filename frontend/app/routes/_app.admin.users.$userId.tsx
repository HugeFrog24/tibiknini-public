import { Alert, Box, Button, Card, CardContent, Checkbox, Container, FormControlLabel,
  Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useActionData, useLoaderData,
  type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireSameOrigin } from "../auth/account.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { readAdminForm } from "../content/admin-content.server";
import { AdminUserInputError, getAdminUser, saveAdminUser, setAdminUserPassword } from "../content/admin-users.server";
import type { Route } from "./+types/_app.admin.users.$userId";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  return data({ user: await getAdminUser(request, params.userId || "") },
    { headers: { "cache-control": "no-store" } });
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    const form = await readAdminForm(request, ["intent", "username", "email", "first_name",
      "last_name", "bio", "is_active", "is_staff", "is_superuser", "password", "password2"]);
    const intent = form.get("intent");
    if (intent === "save") await saveAdminUser(request, params.userId || "", {
      username: form.get("username"), email: form.get("email"), first_name: form.get("first_name"),
      last_name: form.get("last_name"), bio: form.get("bio"),
      is_active: form.has("is_active"), is_staff: form.has("is_staff"),
      is_superuser: form.has("is_superuser"),
    });
    else if (intent === "password") {
      if (form.get("password") !== form.get("password2")) {
        throw new AdminUserInputError({ password2: "Passwords must match" });
      }
      await setAdminUserPassword(request, params.userId || "", form.get("password"));
    } else throw new AdminUserInputError({ intent: "Choose an action" });
    return data({ success: true, intent, error: "" }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AdminUserInputError) return data({ success: false, intent: "",
      error: Object.values(error.fields).join("; ") }, { status: error.status });
    if (error instanceof Response) return data({ success: false, intent: "", error: await error.text() },
      { status: error.status });
    console.error("User administration failed:", error);
    return data({ success: false, intent: "", error: "Could not save user" }, { status: 503 });
  }
}

export default function AdminUserDetail() {
  const { user } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const path = `/manage/users/${user.id}`;
  return <Container maxWidth="md" sx={{ py: 4 }}>
    <Button component={Link} to="/manage/users" sx={{ mb: 2 }}>Back to users</Button>
    <Typography variant="h4" component="h1" gutterBottom>Manage {user.username}</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>
      User #{user.id} · joined {user.date_joined.slice(0, 10)} · {user.session_count} live sessions ·
      {" "}{user.auth_imported ? "Better Auth imported" : "Legacy user awaiting import"}
    </Typography>
    {result?.error && <Alert severity="error" sx={{ mb: 2 }}>{result.error}</Alert>}
    {result?.success && <Alert severity="success" sx={{ mb: 2 }}>
      {result.intent === "password" ? "Password changed and sessions revoked." : "User saved."}
    </Alert>}
    <Card key={`${user.id}:${user.username}:${user.email}:${user.is_active}:${user.is_staff}:${user.is_superuser}:${user.bio}`} sx={{ mb: 3 }}>
      <CardContent><Typography variant="h6" gutterBottom>Identity and access</Typography>
        <Form method="post" action={path}><Stack spacing={2}>
          <TextField name="username" label="Username" defaultValue={user.username} required inputProps={{ maxLength: 30 }} />
          <TextField name="email" label="Email" type="email" defaultValue={user.email} required />
          <TextField name="first_name" label="First name" defaultValue={user.first_name} inputProps={{ maxLength: 150 }} />
          <TextField name="last_name" label="Last name" defaultValue={user.last_name} inputProps={{ maxLength: 150 }} />
          <TextField name="bio" label="Bio" defaultValue={user.bio} multiline minRows={2} inputProps={{ maxLength: 256 }} />
          {user.editing_self ? <>
            <Typography color="text.secondary">Your own access cannot be changed here.</Typography>
            {user.is_active && <input type="hidden" name="is_active" value="on" />}
            {user.is_staff && <input type="hidden" name="is_staff" value="on" />}
            {user.is_superuser && <input type="hidden" name="is_superuser" value="on" />}
          </> : <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <FormControlLabel control={<Checkbox name="is_active" defaultChecked={user.is_active} />} label="Active" />
            <FormControlLabel control={<Checkbox name="is_staff" defaultChecked={user.is_staff} />} label="Staff" />
            <FormControlLabel control={<Checkbox name="is_superuser" defaultChecked={user.is_superuser} />} label="Superuser" />
          </Stack>}
          <Box><Button type="submit" name="intent" value="save" variant="contained">Save user</Button></Box>
        </Stack></Form>
      </CardContent>
    </Card>
    <Card><CardContent><Typography variant="h6" gutterBottom>Set password</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Setting a password signs this user out on every device. Share the password through a private channel.
      </Typography>
      <Form method="post" action={path}><Stack spacing={2}>
        <TextField name="password" label="New password" type="password" required />
        <TextField name="password2" label="Confirm new password" type="password" required />
        <Box><Button type="submit" name="intent" value="password" variant="outlined">Set password</Button></Box>
      </Stack></Form>
    </CardContent></Card>
  </Container>;
}
