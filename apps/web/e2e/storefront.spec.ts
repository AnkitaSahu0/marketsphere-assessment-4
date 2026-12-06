import { test, expect } from '@playwright/test';

test('home page, catalog search, and login screen render responsively', async ({ page }) => {
  await page.goto('http://localhost:3000/');
  await expect(page.getByRole('heading', { name: /Precision tools & objects/i })).toBeVisible();
  await expect(page.getByText(/Recommended for Your Setup/i)).toBeVisible();

  await page.goto('http://localhost:3000/catalog');
  await expect(page.getByRole('heading', { name: 'Marketplace Catalog' })).toBeVisible();

  await page.goto('http://localhost:3000/login');
  await expect(page.getByRole('heading', { name: 'Sign in to MarketSphere' })).toBeVisible();
  await expect(page.getByText(/demo/i)).toHaveCount(0);
});
