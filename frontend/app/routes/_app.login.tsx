import * as React from "react";
import { useLoaderData, useNavigate } from "react-router";
import Login from "../components/Login";
import Typography from "@mui/material/Typography";
import CircularProgress from "@mui/material/CircularProgress";
import UserContext from "../contexts/UserContext";
import api from "../utils/api";
import { fetchCaptchaConfig } from "../utils/captcha.server";

export async function loader() {
  return fetchCaptchaConfig();
}

// Remove server-side action - login will be handled client-side

export default function LoginPage() {
  const data = useLoaderData<typeof loader>();
  const [isClient, setIsClient] = React.useState(false);
  const { updateUser } = React.useContext(UserContext);
  const navigate = useNavigate();
  
  React.useEffect(() => {
    setIsClient(true);
  }, []);

  React.useEffect(() => {
    // Set the navigate function for the API utility
    api.setNavigate(navigate);
  }, [navigate]);

  const handleLogin = async (username: string, password: string, recaptcha: string) => {
    try {
      const response = await fetch('/api/better-auth/sign-in/username', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password, recaptcha }),
      });
      if (!response.ok) throw new Error('Invalid login credentials or CAPTCHA challenge.');

      // Django's CSRF cookie is needed for existing protected API writes.
      await fetch('/api/set-csrf-token/', { credentials: 'include' });
      const profile = await api.get('/users/me/');

      updateUser(profile.data);
      
      // Navigate to home page
      navigate('/');
      
      return { success: true };
    } catch (error) {
      throw error instanceof Error ? error : new Error("Login failed. Please check your credentials.");
    }
  };
  
  if (data.mode === 'recaptcha' && !data.siteKey) {
    return (
      <div>
        <Typography color="error">
          Google reCAPTCHA is enabled, but its site key is missing. Configure it before logging in.
        </Typography>
      </div>
    );
  }
  
  // Only render the Login component on the client side
  if (!isClient) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <CircularProgress />
      </div>
    );
  }

  return (
    <Login
      recaptchaSiteKey={data.siteKey}
      onLogin={handleLogin}
    />
  );
}
