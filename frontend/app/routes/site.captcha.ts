import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { readAccountJson, requireSameOriginJson } from "../auth/account.server";
import { readCaptchaSettings, updateCaptchaSettings } from "../setup/site-settings.server";
import { PRIVATE_JSON, setupError } from "../setup/setup-http.server";

export async function loader({ request }: LoaderFunctionArgs) {
  try { return Response.json(await readCaptchaSettings(request), { headers: PRIVATE_JSON }); }
  catch (error) { return setupError(error); }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "PUT") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOriginJson(request);
    return Response.json(await updateCaptchaSettings(request, await readAccountJson(request)),
      { headers: PRIVATE_JSON });
  } catch (error) { return setupError(error); }
}
