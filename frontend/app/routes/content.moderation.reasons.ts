import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { readReportJson } from "../content/reports.server";
import { listStaffReasons, ModerationInputError, saveReason } from "../content/staff-moderation.server";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  return Response.json({ results: await listStaffReasons(request) }, {
    headers: { "cache-control": "private, no-store" },
  });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const result = await saveReason(request, await readReportJson(request));
    return Response.json({ status: "completed", result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ModerationInputError) {
      return Response.json({ error: "Invalid reason", fields: error.fields }, { status: error.status });
    }
    if (error instanceof Response) return Response.json({ error: await error.text() }, { status: error.status });
    console.error("Reason creation failed:", error);
    return Response.json({ error: "Reason creation failed" }, { status: 503 });
  }
}
