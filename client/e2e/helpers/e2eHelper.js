import path from 'path';
import { fileURLToPath } from 'url';
import { expect } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SAMPLE_PDF_PATH = path.resolve(__dirname, '../fixtures/sample.pdf');

export function uniqueEmail(prefix = 'e2e') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
}

export async function registerUser(page, { name = 'E2E Tester', email = uniqueEmail(), password = 'Password123!' } = {}) {
  await page.goto('/register');
  await page.getByPlaceholder('Jane Doe').fill(name);
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Min. 8 characters').fill(password);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
  return { name, email, password };
}

export async function uploadAndIndexSamplePdf(page) {
  await page.goto('/documents');
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles(SAMPLE_PDF_PATH);
  await expect(page.getByText(/Uploaded 1 PDF successfully/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('sample.pdf', { exact: true }).first()).toBeVisible();

  const indexBtn = page.getByRole('button', { name: /Index for AI|Re-index PDF/i });
  if (await indexBtn.isVisible()) {
    await indexBtn.click();
    await expect(page.getByText(/\d+ chunks/).first()).toBeVisible({ timeout: 30_000 });
  }
}
