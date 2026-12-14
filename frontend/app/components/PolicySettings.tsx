import { useEffect, useState } from "react";
import { Alert, Box, Button, Divider, TextField, Typography } from "@mui/material";

type PolicyKind = "privacy" | "terms";
type Policy = { title: string; content: string; version: number; last_updated: string };

async function policyRequest(kind: PolicyKind, method: "GET" | "PUT", body?: Record<string, unknown>) {
  const response = await fetch(`/site/policies/${kind}`, {
    method, credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.detail || "Policy is unavailable");
  return result as Policy;
}

export default function PolicySettings() {
  const [policies, setPolicies] = useState<Partial<Record<PolicyKind, Policy>>>({});
  const [busy, setBusy] = useState<PolicyKind | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    Promise.all([policyRequest("privacy", "GET"), policyRequest("terms", "GET")])
      .then(([privacy, terms]) => setPolicies({ privacy, terms }))
      .catch((failure) => setError(failure instanceof Error ? failure.message : "Could not load policies"));
  }, []);

  async function save(kind: PolicyKind) {
    const policy = policies[kind];
    if (!policy) return;
    setBusy(kind);
    setError("");
    setMessage("");
    try {
      const saved = await policyRequest(kind, "PUT", {
        title: policy.title, content: policy.content, expected_version: policy.version,
      });
      setPolicies((prior) => ({ ...prior, [kind]: saved }));
      setMessage(`${kind === "privacy" ? "Privacy policy" : "Terms of service"} saved as version ${saved.version}.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save policy");
    } finally { setBusy(null); }
  }

  return <Box sx={{ display: "grid", gap: 3 }}>
    <Divider />
    <Typography variant="h6">Site policies</Typography>
    <Typography color="text.secondary">Use {"{SITE_NAME}"} in Markdown to insert the current site title.</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {message && <Alert severity="success">{message}</Alert>}
    {(["privacy", "terms"] as const).map((kind) => {
      const policy = policies[kind];
      if (!policy) return <Typography key={kind}>{error ? "Policy unavailable." : `Loading ${kind} policy…`}</Typography>;
      return <Box key={kind} sx={{ display: "grid", gap: 1 }}>
        <Typography variant="subtitle1">{kind === "privacy" ? "Privacy policy" : "Terms of service"} · version {policy.version}</Typography>
        <TextField label={kind === "privacy" ? "Privacy policy title" : "Terms of service title"} value={policy.title} fullWidth
          onChange={(event) => setPolicies((prior) => ({ ...prior, [kind]: { ...policy, title: event.target.value } }))} />
        <TextField label={kind === "privacy" ? "Privacy policy Markdown" : "Terms of service Markdown"} value={policy.content} fullWidth multiline minRows={8}
          onChange={(event) => setPolicies((prior) => ({ ...prior, [kind]: { ...policy, content: event.target.value } }))} />
        <Button variant="contained" disabled={busy !== null || !policy.title.trim() || !policy.content.trim()}
          onClick={() => save(kind)}>Save {kind === "privacy" ? "privacy policy" : "terms of service"}</Button>
      </Box>;
    })}
  </Box>;
}
