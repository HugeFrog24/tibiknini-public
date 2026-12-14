import type { LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup } from "../auth/account.server";
import { getPostById } from "../content/posts.server";

export async function loader({ params, request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const post = await getPostById(params.postId || "", request);
  return Response.json(post, { headers: { "cache-control": "private, no-store" } });
}
