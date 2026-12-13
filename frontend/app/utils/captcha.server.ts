import { getApiUrl } from '../env.server';

export interface CaptchaConfig {
  mode: 'none' | 'recaptcha';
  siteKey: string | null;
}

export async function fetchCaptchaConfig(): Promise<CaptchaConfig> {
  const apiUrl = process.env.API_URL || getApiUrl();
  const response = await fetch(`${apiUrl}/api/auth/captcha-config/`);
  if (!response.ok) {
    throw new Response('Unable to load CAPTCHA configuration', { status: 503 });
  }

  const data = await response.json();
  if (data.mode !== 'none' && data.mode !== 'recaptcha') {
    throw new Response('Invalid CAPTCHA configuration', { status: 503 });
  }

  return {
    mode: data.mode,
    siteKey: data.mode === 'recaptcha'
      ? data.site_key || process.env.VITE_RECAPTCHA_SITE_KEY || null
      : null,
  };
}
