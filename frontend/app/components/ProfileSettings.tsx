import React from 'react';
import { useState, useContext, useEffect } from 'react';
import { useNavigate } from 'react-router';
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  LinearProgress,
  Typography,
  Box,
  Checkbox,
  FormControlLabel,
  TextField,
  Divider,
  Card,
  CardContent,
  Grid,
} from '@mui/material';
import type { SxProps, Theme } from '@mui/material';
import { AccountWriteError, deleteAccount, updateAccount } from '../utils/account-client';
import UserContext from '../contexts/UserContext';
import { handleLogout as handleLogoutUtil } from '../utils/auth';
import { authClient } from '../auth/auth-client';
import ProfileImage from './ProfileImage';
import { PasswordField, validatePassword, validatePasswordMatch } from '../utils/passwordValidation';
import SiteSettings from './SiteSettings';


interface NotificationState {
  open: boolean;
  message: string;
  isError: boolean;
}

const containerStyles: SxProps<Theme> = {
  p: 3,
  maxWidth: 'md',
  mx: 'auto',
};

const sectionStyles: SxProps<Theme> = {
  mb: 4,
};

export default function ProfileSettings() {
  const [open, setOpen] = useState(false);
  const [deleteInProgress, setDeleteInProgress] = useState(false);
  const [deleteSuccess, setDeleteSuccess] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [notification, setNotification] = useState<NotificationState>({
    open: false,
    message: '',
    isError: false
  });
  const [editingName, setEditingName] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [savingName, setSavingName] = useState(false);
  
  // Password change state
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const { user, isAuthenticated, isLoading, updateUser } = useContext(UserContext);
  const navigate = useNavigate();

  useEffect(() => {
    // Only redirect if loading is complete and user is not authenticated
    if (!isLoading && !isAuthenticated) {
      navigate('/login');
    }
  }, [isAuthenticated, isLoading, navigate]);

  useEffect(() => {
    if (user) {
      setFirstName(user.first_name || '');
      setLastName(user.last_name || '');
    }
  }, [user]);

  const handleClickOpen = () => {
    setDeleteError('');
    setDeletePassword('');
    setOpen(true);
  };

  const handleClose = async () => {
    setOpen(false);
    setConfirmDelete(false);
    setDeletePassword('');
    if (deleteSuccess) {
      // Create a wrapper function that matches the expected signature
      const handleLogout = () => handleLogoutUtil(navigate, () => updateUser(null));
      await handleLogout();
    }
  };

  const handleDeleteProfile = async () => {
    setDeleteInProgress(true);
    try {
      await deleteAccount(deletePassword);
      setDeleteSuccess(true);
      setDeletePassword('');
    } catch (error) {
      console.error('Error deleting profile:', error);
      setDeleteError(error instanceof AccountWriteError
        ? error.fields.password || error.fields.detail || 'Could not delete the account.'
        : 'Could not delete the account. Please try again.');
    }
    setDeleteInProgress(false);
  };

  const handleProfileImageChange = (newImageUrl: string | null) => {
    if (user) {
      updateUser({
        ...user,
        image: newImageUrl
      });
    }
  };

  const handleSaveName = async () => {
    setSavingName(true);
    try {
      const changed = await updateAccount({
        intent: 'name',
        first_name: firstName,
        last_name: lastName,
      });
      
      // Update user context with the new data
      updateUser({ ...user, ...changed });
      setEditingName(false);
      setNotification({
        open: true,
        message: 'Name updated successfully!',
        isError: false
      });
    } catch (error) {
      console.error('Error updating name:', error);
      setNotification({
        open: true,
        message: 'Failed to update name. Please try again.',
        isError: true
      });
    }
    setSavingName(false);
  };

  const handleCancelEditName = () => {
    setFirstName(user?.first_name || '');
    setLastName(user?.last_name || '');
    setEditingName(false);
  };

  const handleChangePassword = async () => {
    // Validate passwords before submitting
    const passwordError = validatePassword(newPassword);
    const confirmError = validatePasswordMatch(newPassword, confirmPassword);
    
    if (passwordError || confirmError) {
      setNotification({
        open: true,
        message: passwordError || confirmError || 'Please check your password requirements.',
        isError: true
      });
      return;
    }

    setChangingPassword(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword: oldPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (error) throw new Error(error.message || 'Password change failed');
      
      setChangePasswordOpen(false);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotification({
        open: true,
        message: 'Password changed successfully!',
        isError: false
      });
    } catch (error: any) {
      console.error('Error changing password:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to change password. Please try again.';
      setNotification({
        open: true,
        message: Array.isArray(errorMessage) ? errorMessage.join(' ') : errorMessage,
        isError: true
      });
    }
    setChangingPassword(false);
  };

  const handleCancelChangePassword = () => {
    setOldPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setChangePasswordOpen(false);
  };

  // Show loading state while checking authentication
  if (isLoading) {
    return (
      <Box sx={containerStyles}>
        <Typography variant="h4" gutterBottom>
          Settings
        </Typography>
        <Typography>Loading...</Typography>
      </Box>
    );
  }

  // Only show content if authenticated
  if (!isAuthenticated || !user) {
    return null;
  }

  return (
    <Box sx={containerStyles}>
      <Typography variant="h4" gutterBottom>
        Settings
      </Typography>

      <Box sx={sectionStyles}>
        <Typography variant="h5" gutterBottom>
          Profile Settings
        </Typography>
        <Divider />
        
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { xs: 'center', sm: 'flex-start' }, mt: 3, gap: { xs: 2, sm: 4 } }}>
          <ProfileImage
            imageSrc={user.image}
            username={user.username}
            width={120}
            height={120}
            showOptions={true}
            onImageChange={handleProfileImageChange}
          />
          
          <Box sx={{ flex: 1, minWidth: 0, width: { xs: '100%', sm: 'auto' } }}>
            <Typography variant="h6" gutterBottom>
              Welcome{user.first_name || user.last_name ? `, ${user.first_name} ${user.last_name}`.trim() : `, ${user.username}`}!
            </Typography>

            <Card sx={{ mt: 2, mb: 2 }}>
              <CardContent>
                <Typography variant="subtitle1" gutterBottom>
                  Personal Information
                </Typography>
                {editingName ? (
                  <Box>
                    <Grid container spacing={2} sx={{ mb: 2 }}>
                      <Grid size={6}>
                        <TextField
                          fullWidth
                          label="First Name"
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          disabled={savingName}
                        />
                      </Grid>
                      <Grid size={6}>
                        <TextField
                          fullWidth
                          label="Last Name"
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          disabled={savingName}
                        />
                      </Grid>
                    </Grid>
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      <Button
                        variant="contained"
                        onClick={handleSaveName}
                        disabled={savingName}
                      >
                        {savingName ? 'Saving...' : 'Save'}
                      </Button>
                      <Button
                        variant="outlined"
                        onClick={handleCancelEditName}
                        disabled={savingName}
                      >
                        Cancel
                      </Button>
                    </Box>
                  </Box>
                ) : (
                  <Box>
                    <Typography variant="body1" sx={{ mb: 1 }}>
                      <strong>First Name:</strong> {user.first_name || 'Not set'}
                    </Typography>
                    <Typography variant="body1" sx={{ mb: 2 }}>
                      <strong>Last Name:</strong> {user.last_name || 'Not set'}
                    </Typography>
                    <Button
                      variant="outlined"
                      onClick={() => setEditingName(true)}
                    >
                      Edit Name
                    </Button>
                  </Box>
                )}
              </CardContent>
            </Card>

            <Card sx={{ mt: 2, mb: 2 }}>
              <CardContent>
                <Typography variant="subtitle1" gutterBottom>
                  Security
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Keep your account secure by using a strong password.
                </Typography>
                <Button
                  variant="outlined"
                  onClick={() => setChangePasswordOpen(true)}
                >
                  Change Password
                </Button>
              </CardContent>
            </Card>

            <Button
              variant="contained"
              color="error"
              onClick={handleClickOpen}
              sx={{ mt: 2 }}
            >
              Delete Account
            </Button>
          </Box>
        </Box>
      </Box>

      {user.is_superuser && (
        <Box sx={sectionStyles}>
          <SiteSettings />
        </Box>
      )}

      <Dialog open={open} onClose={handleClose}>
        <DialogTitle>Delete Profile</DialogTitle>
        <DialogContent>
          {deleteInProgress ? (
            <LinearProgress />
          ) : deleteSuccess ? (
            <DialogContentText>Profile deleted successfully!</DialogContentText>
          ) : (
            <>
              {deleteError && <DialogContentText color="error" sx={{ mb: 2 }}>{deleteError}</DialogContentText>}
              <DialogContentText>
                Are you sure you want to delete your profile, {user.first_name || user.username}?
                <Typography variant="body1" fontWeight="bold" component="div" gutterBottom>
                  This action is permanent and cannot be undone.
                </Typography>
              </DialogContentText>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={confirmDelete}
                    onChange={(e) => setConfirmDelete(e.target.checked)}
                  />
                }
                label="I understand the consequences of this action"
              />
              <TextField
                fullWidth
                type="password"
                label="Current password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => { setDeletePassword(event.target.value); setDeleteError(''); }}
                sx={{ mt: 2 }}
              />
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose} disabled={deleteInProgress}>
            {deleteSuccess ? 'Close' : 'Cancel'}
          </Button>
          {!deleteSuccess && (
            <Button 
              onClick={handleDeleteProfile} 
              color="error" 
              disabled={deleteInProgress || !confirmDelete || !deletePassword}
            >
              Delete
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog 
        open={notification.open} 
        onClose={() => setNotification({ ...notification, open: false })}
      >
        <DialogTitle>
          {notification.isError ? 'Error' : 'Success'}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {notification.message}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button 
            onClick={() => setNotification({ ...notification, open: false })}
            color={notification.isError ? "error" : "primary"}
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Change Password Dialog */}
      <Dialog open={changePasswordOpen} onClose={handleCancelChangePassword} maxWidth="sm" fullWidth>
        <DialogTitle>Change Password</DialogTitle>
        <DialogContent>
          {changingPassword ? (
            <Box sx={{ width: '100%', my: 2 }}>
              <LinearProgress />
            </Box>
          ) : (
            <>
              <DialogContentText sx={{ mb: 2 }}>
                Enter your current password and choose a new secure password.
              </DialogContentText>
              <TextField
                autoFocus
                margin="dense"
                label="Current Password"
                type="password"
                fullWidth
                variant="outlined"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
                disabled={changingPassword}
                sx={{ mb: 3 }}
              />
              <Box sx={{ mb: 2 }}>
                <PasswordField
                  password={newPassword}
                  setPassword={setNewPassword}
                  label="New Password"
                  showStrengthMeter={true}
                />
              </Box>
              <Box sx={{ mb: 2 }}>
                <PasswordField
                  password={confirmPassword}
                  setPassword={setConfirmPassword}
                  label="Confirm New Password"
                  showStrengthMeter={false}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Password must contain at least 12 characters with uppercase, lowercase, and numbers.
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelChangePassword} disabled={changingPassword}>
            Cancel
          </Button>
          <Button
            onClick={handleChangePassword}
            disabled={changingPassword || !oldPassword || !newPassword || !confirmPassword}
            variant="contained"
          >
            {changingPassword ? 'Changing...' : 'Change Password'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
