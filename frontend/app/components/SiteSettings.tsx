import React, { useEffect, useState } from "react";
import { useRevalidator } from "react-router";
import {
  Alert, Box, Button, Checkbox, Divider, FormControlLabel, MenuItem,
  TextField, Typography,
} from "@mui/material";
import PolicySettings from "./PolicySettings";

type SiteInfo = { site_name: string; site_description: string };
type EmailInfo = {
  configured: boolean; skipped: boolean; host: string; port: number;
  username: string; from_email: string; use_tls: boolean;
};
type CaptchaInfo = {
  captcha_mode: "none" | "recaptcha"; recaptcha_site_key: string; has_secret: boolean;
};

async function siteRequest(path: string, method: "GET" | "PUT", body?: Record<string, unknown>) {
  const response = await fetch(path, {
    method, credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || "Site settings are unavailable");
  return data;
}

export default function SiteSettings() {
  const revalidator = useRevalidator();
  const [site, setSite] = useState<SiteInfo>({ site_name: "", site_description: "" });
  const [email, setEmail] = useState<EmailInfo & { password: string }>({
    configured: false, skipped: false, host: "", port: 0,
    username: "", password: "", from_email: "", use_tls: true,
  });
  const [captcha, setCaptcha] = useState<CaptchaInfo & { recaptcha_secret_key: string }>({
    captcha_mode: "none", recaptcha_site_key: "", has_secret: false, recaptcha_secret_key: "",
  });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      siteRequest("/site/info", "GET"),
      siteRequest("/site/email", "GET"),
      siteRequest("/site/captcha", "GET"),
    ]).then(([siteData, emailData, captchaData]) => {
      setSite(siteData);
      setEmail({ ...emailData, password: "" });
      setCaptcha({ ...captchaData, recaptcha_secret_key: "" });
    }).catch((failure) => setError(failure instanceof Error ? failure.message : "Could not load site settings"))
      .finally(() => setLoading(false));
  }, []);

  async function save(label: string, path: string, body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await siteRequest(path, "PUT", body);
      if (path === "/site/info") {
        setSite({ site_name: data.site_name, site_description: data.site_description });
        revalidator.revalidate();
      }
      if (path === "/site/email") setEmail((prior) => ({ ...prior, configured: true, skipped: false, password: "" }));
      if (path === "/site/captcha") setCaptcha((prior) => ({
        ...prior, has_secret: data.has_secret, recaptcha_secret_key: "",
      }));
      setMessage(label + " saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save site settings");
    } finally { setBusy(false); }
  }

  if (loading) return <Typography>Loading site settings…</Typography>;
  return <Box sx={{ mt: 2, display: "grid", gap: 3 }}>
    <Typography variant="h5">System Settings</Typography>
    <Divider />
    {error && <Alert severity="error">{error}</Alert>}
    {message && <Alert severity="success">{message}</Alert>}

    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="h6">Site identity</Typography>
      <TextField label="Site title" value={site.site_name} fullWidth
        onChange={(event) => setSite({ ...site, site_name: event.target.value })} />
      <TextField label="Site description" value={site.site_description} fullWidth multiline minRows={2}
        onChange={(event) => setSite({ ...site, site_description: event.target.value })} />
      <Button variant="contained" disabled={busy || !site.site_name.trim()}
        onClick={() => save("Site identity", "/site/info", site)}>Save site identity</Button>
    </Box>

    <Divider />
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="h6">Bot protection</Typography>
      <TextField select label="Bot protection" value={captcha.captcha_mode} fullWidth
        onChange={(event) => setCaptcha({ ...captcha, captcha_mode: event.target.value as CaptchaInfo["captcha_mode"] })}>
        <MenuItem value="none">No external CAPTCHA</MenuItem>
        <MenuItem value="recaptcha">Google reCAPTCHA</MenuItem>
      </TextField>
      {captcha.captcha_mode === "recaptcha" && <>
        <TextField label="reCAPTCHA site key" value={captcha.recaptcha_site_key} fullWidth
          onChange={(event) => setCaptcha({ ...captcha, recaptcha_site_key: event.target.value })} />
        <TextField label="reCAPTCHA secret key" type="password" value={captcha.recaptcha_secret_key}
          helperText={captcha.has_secret ? "Leave blank to keep the current secret when the site key is unchanged." : "Required"}
          fullWidth onChange={(event) => setCaptcha({ ...captcha, recaptcha_secret_key: event.target.value })} />
      </>}
      <Button variant="contained" disabled={busy}
        onClick={() => save("Bot protection", "/site/captcha", captcha)}>Save bot protection</Button>
    </Box>

    <Divider />
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="h6">Email delivery</Typography>
      {email.skipped && <Typography color="text.secondary">
        Email was skipped during setup. Password reset and notification email need an SMTP service.
      </Typography>}
      <TextField label="SMTP host" value={email.host} fullWidth
        onChange={(event) => setEmail({ ...email, host: event.target.value })} />
      <TextField label="SMTP port" type="number" value={email.port || ""} fullWidth
        onChange={(event) => setEmail({ ...email, port: Number(event.target.value) })} />
      <TextField label="SMTP username (optional)" value={email.username} fullWidth
        onChange={(event) => setEmail({ ...email, username: event.target.value })} />
      <TextField label="SMTP password (optional)" type="password" value={email.password} fullWidth
        helperText={email.configured ? "Leave blank to keep the current password when the username is unchanged." : ""}
        onChange={(event) => setEmail({ ...email, password: event.target.value })} />
      <TextField label="From email" value={email.from_email} fullWidth
        helperText="Contact notices also go to this address. Use an inbox that staff can read."
        onChange={(event) => setEmail({ ...email, from_email: event.target.value })} />
      <FormControlLabel control={<Checkbox checked={email.use_tls}
        onChange={(event) => setEmail({ ...email, use_tls: event.target.checked })} />} label="Use TLS" />
      <Button variant="contained" disabled={busy || !email.host || !email.port || !email.from_email}
        onClick={() => save("Email delivery", "/site/email", email)}>Test and save email delivery</Button>
    </Box>
    <PolicySettings />
  </Box>;
}
