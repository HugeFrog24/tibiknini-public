import React, { useContext, useState } from "react";
import type { ReactNode, ReactElement } from "react";
import { useLocation, useNavigate, Link } from "react-router";
import {
  AppBar,
  Box,
  Button,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Toolbar,
  Typography,
  useTheme,
  Slide,
  useScrollTrigger,
} from "@mui/material";
import MenuIcon from "@mui/icons-material/Menu";
import HomeIcon from "@mui/icons-material/Home";
import BookIcon from "@mui/icons-material/Book";
import EmailIcon from "@mui/icons-material/Email";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import SettingsIcon from "@mui/icons-material/Settings";
import ExitToAppIcon from "@mui/icons-material/ExitToApp";
import Brightness4Icon from "@mui/icons-material/Brightness4";
import Brightness7Icon from "@mui/icons-material/Brightness7";
import ReportIcon from "@mui/icons-material/Report";
import AdminPanelSettingsIcon from "@mui/icons-material/AdminPanelSettings";
import { handleLogout } from '../utils/auth';
import UserContext, { UserContextType } from '../contexts/UserContext';
import NotificationBell from './NotificationBell';
import type { Theme } from "@mui/material/styles";

interface HideOnScrollProps {
  children: ReactElement;
  window?: () => Window;
}

interface NavigationBarProps {
  toggleDarkMode: () => void;
  siteTitle: string;
}

interface NavItem {
  path: string;
  icon: ReactNode;
  label: string;
}

function HideOnScroll(props: HideOnScrollProps) {
  const { children, window } = props;
  const trigger = useScrollTrigger({
    target: window ? window() : undefined,
  });

  return (
    <Slide appear={false} direction="down" in={!trigger}>
      {children}
    </Slide>
  );
}

const NavigationBar: React.FC<NavigationBarProps> = ({ toggleDarkMode, siteTitle }) => {
  const theme = useTheme<Theme>();
  const { user, isAuthenticated, updateUser } = useContext<UserContextType>(UserContext);
  const location = useLocation();
  const navigate = useNavigate();
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);

  const handleMenu = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleDrawerToggle = () => {
    setMobileOpen(!mobileOpen);
  };

  const navItems: NavItem[] = [
    { path: "/", icon: <HomeIcon />, label: "Home" },
    { path: "/blog", icon: <BookIcon />, label: "Blog" },
    { path: "/contact", icon: <EmailIcon />, label: "Contact" },
    ...(user?.is_staff ? [{ path: "/reports", icon: <ReportIcon />, label: "Reports" }] : []),
    ...(user?.is_superuser ? [{ path: "/contact/inbox", icon: <EmailIcon />, label: "Contact inbox" }] : []),
    ...(user?.is_superuser ? [{ path: "/manage", icon: <AdminPanelSettingsIcon />, label: "Admin" }] : []),
  ];

  const renderNavLinks = () => (
    <Box sx={{ display: { xs: 'none', lg: 'flex' } }}>
      {navItems.map((item) => (
        <Button
          key={item.path}
          component={Link}
          to={item.path}
          color="inherit"
          aria-current={location.pathname === item.path ? 'page' : undefined}
          sx={{
            px: 2,
            py: 1,
            display: 'flex',
            alignItems: 'center',
            ...(location.pathname === item.path && {
              backgroundColor: 'rgba(0, 0, 0, 0.12)'
            })
          }}
        >
          {item.icon}
          <Typography variant="button" sx={{ ml: 1 }}>{item.label}</Typography>
        </Button>
      ))}
    </Box>
  );

  const renderUserSection = () => (
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      {isAuthenticated && user ? (
        <>
          <IconButton onClick={toggleDarkMode} color="inherit"
            aria-label={theme.palette.mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={theme.palette.mode === 'dark'}>
            {theme.palette.mode === 'dark' ? <Brightness7Icon /> : <Brightness4Icon />}
          </IconButton>
          <NotificationBell />
          <IconButton
            onClick={handleMenu}
            color="inherit"
            aria-label="account of current user"
            aria-controls="menu-appbar"
            aria-haspopup="true"
          >
            <AccountCircleIcon />
          </IconButton>
          <Menu
            id="menu-appbar"
            anchorEl={anchorEl}
            anchorOrigin={{
              vertical: "bottom",
              horizontal: "right",
            }}
            keepMounted
            transformOrigin={{
              vertical: "top",
              horizontal: "right",
            }}
            open={Boolean(anchorEl)}
            onClose={handleClose}
          >
            <MenuItem disabled>{user.username}</MenuItem>
            <MenuItem onClick={() => { handleClose(); navigate("/users/me"); }}>
              <ListItemIcon>
                <AccountCircleIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Profile</ListItemText>
            </MenuItem>
            {user.is_staff && (
              <MenuItem onClick={() => { handleClose(); navigate("/reports"); }}>
                <ListItemIcon>
                  <ReportIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Reports</ListItemText>
              </MenuItem>
            )}
            {user.is_superuser && (
              <MenuItem onClick={() => { handleClose(); navigate("/manage"); }}>
                <ListItemIcon><AdminPanelSettingsIcon fontSize="small" /></ListItemIcon>
                <ListItemText>Administration</ListItemText>
              </MenuItem>
            )}
            {user.is_superuser && (
              <MenuItem onClick={() => { handleClose(); navigate("/contact/inbox"); }}>
                <ListItemIcon><EmailIcon fontSize="small" /></ListItemIcon>
                <ListItemText>Contact inbox</ListItemText>
              </MenuItem>
            )}
            <MenuItem onClick={() => { handleClose(); navigate("/settings"); }}>
              <ListItemIcon>
                <SettingsIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Settings</ListItemText>
            </MenuItem>
            <MenuItem onClick={onLogout}>
              <ListItemIcon>
                <ExitToAppIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Logout</ListItemText>
            </MenuItem>
          </Menu>
        </>
      ) : (
        <Button
          variant="outlined"
          color="inherit"
          startIcon={<ExitToAppIcon />}
          onClick={() => navigate("/login")}
        >
          Login
        </Button>
      )}
    </Box>
  );

  const onLogout = async () => {
    handleClose();
    await handleLogout(navigate, updateUser);
  };

  const drawer = (
    <Box onClick={handleDrawerToggle} sx={{ width: '100%', minWidth: 0 }}>
      <Typography variant="h6" sx={{ p: 2, borderBottom: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
        {siteTitle}
      </Typography>
      <List>
        {navItems.map((item) => (
          <ListItem key={item.path} disablePadding>
            <Button
              component={Link}
              to={item.path}
              color="inherit"
              fullWidth
              aria-current={location.pathname === item.path ? 'page' : undefined}
              sx={{
                justifyContent: 'flex-start',
                px: 3,
                py: 1,
                ...(location.pathname === item.path && {
                  backgroundColor: 'rgba(0, 0, 0, 0.12)'
                })
              }}
            >
              <ListItemIcon sx={{ minWidth: 40 }}>
                {item.icon}
              </ListItemIcon>
              <ListItemText primary={item.label} sx={{ minWidth: 0, overflowWrap: 'anywhere' }} />
            </Button>
          </ListItem>
        ))}
      </List>
    </Box>
  );

  return (
    <HideOnScroll>
      <AppBar position="sticky">
        <Toolbar sx={{ justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <IconButton
              color="inherit"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              edge="start"
              onClick={handleDrawerToggle}
              sx={{ mr: 2, display: { lg: 'none' } }}
            >
              <MenuIcon />
            </IconButton>
            <Typography variant="h6" component="div" sx={{ display: { xs: 'none', sm: 'block' } }}>
              {siteTitle}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            {renderNavLinks()}
            {renderUserSection()}
          </Box>
        </Toolbar>
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={handleDrawerToggle}
          ModalProps={{
            keepMounted: true,
          }}
          sx={{
            display: { xs: 'block', lg: 'none' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: 'min(320px, calc(100vw - 32px))',
              overflowX: 'hidden',
            },
          }}
        >
          {drawer}
        </Drawer>
      </AppBar>
    </HideOnScroll>
  );
};

export default NavigationBar;
