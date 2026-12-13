import { timingSafeEqual } from "node:crypto";
import type { LoaderFunctionArgs } from "react-router";
import { bridgeSecret, getReadyAuth } from "../auth/auth.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const supplied = Buffer.from(request.headers.get("x-auth-bridge-secret") || "");
  const expected = Buffer.from(bridgeSecret());
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response("Not found", { status: 404 });
  }
  const cookie = request.headers.get("cookie") || "";
  if (!cookie) return new Response("Unauthorized", { status: 401 });
  const { auth } = await getReadyAuth();
  const headers = new Headers({ cookie, host: "frontend:3000" });
  const session = await auth.api.getSession({ headers });
  if (!session?.user?.id) return new Response("Unauthorized", { status: 401 });
  return Response.json({ user_id: session.user.id }, { headers: { "cache-control": "no-store" } });
}
