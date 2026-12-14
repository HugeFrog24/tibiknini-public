import type { LoaderFunctionArgs } from "react-router";
import { requireFinishedSetup } from "../auth/account.server";
import { notificationError, PRIVATE_JSON } from "../content/notification-http.server";
import { listNotifications } from "../content/notifications.server";

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    await requireFinishedSetup();
    return Response.json(await listNotifications(request), { headers: PRIVATE_JSON });
  } catch (error) { return notificationError(error); }
}
