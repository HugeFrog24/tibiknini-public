import { getSetupStatus } from "../setup/setup-config.server";
import { PRIVATE_JSON, setupError } from "../setup/setup-http.server";

export async function loader() {
  try {
    const state = await getSetupStatus();
    return Response.json(state, {
      status: state.status === "complete" ? 200 : 503,
      headers: PRIVATE_JSON,
    });
  } catch (error) { return setupError(error); }
}
