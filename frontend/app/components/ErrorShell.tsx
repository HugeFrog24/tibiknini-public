import type { ReactNode } from 'react';
import { useRouteLoaderData } from 'react-router';
import type { User } from '../types/user';
import type { UserContextType } from '../contexts/UserContext';
import SiteShell from './SiteShell';

interface SiteLoaderData {
  siteData?: { site_name: string };
  user?: User | null;
}

export default function ErrorShell({ children }: { children: ReactNode }) {
  // Either loader can be absent when its own route or middleware failed.
  const rootData = useRouteLoaderData<SiteLoaderData>('root');
  const appData = useRouteLoaderData<SiteLoaderData>('routes/_app');
  const user = appData?.user ?? null;
  const userContext: UserContextType = {
    user,
    isAuthenticated: Boolean(user),
    isLoading: false,
    updateUser: () => {},
  };
  const siteTitle = appData?.siteData?.site_name || rootData?.siteData?.site_name || 'Tibiknini';

  return <SiteShell siteTitle={siteTitle} userContext={userContext}>{children}</SiteShell>;
}
