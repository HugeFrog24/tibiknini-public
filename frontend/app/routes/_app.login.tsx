import * as React from "react";
import { Link, useLoaderData, useNavigate, useSearchParams } from "react-router";
import Login from "../components/Login";
import Typography from "@mui/material/Typography";
import CircularProgress from "@mui/material/CircularProgress";
import UserContext from "../contexts/UserContext";
import api from "../utils/api";
import { fetchCaptchaConfig } from "../utils/captcha.server";
import { captchaRecoveryAvailable } from "../auth/captcha-recovery.server";

export async function loader() {
  const config = await fetchCaptchaConfig();
  return { ...config, needsRecovery: config.mode === "recaptcha" && await captchaRecoveryAvailable() };
}

// Remove server-side action - login will be handled client-side

export default function LoginPage() {
  const data = useLoaderData<typeof loader>();
  const [isClient, setIsClient] = React.useState(false);
  const { updateUser } = React.useContext(UserContext);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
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

      const profileResponse = await fetch('/account/me', { credentials: 'include' });
      if (!profileResponse.ok) {
        throw new Error('Signed in, but your profile could not be loaded. Reload the page.');
      }
      updateUser(await profileResponse.json());
      
      // Navigate to home page
      navigate('/');
      
      return { success: true };
    } catch (error) {
      throw error instanceof Error ? error : new Error("Login failed. Please check your credentials.");
    }
  };
  
  if (data.needsRecovery) {
    return (
      <div>
        <Typography color="error">
          Google reCAPTCHA is enabled, but a required key is missing.
        </Typography>
        <Link to="/setup/captcha-recovery">Complete bot protection setup</Link>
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
    <>
      {searchParams.get("captcha_recovered") === "1" &&
        <Typography role="status">Bot protection settings saved. You can now sign in.</Typography>}
      <Login
        recaptchaSiteKey={data.siteKey}
        onLogin={handleLogin}
      />
    </>
  );
}
