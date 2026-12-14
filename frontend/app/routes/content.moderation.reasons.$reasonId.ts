import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { readReportJson } from "../content/reports.server";
import { ModerationInputError, saveReason } from "../content/staff-moderation.server";

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "PATCH" } });
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "PATCH") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "PATCH" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const result = await saveReason(request, await readReportJson(request), params.reasonId || "");
    return Response.json({ status: "completed", result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ModerationInputError) {
      return Response.json({ error: "Invalid reason", fields: error.fields }, { status: error.status });
    }
    if (error instanceof Response) return Response.json({ error: await error.text() }, { status: error.status });
    console.error("Reason update failed:", error);
    return Response.json({ error: "Reason update failed" }, { status: 503 });
  }
}
