import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOrigin } from "../auth/account.server";
import { setFollow } from "../content/profiles.server";

const allow = { Allow: "PUT, DELETE" };

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: allow });
}

export async function action({ params, request }: ActionFunctionArgs) {
  if (request.method !== "PUT" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405, headers: allow });
  }
  try {
    requireSameOrigin(request);
    await requireFinishedSetup();
    const state = await setFollow(request, params.username || "", request.method === "PUT");
    return Response.json(state, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Follow mutation failed:", error);
    return Response.json({ detail: "Follow request failed" }, { status: 503 });
  }
}
