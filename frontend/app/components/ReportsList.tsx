import * as React from "react";
import { Link, useFetcher, useNavigate } from "react-router";
import {
  Alert, Box, Button, Card, CardContent, Container, Dialog, DialogActions,
  DialogContent, DialogTitle, FormControl, InputLabel, MenuItem, Pagination,
  Select, Stack, TextField, Typography,
} from "@mui/material";
import { toast } from "react-toastify";
import type { ContentReport, ReportsResponse } from "../types/report";
import { VERDICT_CHOICES } from "../types/report";

type ReviewData = { status?: string; error?: string; fields?: Record<string, string> };

function displayDate(value: string) {
  return new Date(value).toLocaleString("en-US", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit",
    minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
  });
}

export default function ReportsList({ reports, page }: { reports: ReportsResponse; page: number }) {
  const navigate = useNavigate();
  const fetcher = useFetcher<ReviewData>();
  const [selected, setSelected] = React.useState<ContentReport | null>(null);
  const [verdict, setVerdict] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState("");
  const key = React.useRef(crypto.randomUUID());
  const lastBody = React.useRef("");
  const handled = React.useRef<ReviewData | undefined>(undefined);
  const pending = fetcher.state !== "idle";

  React.useEffect(() => {
    const data = fetcher.data;
    if (pending || !data || data === handled.current) return;
    handled.current = data;
    if (data.status === "completed") {
      toast.success("Review saved.");
      setSelected(null);
      setVerdict("");
      setNote("");
      setError("");
      lastBody.current = "";
      key.current = crypto.randomUUID();
    } else {
      setError(data.fields?.verdict || data.fields?.note || data.fields?.idempotency_key ||
        data.error || "Review failed");
    }
  }, [fetcher.data, pending]);

  function open(report: ContentReport) {
    setSelected(report);
    setVerdict("");
    setNote("");
    setError("");
  }

  function close() {
    if (pending) return;
    setSelected(null);
    setError("");
  }

  function submit() {
    if (!selected || !verdict || pending) return;
    const body = JSON.stringify({ reportId: selected.id, verdict, note: note.trim() });
    if (body !== lastBody.current) key.current = crypto.randomUUID();
    lastBody.current = body;
    setError("");
    fetcher.submit({ verdict, note: note.trim(), idempotency_key: key.current }, {
      method: "post", encType: "application/json",
      action: `/content/moderation/reports/${selected.id}/review`,
    });
  }

  const verdictOptions = VERDICT_CHOICES.filter((choice) =>
    choice.value !== "pending" && choice.value !== "processing" &&
    (selected?.target_kind !== "user" || choice.value !== "upheld_hidden") &&
    (selected?.target_kind !== "unknown" || choice.value === "rejected"));

  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, mb: 3 }}>
        <Box>
          <Typography variant="h4" component="h1">Content Reports</Typography>
          <Typography variant="body2" color="text.secondary">Review reports and record moderation decisions.</Typography>
        </Box>
        <Button component={Link} to="/reports/reasons" variant="outlined">Manage reasons</Button>
      </Box>

      {reports.results.length === 0 ? (
        <Alert severity="info">No reports found.</Alert>
      ) : (
        <Stack spacing={2}>
          {reports.results.map((report) => (
            <Card key={report.id}>
              <CardContent>
                <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, mb: 1 }}>
                  <Typography variant="h6">Report #{report.id}</Typography>
                  <Typography color={report.verdict === "pending" ? "warning.main" : "text.secondary"}>
                    {VERDICT_CHOICES.find((item) => item.value === report.verdict)?.label || report.verdict}
                  </Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">{displayDate(report.reported_at)}</Typography>
                <Typography sx={{ mt: 1 }}><strong>{report.target_kind}</strong>: {report.reported_content_str}</Typography>
                <Typography variant="body2">Reason: {report.reason.name}</Typography>
                {report.description && <Typography variant="body2">Details: {report.description}</Typography>}
                {report.reporter && <Typography variant="body2">Reported by {report.reporter.username}</Typography>}
                {report.reviewed_at && <Typography variant="body2" sx={{ mt: 1 }}>
                  Reviewed by {report.reviewed_by?.username || "deleted user"} on {displayDate(report.reviewed_at)}
                </Typography>}
                {report.verdict_note && <Typography variant="body2">Note: {report.verdict_note}</Typography>}
                {report.verdict === "pending" && (
                  <Button sx={{ mt: 2 }} variant="contained" onClick={() => open(report)}>Review Report</Button>
                )}
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      {reports.page_count > 1 && <Box sx={{ display: "flex", justifyContent: "center", mt: 3 }}>
        <Pagination count={reports.page_count} page={page}
          onChange={(_, next) => navigate(`/reports?page=${next}`)} />
      </Box>}

      <Dialog open={selected !== null} onClose={close} maxWidth="sm" fullWidth>
        <DialogTitle>Review Report #{selected?.id}</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Typography variant="body2" sx={{ mb: 2 }}>{selected?.reported_content_str}</Typography>
          <FormControl fullWidth sx={{ mt: 1 }}>
            <InputLabel id="review-verdict-label">Verdict</InputLabel>
            <Select labelId="review-verdict-label" label="Verdict" value={verdict}
              onChange={(event) => setVerdict(event.target.value)} disabled={pending}>
              {verdictOptions.map((choice) => (
                <MenuItem key={choice.value} value={choice.value}>{choice.label}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField fullWidth multiline rows={3} label="Review Note (Optional)" value={note}
            onChange={(event) => setNote(event.target.value)} disabled={pending} sx={{ mt: 2 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={!verdict || pending} variant="contained">
            {pending ? "Saving..." : "Submit Review"}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
