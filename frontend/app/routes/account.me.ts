import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  AccountInputError,
  readAccountJson,
  requireCurrentAccount,
  requireFinishedSetup,
  requireSameOriginJson,
  updateAccountBio,
  updateAccountName,
} from "../auth/account.server";
import { deleteAccount } from "../auth/account-deletion.server";
import { getCurrentUserProfile } from "../auth/current-profile.server";

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    await requireFinishedSetup();
    return Response.json(await getCurrentUserProfile(request),
      { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Current profile read failed:", error);
    return Response.json({ detail: "Profile is temporarily unavailable" }, { status: 503 });
  }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "PATCH" && request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405 });
  }
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    const account = await requireCurrentAccount(request);
    if (request.method === "DELETE") {
      const body = await readAccountJson(request);
      await deleteAccount(request, account, body.password);
      return new Response(null, { status: 204 });
    }
    const body = await readAccountJson(request);
    let result: { first_name: string; last_name: string } | { bio: string };
    if (body.intent === "name") {
      result = await updateAccountName(account.uuid, body);
    } else if (body.intent === "bio") {
      result = await updateAccountBio(account.uuid, body);
    } else {
      return Response.json({ detail: "Unknown account change" }, { status: 400 });
    }
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AccountInputError) return Response.json(error.fields, { status: error.status });
    if (error instanceof Response) return error;
    console.error("Account update failed:", error);
    return Response.json({ detail: "Account update is temporarily unavailable" }, { status: 503 });
  }
}
