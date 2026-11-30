import { test, expect } from '@playwright/test';
import { registerUser, uploadAndIndexSamplePdf } from './helpers/e2eHelper.js';

test.describe('Research & Reports', () => {
  test('generate report from PDF and verify summary and download button', async ({ page }) => {
    await registerUser(page, { name: 'Report Tester' });
    await uploadAndIndexSamplePdf(page);

    await page.goto('/reports');
    await page.getByPlaceholder(/Report focus/i).fill('Generate a concise technical summary report');
    await page.getByRole('button', { name: /Generate Report/i }).click();

    await expect(page.getByText(/Executive Summary/i)).toBeVisible({ timeout: 60_000 });
    const downloadBtn = page.getByRole('button', { name: /Download \.md/i });
    await expect(downloadBtn).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      downloadBtn.click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.md$/);
  });
});
