import React, { useMemo } from 'react';
import { Outlet, redirect, useLoaderData } from 'react-router';
import type { UserContextType } from '../contexts/UserContext';
import { User } from '../types/user';
import { fetchAuthenticatedUser } from '../utils/server-fetch';
import usePresence from '../hooks/usePresence';
import { getPublicSiteInfo, getSetupStatus } from '../setup/setup-config.server';
import type { Route } from './+types/_app';
import SiteShell from '../components/SiteShell';
import ErrorShell from '../components/ErrorShell';
import ErrorComponent from '../components/ErrorComponent';

export interface LoaderData {
  siteData: { site_name: string };
  user: User | null;
}

// Layout middleware runs before child loaders and actions, including data
// requests from client navigation. A parent loader alone cannot gate them.
export const middleware: Route.MiddlewareFunction[] = [
  async ({ request }, next) => {
    const setup = await getSetupStatus();

    const pathname = new URL(request.url).pathname.replace(/\.data$/, '').replace(/\/+$/, '') || '/';
    if (setup.status === 'incomplete' && pathname !== '/setup') {
      throw redirect('/setup');
    }

    return next();
  },
];

export const loader = async ({ request }: { request: Request }) => {
  try {
    const [siteData, userData] = await Promise.allSettled([
      getPublicSiteInfo(),
      fetchAuthenticatedUser(request)
    ]);

    return {
      siteData: siteData.status === 'fulfilled' ? siteData.value : { site_name: "Tibiknini" },
      user: userData.status === 'fulfilled' ? userData.value : null
    };
  } catch {
    return {
      siteData: { site_name: "Tibiknini" },
      user: null,
    };
  }
};


export default function AppLayout() {
  // Use regular useLoaderData
  const { siteData, user } = useLoaderData<LoaderData>();
  const [currentUser, setUser] = React.useState<User | null>(user);
  const [isLoading, setIsLoading] = React.useState(false); // Start with false since we have server data

  const userContextValue: UserContextType = useMemo(() => ({
    user: currentUser,
    isAuthenticated: !!currentUser,
    isLoading: isLoading,
    updateUser: setUser,
  }), [currentUser, isLoading]);

  // Initialize presence system - this will automatically connect
  // to the WebSocket when the user is authenticated
  usePresence();

  return <SiteShell siteTitle={siteData.site_name} userContext={userContextValue}><Outlet /></SiteShell>;
}

export function ErrorBoundary() {
  return <ErrorShell><ErrorComponent /></ErrorShell>;
}
