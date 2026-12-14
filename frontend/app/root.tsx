import * as React from "react";
import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  type MetaFunction,
} from 'react-router';
import { getPublicSiteInfo } from "./setup/setup-config.server";
import { CssBaseline } from '@mui/material';
import ErrorShell from './components/ErrorShell';
import ErrorComponent from './components/ErrorComponent';

export async function loader() {
  try {
    const siteData = await getPublicSiteInfo();
    return {
      siteData
    };
  } catch {
    return {
      siteData: { site_name: "Tibiknini", site_description: "" }
    };
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  const siteName = data?.siteData?.site_name || "Tibiknini";
  const description = data?.siteData?.site_description || `Welcome to ${siteName}`;
  
  return [
    { title: siteName },
    { name: "description", content: description },
    // OpenGraph tags
    { property: "og:title", content: siteName },
    { property: "og:description", content: description },
    { property: "og:type", content: "website" },
  ];
};

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body>
        <CssBaseline />
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary() {
  return <ErrorShell><ErrorComponent /></ErrorShell>;
}
