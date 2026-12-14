import type { ReactNode } from 'react';
import { ToastContainer } from 'react-toastify';
import Navbar from './Navbar';
import Footer from './Footer';
import UserContext, { type UserContextType } from '../contexts/UserContext';
import { PresenceProvider } from '../hooks/usePresence';

interface SiteShellProps {
  children: ReactNode;
  siteTitle: string;
  userContext: UserContextType;
}

export default function SiteShell({ children, siteTitle, userContext }: SiteShellProps) {
  return (
    <UserContext.Provider value={userContext}>
      <PresenceProvider>
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
          <Navbar toggleDarkMode={() => {}} siteTitle={siteTitle} />
          <main style={{ flex: 1 }}>{children}</main>
          <Footer />
          <ToastContainer />
        </div>
      </PresenceProvider>
    </UserContext.Provider>
  );
}
