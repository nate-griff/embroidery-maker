// Stores a machine before the page loads, so the first-run machine dialog never covers a flow or a screenshot.
import type { Page } from '@playwright/test';

export async function presetMachine(page: Page, id = 'bernina'): Promise<void> {
  await page.addInitScript((m) => {
    try {
      localStorage.setItem('embroideryMaker.machine', m);
    } catch {
      /* storage unavailable */
    }
  }, id);
}
