import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup, requireSameOriginJson } from "../auth/account.server";
import { notificationError, PRIVATE_JSON } from "../content/notification-http.server";
import { getNotificationPreferences, saveNotificationPreferences } from "../content/notifications.server";
import { readReportJson } from "../content/reports.server";

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    await requireFinishedSetup();
    return Response.json(await getNotificationPreferences(request), { headers: PRIVATE_JSON });
  } catch (error) { return notificationError(error); }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "PATCH") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, PATCH" } });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    return Response.json(await saveNotificationPreferences(request, await readReportJson(request)), {
      headers: PRIVATE_JSON,
    });
  } catch (error) { return notificationError(error); }
}
