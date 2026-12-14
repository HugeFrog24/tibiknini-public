import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { readReportJson } from "../content/reports.server";
import { ModerationInputError, reviewReport } from "../content/staff-moderation.server";

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const result = await reviewReport(request, params.reportId || "", await readReportJson(request));
    return Response.json({ status: "completed", result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ModerationInputError) {
      return Response.json({ error: "Invalid review", fields: error.fields }, { status: error.status });
    }
    if (error instanceof Response) return Response.json({ error: await error.text() }, { status: error.status });
    console.error("Moderation review failed:", error);
    return Response.json({ error: "Moderation review failed" }, { status: 503 });
  }
}
