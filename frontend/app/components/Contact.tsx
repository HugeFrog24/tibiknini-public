import React from 'react';
import { Form, useNavigation, useActionData } from 'react-router';
import { Container, Grid } from '@mui/material';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import CircularProgress from '@mui/material/CircularProgress';
import { Send as SendIcon } from '@mui/icons-material';
import { ToastContainer } from 'react-toastify';

interface ActionData {
  errors?: {
    name?: string;
    email?: string;
    subject?: string;
    message?: string;
    general?: string;
  };
  success?: boolean;
}

export default function Contact(): React.ReactElement {
  const navigation = useNavigation();
  const actionData = useActionData<ActionData>();
  const isSubmitting = navigation.state === "submitting";

  // Show success message if form was submitted successfully
  if (actionData?.success) {
    return (
      <>
        <ToastContainer />
        <Container>
          <Grid container justifyContent="center">
            <Grid size={{ xs: 12, md: 8, lg: 6 }}>
              <Typography variant="h4" component="h2" sx={{ mt: 2 }}>
                Message Sent!
              </Typography>
              <Typography variant="body1" sx={{ mb: 4 }}>
                Thank you for contacting us! We've received your message and will get back to you as soon as possible.
              </Typography>
              <Button
                variant="contained"
                component="a"
                href="/"
                sx={{ mt: 3 }}
              >
                Return to Home
              </Button>
            </Grid>
          </Grid>
        </Container>
      </>
    );
  }

  return (<>
    <ToastContainer />
    <Container>
      <Grid container justifyContent="center">
        <Grid size={{ xs: 12, md: 8, lg: 6 }}>
          <Typography variant="h4" component="h2" sx={{ mt: 2 }}>
            Contact
          </Typography>
          <Typography variant="body1" sx={{ mb: 4 }}>
            If you have any questions, comments, or concerns, please feel free to reach out to us using the form below.
            We look forward to hearing from you!
          </Typography>
          {actionData?.errors?.general && (
            <Typography variant="body2" color="error" sx={{ mb: 2 }}>
              {actionData.errors.general}
            </Typography>
          )}
          <Form method="post">
            <TextField
              id="name"
              name="name"
              label="Name"
              variant="outlined"
              slotProps={{ htmlInput: { maxLength: 200 } }}
              fullWidth
              required
              error={!!actionData?.errors?.name}
              helperText={actionData?.errors?.name || ""}
              sx={{ mb: 3 }}
            />
            <TextField
              id="email"
              name="email"
              label="Email address"
              type="email"
              variant="outlined"
              slotProps={{ htmlInput: { maxLength: 254 } }}
              fullWidth
              required
              error={!!actionData?.errors?.email}
              helperText={actionData?.errors?.email || ""}
              sx={{ mb: 3 }}
            />
            <TextField
              id="subject"
              name="subject"
              label="Subject"
              variant="outlined"
              slotProps={{ htmlInput: { maxLength: 200 } }}
              fullWidth
              required
              error={!!actionData?.errors?.subject}
              helperText={actionData?.errors?.subject || ""}
              sx={{ mb: 3 }}
            />
            <TextField
              id="message"
              name="message"
              label="Message"
              variant="outlined"
              slotProps={{ htmlInput: { maxLength: 10000 } }}
              fullWidth
              required
              multiline
              rows={4}
              error={!!actionData?.errors?.message}
              helperText={actionData?.errors?.message || ""}
              sx={{ mb: 3 }}
            />
            <Button
              type="submit"
              variant="contained"
              color="primary"
              fullWidth
              disabled={isSubmitting}
              startIcon={isSubmitting ? <CircularProgress size={20} /> : <SendIcon />}
            >
              {isSubmitting ? 'Sending...' : 'Send Message'}
            </Button>
          </Form>
        </Grid>
      </Grid>
    </Container>
  </>);
}
