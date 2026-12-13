import * as React from "react";
import { useLoaderData, useNavigate } from "react-router";
import Login from "../components/Login";
import Typography from "@mui/material/Typography";
import CircularProgress from "@mui/material/CircularProgress";
import UserContext from "../contexts/UserContext";
import api from "../utils/api";
import { isAxiosError } from "axios";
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
      const response = await api.post('/auth/login/', {
        username,
        password,
        recaptcha,
      });

      // Update user context with the logged-in user
      updateUser(response.data.user);
      
      // Navigate to home page
      navigate('/');
      
      return { success: true };
    } catch (error) {
      if (isAxiosError(error) && error.response) {
        throw new Error(error.response.data.detail || "Login failed");
      }
      throw new Error("Login failed. Please check your credentials.");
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
