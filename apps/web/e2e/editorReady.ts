// Shared waits and checks for the e2e specs (#77: each spec had its own copy).
import { expect, type Page } from '@playwright/test';

/** Wait for the app to draw the board and for the test hooks (src/e2eHooks.ts) to reach it. */
export async function waitForEditor(page: Page): Promise<void> {
  await page.locator('#board').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(
    () => {
      try {
        (window as unknown as { __em: { toScreen(x: number, y: number): unknown } }).__em.toScreen(
          0,
          0,
        );
        return true;
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 30_000 },
  );
}

/** The page is no wider than the project's viewport: nothing makes it scroll sideways. */
export async function expectNoSideScroll(page: Page): Promise<void> {
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(w).toBeLessThanOrEqual(page.viewportSize()!.width);
}
