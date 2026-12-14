import { getReadyAuth, getSetupConfig } from '../auth/auth.server';

export interface CaptchaConfig {
  mode: 'none' | 'recaptcha';
  siteKey: string | null;
}

export async function fetchCaptchaConfig(): Promise<CaptchaConfig> {
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{ captcha_mode: string; recaptcha_site_key: string }>(
    "SELECT captcha_mode, recaptcha_site_key FROM core_siteinfo ORDER BY id LIMIT 1",
  );
  const site = rows[0];
  if (!site || (site.captcha_mode !== 'none' && site.captcha_mode !== 'recaptcha')) {
    throw new Response('Invalid CAPTCHA configuration', { status: 503 });
  }
  return { mode: site.captcha_mode,
    siteKey: site.captcha_mode === 'recaptcha' && getSetupConfig().RECAPTCHA_SECRET_KEY ?
      site.recaptcha_site_key || null : null };
}
