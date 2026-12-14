import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOrigin } from "../auth/account.server";
import { listPublishedPosts } from "../content/posts.server";
import { ModerationRuleError } from "../content/moderation.server";
import { createPost, PostInputError, readPostWrite } from "../content/writes.server";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") || "1");
  const author = url.searchParams.get("author") || undefined;
  const posts = await listPublishedPosts(page, author, request);
  return Response.json(posts, { headers: { "cache-control": "private, no-store" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    await requireFinishedSetup();
    const input = await readPostWrite(request);
    const result = await createPost(request, input.fields, input.imageFile);
    return Response.json({ status: "completed", result }, {
      status: 201, headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof PostInputError) return Response.json(error.fields, { status: error.status });
    if (error instanceof ModerationRuleError) return Response.json({ detail: error.message }, { status: 503 });
    if (error instanceof Response) return error;
    console.error("Post creation failed:", error);
    return Response.json({ detail: "Post creation failed" }, { status: 503 });
  }
}
