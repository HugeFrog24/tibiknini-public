import * as React from "react";
import { Form, Link, redirect, useActionData, useNavigation } from "react-router";
import type { ActionFunctionArgs } from "react-router";
import { Box, Button, Container, MenuItem, TextField, Typography } from "@mui/material";
import { requireFinishedSetup } from "../auth/account.server";
import { captchaRecoveryAvailable, recoverCaptcha } from "../auth/captcha-recovery.server";

export async function loader() {
  await requireFinishedSetup();
  if (!await captchaRecoveryAvailable()) return redirect("/login");
  return null;
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    await recoverCaptcha(request);
    return redirect("/login?captcha_recovered=1");
  } catch (error) {
    if (error instanceof Response) {
      return Response.json({ error: await error.text() }, { status: error.status });
    }
    console.error("Bot protection recovery failed:", error);
    return Response.json({ error: "Recovery is temporarily unavailable." }, { status: 503 });
  }
}

export default function CaptchaRecoveryPage() {
  const [mode, setMode] = React.useState("");
  const result = useActionData<{ error: string }>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";

  return <Container maxWidth="sm" sx={{ py: 6 }}>
    <Typography variant="h4" component="h1" gutterBottom>Restore bot protection</Typography>
    <Typography sx={{ mb: 3 }}>
      This restored site has Google reCAPTCHA enabled, but a required key is missing.
      An existing site administrator can choose how to complete the setup.
    </Typography>
    <Form method="post">
      <TextField name="admin_username" label="Admin username" autoComplete="username" required fullWidth margin="normal" />
      <TextField name="admin_password" label="Admin password" type="password" autoComplete="current-password" required fullWidth margin="normal" />
      <TextField name="captcha_mode" label="Bot protection" select value={mode}
        onChange={(event) => setMode(event.target.value)} required fullWidth margin="normal">
        <MenuItem value="" disabled>Choose an option</MenuItem>
        <MenuItem value="recaptcha">Use Google reCAPTCHA</MenuItem>
        <MenuItem value="none">Turn off external CAPTCHA</MenuItem>
      </TextField>
      {mode === "recaptcha" && <>
        <TextField name="recaptcha_site_key" label="reCAPTCHA site key" required fullWidth margin="normal" />
        <TextField name="recaptcha_secret_key" label="reCAPTCHA secret key" type="password" required fullWidth margin="normal" />
      </>}
      {mode === "none" && <Typography color="text.secondary" sx={{ my: 2 }}>
        Login and registration will work without a Google challenge. Use other abuse protection if this site is public.
      </Typography>}
      {result?.error && <Typography role="alert" color="error" sx={{ my: 2 }}>{result.error}</Typography>}
      <Box sx={{ display: "flex", gap: 2, alignItems: "center", mt: 3 }}>
        <Button type="submit" variant="contained" disabled={busy || !mode}>Save choice</Button>
        <Button component={Link} to="/login">Back to login</Button>
      </Box>
    </Form>
    <Typography sx={{ mt: 3 }}>
      Forgotten the admin password? <Link to="/forgot-password">Reset it by email</Link>, then return here.
    </Typography>
  </Container>;
}
