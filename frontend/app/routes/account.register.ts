import type { ActionFunctionArgs } from "react-router";
import {
  AccountInputError,
  readAccountJson,
  registerAccount,
  requireFinishedSetup,
  requireSameOriginJson,
  reserveRegistrationAttempt,
} from "../auth/account.server";
import { verifyCaptcha } from "../auth/captcha.server";

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOriginJson(request);
    await requireFinishedSetup();
    await reserveRegistrationAttempt(request);
    const body = await readAccountJson(request);
    const captchaFailure = await verifyCaptcha(typeof body.recaptcha === "string" ? body.recaptcha : "");
    if (captchaFailure) return captchaFailure;
    const user = await registerAccount(body);
    return Response.json({ user }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AccountInputError) return Response.json(error.fields, { status: error.status });
    if (error instanceof Response) return error;
    console.error("Account registration failed:", error);
    return Response.json({ detail: "Registration is temporarily unavailable" }, { status: 503 });
  }
}
