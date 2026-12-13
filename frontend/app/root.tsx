import * as React from "react";
import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  type MetaFunction,
} from 'react-router';
import { fetchSiteTitle } from "./utils/server-fetch";
import { CssBaseline } from '@mui/material';
import ErrorShell from './components/ErrorShell';
import ErrorComponent from './components/ErrorComponent';

export async function loader() {
  try {
    const siteData = await fetchSiteTitle();
    return {
      siteData
    };
  } catch {
    return {
      siteData: { site_name: "Tibiknini" }
    };
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  const siteName = data?.siteData?.site_name || "Tibiknini";
  
  return [
    { title: siteName },
    { name: "description", content: `Welcome to ${siteName}` },
    // OpenGraph tags
    { property: "og:title", content: siteName },
    { property: "og:description", content: `Welcome to ${siteName}` },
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
