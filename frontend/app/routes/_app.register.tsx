import React, { useContext, useEffect } from "react";
import type { MetaFunction } from "react-router";
import { Link, useNavigate, useLoaderData } from "react-router";
import RegistrationWizard from "../components/RegistrationWizard";
import type { LoaderData } from "./_app";
import UserContext from "../contexts/UserContext";
import { fetchCaptchaConfig } from "../utils/captcha.server";
import { captchaRecoveryAvailable } from "../auth/captcha-recovery.server";

export async function loader() {
  const config = await fetchCaptchaConfig();
  return { ...config, needsRecovery: config.mode === "recaptcha" && await captchaRecoveryAvailable() };
}

export const meta: MetaFunction<never, { 'routes/_app': LoaderData }> = ({ matches }) => {
  // Get the parent route's loader data
  const parentData = matches.find(
    (match) => match.id === "routes/_app"
  )?.data as LoaderData | undefined;
  
  const siteName = parentData?.siteData?.site_name || "Tibiknini";

  return [
    { title: `Register - ${siteName}` },
    { name: "description", content: `Create your ${siteName} account` },
  ];
};

export default function Register() {
  const { isAuthenticated } = useContext(UserContext);
  const navigate = useNavigate();
  const data = useLoaderData<typeof loader>();

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/');
    }
  }, [isAuthenticated, navigate]);

  // Only render the registration wizard if user is not authenticated
  if (data.needsRecovery) {
    return <p>Google reCAPTCHA is enabled, but a required key is missing. <Link to="/setup/captcha-recovery">Complete bot protection setup</Link>.</p>;
  }

  return !isAuthenticated ? <RegistrationWizard recaptchaSiteKey={data.siteKey} /> : null;
}
