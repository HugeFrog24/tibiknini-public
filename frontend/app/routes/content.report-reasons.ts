import type { LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup } from "../auth/account.server";
import { listReportReasons } from "../content/reports.server";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  return Response.json({ results: await listReportReasons(request) }, {
    headers: { "cache-control": "private, no-store" },
  });
}
