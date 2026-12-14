import { redirect, type MiddlewareFunction } from "react-router";
import { fetchAuthenticatedUser } from "../utils/server-fetch";

type Role = "user" | "staff" | "superuser";

export async function authorizeRoute(request: Request, role: Role) {
  const user = await fetchAuthenticatedUser(request).catch((error: unknown) => {
    if (error instanceof Response && error.status === 401) return null;
    throw error;
  });
  if (!user) throw redirect("/login");
  if (role === "staff" && !user.is_staff) {
    throw new Response("Forbidden", { status: 403 });
  }
  if (role === "superuser" && !user.is_superuser) {
    throw new Response("Forbidden", { status: 403 });
  }
  return user;
}

export const requireUser: MiddlewareFunction<Response> = async ({ request }, next) => {
  await authorizeRoute(request, "user");
  return next();
};

export const requireStaff: MiddlewareFunction<Response> = async ({ request }, next) => {
  await authorizeRoute(request, "staff");
  return next();
};

export const requireSuperuser: MiddlewareFunction<Response> = async ({ request }, next) => {
  await authorizeRoute(request, "superuser");
  return next();
};
