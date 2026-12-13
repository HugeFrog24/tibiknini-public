import { getReadyAuth, getSetupConfig } from "./auth.server";

export async function verifyCaptcha(token: string): Promise<Response | null> {
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query("SELECT captcha_mode FROM core_siteinfo LIMIT 1");
  if (rows[0]?.captcha_mode === "none") return null;
  if (rows[0]?.captcha_mode !== "recaptcha") {
    return Response.json({ detail: "Bot protection is not configured" }, { status: 503 });
  }
  const secret = getSetupConfig().RECAPTCHA_SECRET_KEY;
  if (!secret) return Response.json({ detail: "reCAPTCHA is not configured" }, { status: 503 });
  if (!token) return Response.json({ detail: "CAPTCHA is required" }, { status: 400 });
  try {
    const body = new URLSearchParams({ secret, response: token });
    const response = await fetch("https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    return result.success ? null : Response.json({ detail: "CAPTCHA failed" }, { status: 400 });
  } catch {
    return Response.json({ detail: "CAPTCHA verification is unavailable" }, { status: 503 });
  }
}
