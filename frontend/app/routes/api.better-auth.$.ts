import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { getApiUrl } from "../env.server";
import { getReadyAuth, getSetupConfig, importLegacyUser } from "../auth/auth.server";

async function setupComplete() {
  try {
    const response = await fetch(`${getApiUrl()}/api/setup/status/`, {
      signal: AbortSignal.timeout(3000),
    });
    return response.status === 200;
  } catch {
    return false;
  }
}

async function verifyCaptcha(token: string): Promise<Response | null> {
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query("SELECT captcha_mode FROM core_siteinfo LIMIT 1");
  if (rows[0]?.captcha_mode === "none") return null;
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

function safeResetOrigin(request: Request) {
  const host = request.headers.get("host") || new URL(request.url).host;
  const allowed = process.env.DOMAIN_NAME || "localhost";
  if (host !== allowed && !/^localhost(?::\d+)?$/.test(host) && !/^127\.0\.0\.1(?::\d+)?$/.test(host)) {
    throw new Response("Unknown host", { status: 400 });
  }
  const proto = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.slice(0, -1);
  if (proto !== "http" && proto !== "https") throw new Response("Unknown protocol", { status: 400 });
  return `${proto}://${host}`;
}

async function handle(request: Request) {
  if (!await setupComplete()) return new Response("Setup required", { status: 503 });
  const { auth } = await getReadyAuth();
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/sign-in/email") || pathname.startsWith("/api/better-auth/sign-up")) {
    return new Response("Use the site registration flow", { status: 404 });
  }
  if (request.method === "POST" && pathname.endsWith("/sign-in/username")) {
    const body = await request.json();
    const captchaFailure = await verifyCaptcha(body.recaptcha || "");
    if (captchaFailure) return captchaFailure;
    if (typeof body.username !== "string") return Response.json({ message: "Invalid credentials" }, { status: 401 });
    const user = await importLegacyUser("username", body.username);
    if (!user.canSignIn) return Response.json({ message: "Invalid credentials" }, { status: 401 });
    delete body.recaptcha;
    request = new Request(request, { body: JSON.stringify(body) });
  }
  if (request.method === "POST" && pathname.endsWith("/request-password-reset")) {
    const body = await request.json();
    if (typeof body.email !== "string") return Response.json({ message: "Invalid email" }, { status: 400 });
    const user = await importLegacyUser("email", body.email);
    if (!user.canReset) return Response.json({ status: true });
    body.redirectTo = `${safeResetOrigin(request)}/reset-password`;
    request = new Request(request, { body: JSON.stringify(body) });
  }
  return auth.handler(request);
}

export async function loader({ request }: LoaderFunctionArgs) {
  return handle(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return handle(request);
}
