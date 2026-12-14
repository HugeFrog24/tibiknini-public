import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { createReport, readReportJson, ReportInputError } from "../content/reports.server";

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const result = await createReport(request, await readReportJson(request));
    return Response.json({ status: "completed", result }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ReportInputError) {
      return Response.json({ error: "Invalid report", fields: error.fields }, { status: error.status });
    }
    if (error instanceof Response) {
      return Response.json({ error: await error.text() }, { status: error.status });
    }
    console.error("Report creation failed:", error);
    return Response.json({ error: "Report creation failed" }, { status: 503 });
  }
}
