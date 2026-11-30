import { test, expect } from '@playwright/test';
import { registerUser, uniqueEmail } from './helpers/e2eHelper.js';

test.describe('Authentication', () => {
  test('register, logout, login, and protected route redirect', async ({ page }) => {
    const email = uniqueEmail('auth');
    const password = 'Password123!';

    // 1. Register
    await registerUser(page, { name: 'Auth Test User', email, password });
    await expect(page.getByText('Auth Test User')).toBeVisible();

    // 2. Logout
    await page.getByRole('button', { name: /Logout|Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    // 3. Protected route redirects to /login when logged out
    await page.goto('/documents');
    await expect(page).toHaveURL(/\/login/);

    // 4. Login with registered credentials
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('••••••••').fill(password);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });
});
