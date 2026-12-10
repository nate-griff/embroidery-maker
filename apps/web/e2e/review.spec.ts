import { expect, test } from '@playwright/test';

// The font review page (review.html, dev only): loads, draws one font and lists its glyph stats.
test('review page draws fredoka "Hen" with a stats row per glyph and no console errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/review.html?font=fredoka&text=Hen');
  await expect(page.locator('#stats tbody tr')).toHaveCount(3, { timeout: 90_000 });
  await expect(page.locator('#view svg [data-pane]')).toHaveCount(3);
  await expect(page.locator('#view svg [data-pane="stitches"] [data-stitches]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('review page batch mode lists every font and flags the hairline ones', async ({ page }) => {
  await page.goto('/review.html?mode=batch');
  await expect(page.locator('.row')).toHaveCount(76);
  await expect(page.locator('[data-hairline]')).toHaveCount(2);
  const row = page.locator('.row[data-font="fredoka"]');
  await row.locator('button[data-review="good"]').click();
  await expect(page.locator('#marks')).toHaveValue(/"fredoka": "good"/);
});
