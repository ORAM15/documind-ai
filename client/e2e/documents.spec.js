import { test, expect } from '@playwright/test';
import { registerUser, SAMPLE_PDF_PATH } from './helpers/e2eHelper.js';

test.describe('PDF Management & Viewer', () => {
  test('upload PDF, view pages, index, and delete', async ({ page }) => {
    await registerUser(page, { name: 'Doc Tester' });
    await page.goto('/documents');

    // Upload sample.pdf
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(SAMPLE_PDF_PATH);
    await expect(page.getByText(/Uploaded 1 PDF successfully/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('sample.pdf', { exact: true }).first()).toBeVisible();

    // Verify Page 1 text
    await expect(page.getByText(/Gradient descent is an iterative optimization algorithm/i)).toBeVisible({ timeout: 15_000 });

    // Navigate to Page 2
    await page.getByRole('button', { name: /Next/i }).click();
    await expect(page.getByText(/Neural networks use backpropagation/i)).toBeVisible({ timeout: 15_000 });

    // Index for AI
    const indexBtn = page.getByRole('button', { name: /Index for AI/i });
    await indexBtn.click();
    await expect(page.getByText(/\d+ chunks/).first()).toBeVisible({ timeout: 30_000 });

    // Delete document
    await page.getByTitle('Delete').first().click();
    await expect(page.getByText('No PDFs yet.')).toBeVisible({ timeout: 10_000 });
  });
});
