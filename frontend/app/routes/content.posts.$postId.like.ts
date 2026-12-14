import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOrigin } from "../auth/account.server";
import { setPostLike } from "../content/likes.server";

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
    const state = await setPostLike(request, params.postId || "", request.method === "PUT");
    return Response.json(state, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Post like mutation failed:", error);
    return Response.json({ detail: "Like request failed" }, { status: 503 });
  }
}
