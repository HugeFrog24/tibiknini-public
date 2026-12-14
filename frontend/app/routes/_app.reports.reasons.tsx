import * as React from "react";
import { Link, useFetcher, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { Alert, Box, Button, Card, CardContent, Checkbox, Container,
  FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { toast } from "react-toastify";
import { listStaffReasons } from "../content/staff-moderation.server";

type Reason = { id: number; name: string; description: string; is_active: boolean; report_count: number };
type ActionData = { status?: string; error?: string; fields?: Record<string, string> };

export async function loader({ request }: LoaderFunctionArgs) {
  return { reasons: await listStaffReasons(request) };
}

function reasonError(data: ActionData) {
  return data.fields?.name || data.fields?.description || data.fields?.is_active || data.error || "Reason could not be saved";
}

function CreateReason() {
  const fetcher = useFetcher<ActionData>();
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [active, setActive] = React.useState(true);
  const [error, setError] = React.useState("");
  const handled = React.useRef<ActionData | undefined>(undefined);
  const pending = fetcher.state !== "idle";
  React.useEffect(() => {
    const data = fetcher.data;
    if (pending || !data || data === handled.current) return;
    handled.current = data;
    if (data.status === "completed") {
      setName("");
      setDescription("");
      setActive(true);
      setError("");
      toast.success("Reason created.");
    } else setError(reasonError(data));
  }, [fetcher.data, pending]);

  function submit() {
    if (!name.trim() || pending) return;
    setError("");
    fetcher.submit({ name: name.trim(), description: description.trim(), is_active: active }, {
      method: "post", encType: "application/json", action: "/content/moderation/reasons",
    });
  }

  return <Card><CardContent>
    <Typography variant="h6" sx={{ mb: 2 }}>Add a reason</Typography>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    <Stack spacing={2}>
      <TextField label="Reason name" value={name} onChange={(event) => setName(event.target.value)}
        disabled={pending} inputProps={{ maxLength: 100 }} />
      <TextField label="Description" value={description}
        onChange={(event) => setDescription(event.target.value)} disabled={pending} multiline rows={2} />
      <FormControlLabel control={<Checkbox checked={active} onChange={(event) => setActive(event.target.checked)}
        disabled={pending} />} label="Active" />
      <Box><Button variant="contained" onClick={submit} disabled={!name.trim() || pending}>
        {pending ? "Saving..." : "Add reason"}
      </Button></Box>
    </Stack>
  </CardContent></Card>;
}

function ReasonRow({ reason }: { reason: Reason }) {
  const fetcher = useFetcher<ActionData>();
  const [name, setName] = React.useState(reason.name);
  const [description, setDescription] = React.useState(reason.description);
  const [active, setActive] = React.useState(reason.is_active);
  const [error, setError] = React.useState("");
  const handled = React.useRef<ActionData | undefined>(undefined);
  const pending = fetcher.state !== "idle";

  React.useEffect(() => {
    setName(reason.name);
    setDescription(reason.description);
    setActive(reason.is_active);
  }, [reason.name, reason.description, reason.is_active]);

  React.useEffect(() => {
    const data = fetcher.data;
    if (pending || !data || data === handled.current) return;
    handled.current = data;
    if (data.status === "completed") {
      setError("");
      toast.success("Reason saved.");
    } else setError(reasonError(data));
  }, [fetcher.data, pending]);

  function submit() {
    if (!name.trim() || pending) return;
    setError("");
    fetcher.submit({ name: name.trim(), description: description.trim(), is_active: active }, {
      method: "patch", encType: "application/json",
      action: `/content/moderation/reasons/${reason.id}`,
    });
  }

  return <Card><CardContent>
    <Typography variant="subtitle1" sx={{ mb: 1 }}>Reason #{reason.id} · {reason.report_count} reports</Typography>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    <Stack spacing={2}>
      <TextField label={`Name for reason ${reason.id}`} value={name}
        onChange={(event) => setName(event.target.value)} disabled={pending} inputProps={{ maxLength: 100 }} />
      <TextField label={`Description for reason ${reason.id}`} value={description}
        onChange={(event) => setDescription(event.target.value)} disabled={pending} multiline rows={2} />
      <FormControlLabel control={<Checkbox checked={active} onChange={(event) => setActive(event.target.checked)}
        disabled={pending} />} label="Active" />
      <Box><Button variant="outlined" onClick={submit} disabled={!name.trim() || pending}>
        {pending ? "Saving..." : "Save reason"}
      </Button></Box>
    </Stack>
  </CardContent></Card>;
}

export default function ReportReasonsPage() {
  const { reasons } = useLoaderData<typeof loader>();
  return <Container maxWidth="md" sx={{ py: 3 }}>
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 3 }}>
      <Typography variant="h4" component="h1">Report reasons</Typography>
      <Button component={Link} to="/reports">Back to reports</Button>
    </Box>
    <Stack spacing={2}>
      <CreateReason />
      {reasons.map((reason) => <ReasonRow reason={reason} key={reason.id} />)}
    </Stack>
  </Container>;
}
