import { test, expect } from '@playwright/test';
import { registerUser } from './helpers/e2eHelper.js';

test.describe('Error States & Unauthorized Access', () => {
  test('unauthenticated access redirects to login', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    await page.goto('/unknown-nonexistent-route');
    await expect(page).toHaveURL(/\/login/);
  });

  test('invalid login credentials show error message', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('you@example.com').fill('nonexistent-e2e@example.com');
    await page.getByPlaceholder('••••••••').fill('WrongPass123!');
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.getByText(/Invalid|incorrect|failed/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test('non-PDF upload shows client-side validation error', async ({ page }) => {
    await registerUser(page, { name: 'Error Tester' });
    await page.goto('/documents');

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'not-a-pdf.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello world'),
    });

    await expect(page.getByText(/is not a PDF file/i)).toBeVisible();
  });
});
