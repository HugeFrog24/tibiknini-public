export function validateNewPassword(password: string, username = "", email = ""): string | null {
  if (password.length < 12) return "Password must be at least 12 characters";
  if (password.length > 128) return "Password must be at most 128 characters";
  if (!/[0-9]/.test(password)) return "Password must contain at least one number";
  if (!/[a-z]/.test(password)) return "Password must contain at least one lowercase letter";
  if (!/[A-Z]/.test(password)) return "Password must contain at least one uppercase letter";
  const lowered = password.toLowerCase();
  if (username.length >= 3 && lowered.includes(username.toLowerCase())) {
    return "Password cannot contain your username";
  }
  const emailName = email.split("@")[0] || "";
  if (emailName.length >= 3 && lowered.includes(emailName.toLowerCase())) {
    return "Password cannot contain your email name";
  }
  if (/^(password|letmein|welcome|qwerty|admin)/i.test(password)) {
    return "Choose a less common password";
  }
  return null;
}
