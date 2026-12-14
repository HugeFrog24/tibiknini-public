import * as React from "react";
import { Link, useFetcher, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { Alert, Box, Button, Card, CardContent, Checkbox, Container, FormControlLabel,
  MenuItem, Stack, TextField, Typography } from "@mui/material";
import { toast } from "react-toastify";
import { getNotificationPreferences, type NotificationPreferences } from "../content/notifications.server";

const groups = [
  { title: "Email", fields: [
    ["email_comments", "Comments"], ["email_follows", "Follows"], ["email_likes", "Likes"],
    ["email_system", "System messages"], ["email_digest", "Digest"],
  ] },
  { title: "In-app", fields: [
    ["inapp_comments", "Comments"], ["inapp_follows", "Follows"],
    ["inapp_likes", "Likes"], ["inapp_system", "System messages"],
  ] },
  { title: "Push (future)", fields: [
    ["push_comments", "Comments"], ["push_follows", "Follows"],
    ["push_likes", "Likes"], ["push_system", "System messages"],
  ] },
] as const;
type BooleanKey = Exclude<keyof NotificationPreferences, "digest_frequency">;
type ActionData = NotificationPreferences & { error?: string; fields?: Record<string, string> };

export async function loader({ request }: LoaderFunctionArgs) {
  return { preferences: await getNotificationPreferences(request) };
}

export default function NotificationPreferencesPage() {
  const { preferences } = useLoaderData<typeof loader>();
  const [values, setValues] = React.useState(preferences);
  const [error, setError] = React.useState("");
  const fetcher = useFetcher<ActionData>();
  const handled = React.useRef<ActionData | undefined>(undefined);
  const pending = fetcher.state !== "idle";

  React.useEffect(() => setValues(preferences), [preferences]);
  React.useEffect(() => {
    const data = fetcher.data;
    if (pending || !data || data === handled.current) return;
    handled.current = data;
    if (data.error) setError(Object.values(data.fields || {})[0] || data.error);
    else {
      setError("");
      toast.success("Notification preferences saved.");
    }
  }, [fetcher.data, pending]);

  function save() {
    if (pending) return;
    const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      value !== preferences[key as keyof NotificationPreferences]));
    if (!Object.keys(changed).length) return;
    setError("");
    fetcher.submit(changed, { method: "patch", encType: "application/json",
      action: "/account/notification-preferences" });
  }

  return <Container maxWidth="md" sx={{ py: 3 }}>
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 3 }}>
      <Typography variant="h4" component="h1">Notification preferences</Typography>
      <Button component={Link} to="/notifications">Back to notifications</Button>
    </Box>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    <Stack spacing={2}>
      {groups.map((group) => <Card key={group.title}><CardContent>
        <Typography variant="h6">{group.title}</Typography>
        <Stack>
          {group.fields.map(([key, label]) => <FormControlLabel key={key} label={label}
            control={<Checkbox checked={values[key as BooleanKey]}
              onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.checked }))}
              disabled={pending} />} />)}
        </Stack>
      </CardContent></Card>)}
      <Card><CardContent>
        <TextField select label="Digest frequency" value={values.digest_frequency} fullWidth
          onChange={(event) => setValues((current) => ({ ...current,
            digest_frequency: event.target.value as NotificationPreferences["digest_frequency"] }))}>
          {["daily", "weekly", "monthly", "never"].map((value) =>
            <MenuItem key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</MenuItem>)}
        </TextField>
      </CardContent></Card>
      <Box><Button variant="contained" disabled={pending} onClick={save}>
        {pending ? "Saving..." : "Save preferences"}
      </Button></Box>
    </Stack>
  </Container>;
}
