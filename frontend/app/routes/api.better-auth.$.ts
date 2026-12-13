import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { getApiUrl } from "../env.server";
import { getReadyAuth, importLegacyUser } from "../auth/auth.server";
import { verifyCaptcha } from "../auth/captcha.server";
import { validateNewPassword } from "../auth/password-policy";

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
  const { auth, pool } = await getReadyAuth();
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/sign-in/email") || pathname.startsWith("/api/better-auth/sign-up")) {
    return new Response("Use the site registration flow", { status: 404 });
  }
  if (["/update-user", "/change-email", "/delete-user"].some((suffix) => pathname.endsWith(suffix))) {
    return new Response("Use the account server route", { status: 404 });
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
  if (request.method === "POST" &&
      (pathname.endsWith("/reset-password") || pathname.endsWith("/change-password"))) {
    const body = await request.json();
    const error = validateNewPassword(typeof body.newPassword === "string" ? body.newPassword : "");
    if (error) return Response.json({ message: error }, { status: 400 });
    request = new Request(request, { body: JSON.stringify(body) });
  }
  const cookie = request.headers.get("cookie") || "";
  let authenticatedAuthUserId: string | null = null;
  const sessionIndependent = pathname.endsWith("/sign-in/username") ||
    pathname.endsWith("/request-password-reset") || pathname.endsWith("/reset-password") ||
    pathname.endsWith("/sign-out");
  if (!sessionIndependent && /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookie)) {
    const session = await auth.api.getSession({ headers: new Headers({ cookie, host: "frontend:3000" }) });
    if (session?.user?.id) {
      authenticatedAuthUserId = session.user.id;
      const { rows } = await pool.query(
        "SELECT is_active FROM users_customuser WHERE uuid::text = $1",
        [session.user.id],
      );
      if (!rows[0]?.is_active) {
        if (pathname.endsWith("/get-session")) {
          return Response.json(null, { headers: { "cache-control": "no-store" } });
        }
        return new Response("Inactive account", { status: 401 });
      }
    }
  }
  const response = await auth.handler(request);
  if (response.ok && request.method === "POST" && pathname.endsWith("/change-password") && authenticatedAuthUserId) {
    // Better Auth now owns the credential; the old Django hash must stop working.
    await pool.query(
      "UPDATE users_customuser SET password = '!', password_changed_date = now() WHERE uuid::text = $1",
      [authenticatedAuthUserId],
    );
  }
  return response;
}

export async function loader({ request }: LoaderFunctionArgs) {
  return handle(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return handle(request);
}
