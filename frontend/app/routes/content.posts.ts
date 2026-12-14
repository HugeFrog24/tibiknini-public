import type { LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup } from "../auth/account.server";
import { listPublishedPosts } from "../content/posts.server";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") || "1");
  const author = url.searchParams.get("author") || undefined;
  const posts = await listPublishedPosts(page, author, request);
  return Response.json(posts, { headers: { "cache-control": "private, no-store" } });
}
