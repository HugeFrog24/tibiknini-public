import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { getSetupStatus } from "../setup/setup-config.server";
import { getReadyAuth, importLegacyUser } from "../auth/auth.server";
import { verifyCaptcha } from "../auth/captcha.server";
import { validateNewPassword } from "../auth/password-policy";
import { enqueuePasswordChanged } from "../mail/system-notifications.server";

async function setupComplete() {
  return (await getSetupStatus()).status === "complete";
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
  let signInUserId: string | null = null;
  if (request.method === "POST" && pathname.endsWith("/sign-in/username")) {
    const parsed = await request.json();
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    const captchaFailure = await verifyCaptcha(body.recaptcha || "");
    if (captchaFailure) return captchaFailure;
    const user = typeof body.username === "string"
      ? await importLegacyUser("username", body.username) : null;
    if (!user?.canSignIn || !user.userId) {
      // Unknown and inactive usernames must consume the same IP rate limit as
      // valid usernames. An invalid placeholder can never create a session.
      const attempt = new Request(request, { body: JSON.stringify({ ...body, username: "!" }) });
      const limited = await auth.handler(attempt);
      if (limited.status === 403 || limited.status === 429 || limited.status >= 500) return limited;
      return Response.json({ message: "Invalid credentials" }, { status: 401 });
    }
    signInUserId = user.userId;
    delete body.recaptcha;
    request = new Request(request, { body: JSON.stringify(body) });
  }
  if (request.method === "POST" && pathname.endsWith("/request-password-reset")) {
    const smtp = await pool.query<{ ready: boolean }>(`SELECT EXISTS (
      SELECT 1 FROM core_smtpsettings WHERE host <> '' AND from_email <> ''
    ) AS ready`);
    if (!smtp.rows[0].ready) {
      return Response.json({ message: "Password reset email is not configured" }, { status: 503 });
    }
    const body = await request.json();
    if (typeof body.email !== "string") return Response.json({ message: "Invalid email" }, { status: 400 });
    const user = await importLegacyUser("email", body.email);
    if (!user.canReset) return Response.json({ status: true });
    body.redirectTo = `${safeResetOrigin(request)}/reset-password`;
    request = new Request(request, { body: JSON.stringify(body) });
  }
  let resetToken: string | null = null;
  if (request.method === "POST" &&
      (pathname.endsWith("/reset-password") || pathname.endsWith("/change-password"))) {
    const body = await request.json();
    const error = validateNewPassword(typeof body.newPassword === "string" ? body.newPassword : "");
    if (error) return Response.json({ message: error }, { status: 400 });
    if (pathname.endsWith("/reset-password")) {
      resetToken = typeof body.token === "string" ? body.token : new URL(request.url).searchParams.get("token");
    }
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
  if (resetToken) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Deactivation and account deletion update this row. Hold the lock until
      // Better Auth finishes, so an old reset link cannot cross either change.
      const { rows } = await client.query(`
        SELECT v.value FROM verification v
        JOIN users_customuser u ON u.uuid::text = v.value
        WHERE v.identifier = $1 AND v."expiresAt" > now() AND u.is_active = true
        FOR UPDATE OF u
      `, [`reset-password:${resetToken}`]);
      if (!rows.length) {
        await client.query("ROLLBACK");
        return Response.json({ message: "Invalid or expired reset link" }, { status: 400 });
      }
      const response = await auth.handler(request);
      if (response.ok) {
        await client.query(
          "UPDATE users_customuser SET password_change_required = false, password = '!', password_changed_date = now() WHERE uuid::text = $1",
          [rows[0].value],
        );
        await enqueuePasswordChanged(client, rows[0].value);
      }
      await client.query("COMMIT");
      return response;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  if (signInUserId) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT is_active FROM users_customuser WHERE uuid::text = $1 FOR UPDATE",
        [signInUserId],
      );
      if (!rows[0]?.is_active) {
        await client.query("ROLLBACK");
        return Response.json({ message: "Invalid credentials" }, { status: 401 });
      }
      const response = await auth.handler(request);
      await client.query("COMMIT");
      return response;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  const response = await auth.handler(request);
  if (response.ok && request.method === "POST" && pathname.endsWith("/change-password") && authenticatedAuthUserId) {
    // Better Auth now owns the credential; the old Django hash must stop working.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE users_customuser SET password = '!', password_changed_date = now() WHERE uuid::text = $1",
        [authenticatedAuthUserId],
      );
      await enqueuePasswordChanged(client, authenticatedAuthUserId);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  return response;
}

export async function loader({ request }: LoaderFunctionArgs) {
  return handle(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return handle(request);
}
