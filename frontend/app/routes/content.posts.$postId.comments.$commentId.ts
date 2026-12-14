import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOrigin, requireSameOriginJson } from "../auth/account.server";
import { CommentInputError, deleteComment, readCommentJson, updateComment } from "../content/comment-writes.server";
import { ModerationRuleError } from "../content/moderation.server";

const allow = { Allow: "PATCH, DELETE" };

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: allow });
}

export async function action({ params, request }: ActionFunctionArgs) {
  if (request.method !== "PATCH" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405, headers: allow });
  }
  try {
    if (request.method === "PATCH") requireSameOriginJson(request);
    else requireSameOrigin(request);
    await requireFinishedSetup();
    const result = request.method === "PATCH"
      ? await updateComment(request, params.postId || "", params.commentId || "", await readCommentJson(request))
      : await deleteComment(request, params.postId || "", params.commentId || "");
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
    console.error("Comment mutation failed:", error);
    return Response.json({ error: "Comment request failed" }, { status: 503 });
  }
}
