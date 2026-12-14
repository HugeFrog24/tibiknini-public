import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireSameOriginJson } from "../auth/account.server";
import { readBoundedText, readEditablePolicy, updatePolicy } from "../content/site-communication.server";
import { PRIVATE_JSON, setupError } from "../setup/setup-http.server";

export async function loader({ request, params }: LoaderFunctionArgs) {
  try { return Response.json(await readEditablePolicy(request, params.kind || ""), { headers: PRIVATE_JSON }); }
  catch (error) { return setupError(error); }
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "PUT") return new Response("Method not allowed", { status: 405, headers: { Allow: "PUT" } });
  try {
    requireSameOriginJson(request);
    const body = await readBoundedText(request, 120_000);
    let input: unknown;
    try { input = JSON.parse(body); }
    catch { throw new Response("Invalid policy JSON", { status: 400 }); }
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Response("Invalid policy", { status: 400 });
    return Response.json(await updatePolicy(request, params.kind || "", input as Record<string, unknown>),
      { headers: PRIVATE_JSON });
  } catch (error) { return setupError(error); }
}
