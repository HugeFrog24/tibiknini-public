import type { ActionFunctionArgs } from "react-router";
import {
  AccountInputError,
  requireCurrentAccount,
  requireFinishedSetup,
  requireSameOrigin,
} from "../auth/account.server";
import { deleteAccountImage, uploadAccountImage } from "../auth/account-image.server";

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405 });
  }
  try {
    requireSameOrigin(request);
    await requireFinishedSetup();
    const account = await requireCurrentAccount(request);
    if (request.method === "DELETE") {
      await deleteAccountImage(account.uuid);
      return new Response(null, { status: 204 });
    }
    const result = await uploadAccountImage(account.uuid, request);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AccountInputError) return Response.json(error.fields, { status: error.status });
    if (error instanceof Response) return error;
    console.error("Profile image change failed:", error);
    return Response.json({ detail: "Profile image change is temporarily unavailable" }, { status: 503 });
  }
}
