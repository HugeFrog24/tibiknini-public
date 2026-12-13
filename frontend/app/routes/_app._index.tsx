import React from 'react';
import { useRouteLoaderData, type MetaFunction } from "react-router";
import Home from "../components/Home";
import type { LoaderData } from "./_app";

export const meta: MetaFunction<never, { 'routes/_app': LoaderData }> = ({ matches }) => {
  const parentData = matches.find(match => match.id === "routes/_app")?.data as LoaderData | undefined;
  const siteName = parentData?.siteData?.site_name || "Tibiknini";
  return [
    { title: siteName },
    { name: "description", content: `Welcome to ${siteName}` },
    { property: "og:title", content: siteName },
    { property: "og:description", content: `Welcome to ${siteName}` },
    { property: "og:type", content: "website" },
  ];
};

export default function Index() {
  const appData = useRouteLoaderData<LoaderData>("routes/_app");
  return <Home siteName={appData?.siteData?.site_name || "Tibiknini"} />;
}
