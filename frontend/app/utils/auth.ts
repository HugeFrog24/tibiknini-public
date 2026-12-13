import type { NavigateFunction } from "react-router";
import { authClient } from "../auth/auth-client";

export const handleLogout = async (
  navigate: NavigateFunction,
  updateUser: (user: null) => void
) => {
  try {
    const { error } = await authClient.signOut();
    if (!error) {
      updateUser(null);
      navigate("/login");
    }
  } catch (error) {
    console.error("Logout failed:", error);
  }
};
