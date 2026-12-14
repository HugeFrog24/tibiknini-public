import type { ActionFunctionArgs } from "react-router";
import { AccountInputError, requireSameOrigin } from "../auth/account.server";
import { deleteAccountImage, uploadAccountImage } from "../auth/account-image.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { superuserAccount } from "../content/admin-access.server";
import { getAdminUser } from "../content/admin-users.server";
import type { Route } from "./+types/manage.users.$userId.image";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "POST" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405 });
  }
  try {
    requireSameOrigin(request);
    const actor = await superuserAccount(request);
    const target = await getAdminUser(request, params.userId || "");
    if (request.method === "DELETE") {
      await deleteAccountImage(target.uuid, actor.id);
      return Response.json({ removed: true }, { headers: { "cache-control": "no-store" } });
    }
    const result = await uploadAccountImage(target.uuid, request, actor.id);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AccountInputError) return Response.json({ error: Object.values(error.fields).join("; ") },
      { status: error.status });
    if (error instanceof Response) return Response.json({ error: await error.text() }, { status: error.status });
    console.error("Managed profile image change failed:", error);
    return Response.json({ error: "Could not change profile image" }, { status: 503 });
  }
}
