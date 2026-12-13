import ProfileSettings from "../components/ProfileSettings";
import { requireUser } from "../auth/route-permissions.server";
import type { Route } from "./+types/_app.settings";

export const middleware: Route.MiddlewareFunction[] = [requireUser];

export default function SettingsPage() {
  return <ProfileSettings />;
}
