import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { listPostComments } from "../content/comments.server";
import { CommentInputError, createComment, readCommentJson } from "../content/comment-writes.server";
import { ModerationRuleError } from "../content/moderation.server";

export async function loader({ params, request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const rawPage = new URL(request.url).searchParams.get("page");
  const page = rawPage === null ? 1 : /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const comments = await listPostComments(params.postId || "", request, page);
  return Response.json(comments, { headers: { "cache-control": "private, no-store" } });
}

export async function action({ params, request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const result = await createComment(request, params.postId || "", await readCommentJson(request));
    return Response.json({ status: "completed", result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof CommentInputError) {
      return Response.json({ error: "Invalid comment", fields: error.fields }, { status: error.status });
    }
    if (error instanceof ModerationRuleError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof Response) {
      return Response.json({ error: await error.text() }, { status: error.status });
    }
    console.error("Comment creation failed:", error);
    return Response.json({ error: "Comment creation failed" }, { status: 503 });
  }
}
