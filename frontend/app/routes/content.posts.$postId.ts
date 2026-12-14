import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOrigin, requireSameOriginJson } from "../auth/account.server";
import { getPostById } from "../content/posts.server";
import { ModerationRuleError } from "../content/moderation.server";
import { deletePost, PostInputError, readPostJson, updatePost } from "../content/writes.server";

export async function loader({ params, request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const post = await getPostById(params.postId || "", request);
  return Response.json(post, { headers: { "cache-control": "private, no-store" } });
}

export async function action({ params, request }: ActionFunctionArgs) {
  const method = request.method;
  if (!(["PUT", "PATCH", "DELETE"].includes(method))) {
    return new Response("Method not allowed", { status: 405 });
  }
  try {
    if (method === "DELETE") requireSameOrigin(request);
    else requireSameOriginJson(request);
    await requireFinishedSetup();
    const id = params.postId || "";
    const result = method === "DELETE" ? await deletePost(request, id) :
      await updatePost(request, id, await readPostJson(request), method === "PATCH");
    return Response.json({ status: "completed", result }, {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof PostInputError) return Response.json(error.fields, { status: error.status });
    if (error instanceof ModerationRuleError) return Response.json({ detail: error.message }, { status: 503 });
    if (error instanceof Response) return error;
    console.error("Post mutation failed:", error);
    return Response.json({ detail: "Post mutation failed" }, { status: 503 });
  }
}
