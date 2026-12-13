import * as React from 'react';
import { Container, Grid, Box, TextField, Typography, Button, CircularProgress } from '@mui/material';
import { authClient } from '../auth/auth-client';

export default function ForgotPassword() {
  const [email, setEmail] = React.useState('');
  const [errorMessage, setErrorMessage] = React.useState('');
  const [success, setSuccess] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email) return setErrorMessage('Please enter your email address.');
    setIsLoading(true);
    setErrorMessage('');
    try {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw new Error('Failed to process password reset request.');
      setSuccess(true);
    } catch {
      setErrorMessage('Failed to process password reset request.');
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <Container>
        <Grid container justifyContent="center">
          <Grid size={{ xs: 12, md: 8, lg: 4 }}>
            <Box>
              <Typography variant="h5" component="h2" sx={{ mb: 4 }}>
                Check Your Email
              </Typography>
              <Typography variant="body1" sx={{ mb: 4 }}>
                We've sent password reset instructions to your email address.
                Please check your inbox and follow the instructions to reset your password.
              </Typography>
              <Button
                variant="contained"
                component="a"
                href="/login"
                sx={{ mt: 3 }}
              >
                Return to Login
              </Button>
            </Box>
          </Grid>
        </Grid>
      </Container>
    );
  }

  return (
    <Container>
      <Grid container justifyContent="center">
        <Grid size={{ xs: 12, md: 8, lg: 4 }}>
          <Box component="form" onSubmit={handleSubmit} noValidate>
            <Typography variant="h4" component="h2" sx={{ mb: 4 }}>
              Forgot Password
            </Typography>
            <Typography variant="body1" sx={{ mb: 4 }}>
              Enter your email address and we'll send you instructions to reset your password.
            </Typography>
            <TextField
              id="email"
              name="email"
              label="Email"
              type="email"
              variant="outlined"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              fullWidth
              required
              error={!!errorMessage}
              helperText={errorMessage}
              sx={{ mb: 4 }}
            />
            <Button
              type="submit"
              variant="contained"
              fullWidth
              disabled={isLoading}
              sx={{ mb: 3 }}
            >
              {isLoading ? <CircularProgress size={24} /> : 'Send Reset Instructions'}
            </Button>
            <Button
              variant="text"
              fullWidth
              component="a"
              href="/login"
            >
              Back to Login
            </Button>
          </Box>
        </Grid>
      </Grid>
    </Container>
  );
}
