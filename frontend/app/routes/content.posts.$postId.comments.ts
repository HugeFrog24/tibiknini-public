import type { LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup } from "../auth/account.server";
import { listPostComments } from "../content/comments.server";

export async function loader({ params, request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const rawPage = new URL(request.url).searchParams.get("page");
  const page = rawPage === null ? 1 : /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const comments = await listPostComments(params.postId || "", request, page);
  return Response.json(comments, { headers: { "cache-control": "private, no-store" } });
}
