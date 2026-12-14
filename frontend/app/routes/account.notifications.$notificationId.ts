import type { ActionFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { notificationError, PRIVATE_JSON } from "../content/notification-http.server";
import { changeNotification } from "../content/notifications.server";
import { readReportJson } from "../content/reports.server";

export async function loader() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "PATCH, DELETE" } });
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "PATCH" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "PATCH, DELETE" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    return Response.json(await changeNotification(request, params.notificationId || "",
      request.method, await readReportJson(request)), { headers: PRIVATE_JSON });
  } catch (error) { return notificationError(error); }
}
