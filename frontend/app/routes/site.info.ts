import type { ActionFunctionArgs } from "react-router";
import { readAccountJson, requireSameOriginJson } from "../auth/account.server";
import { readSiteInfo, updateSiteInfo } from "../setup/site-settings.server";
import { PRIVATE_JSON, setupError } from "../setup/setup-http.server";

export async function loader() {
  try { return Response.json(await readSiteInfo(), { headers: PRIVATE_JSON }); }
  catch (error) { return setupError(error); }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "PUT" && request.method !== "PATCH") {
    return new Response("Method not allowed", { status: 405 });
  }
  try {
    requireSameOriginJson(request);
    return Response.json(await updateSiteInfo(request, await readAccountJson(request)),
      { headers: PRIVATE_JSON });
  } catch (error) { return setupError(error); }
}
