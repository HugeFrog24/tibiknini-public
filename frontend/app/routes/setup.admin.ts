import type { ActionFunctionArgs } from "react-router";
import { readAccountJson, requireSameOriginJson } from "../auth/account.server";
import { createInitialAdmin } from "../setup/setup-writes.server";
import { PRIVATE_JSON, setupError } from "../setup/setup-http.server";

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOriginJson(request);
    const state = await createInitialAdmin(await readAccountJson(request));
    return Response.json(state, { headers: PRIVATE_JSON });
  } catch (error) { return setupError(error); }
}
