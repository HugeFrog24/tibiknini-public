import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ToastContainer } from 'react-toastify';
import { CssBaseline, ThemeProvider, createTheme, type PaletteMode } from '@mui/material';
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
  const [mode, setMode] = useState<PaletteMode>('light');
  useEffect(() => {
    try {
      if (localStorage.getItem('tibiknini-theme') === 'dark') setMode('dark');
    } catch { /* Local storage can be unavailable in private browsing. */ }
  }, []);
  const theme = useMemo(() => createTheme({
    palette: { mode },
    components: {
      MuiButtonBase: {
        styleOverrides: {
          root: {
            '&.Mui-focusVisible': {
              outline: '2px solid #fff',
              outlineOffset: 2,
              boxShadow: '0 0 0 4px #111',
            },
          },
        },
      },
    },
  }), [mode]);
  const toggleDarkMode = () => {
    const next = mode === 'dark' ? 'light' : 'dark';
    setMode(next);
    try { localStorage.setItem('tibiknini-theme', next); } catch { /* Keep the in-memory choice. */ }
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <UserContext.Provider value={userContext}>
        <PresenceProvider>
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
            <Navbar toggleDarkMode={toggleDarkMode} siteTitle={siteTitle} />
            <main style={{ flex: 1 }}>{children}</main>
            <Footer />
            <ToastContainer />
          </div>
        </PresenceProvider>
      </UserContext.Provider>
    </ThemeProvider>
  );
}
