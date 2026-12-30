import { chromium } from '@playwright/test';

// Set LUNVERRE_QA_BROWSER=chromium for Playwright's isolated headless shell.
export function launchBrowser(options = {}) {
  const channel = process.env.LUNVERRE_QA_BROWSER === 'chromium' ? undefined : 'chrome';
  return chromium.launch({ channel, headless: true, ...options });
}
