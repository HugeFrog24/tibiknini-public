// Keep the CLI schema check on the exact Better Auth configuration used at runtime.
import { getAuth } from "./app/auth/auth.server";

export const auth = getAuth().auth;
