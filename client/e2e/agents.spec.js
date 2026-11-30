import { test, expect } from '@playwright/test';
import { registerUser, uploadAndIndexSamplePdf } from './helpers/e2eHelper.js';

test.describe('Multi-Agent Workflow', () => {
  test('run summarization workflow and view real execution timeline', async ({ page }) => {
    await registerUser(page, { name: 'Agent Tester' });
    await uploadAndIndexSamplePdf(page);

    await page.goto('/agents');
    await page.getByPlaceholder(/Summarize key methodologies/i).fill('Summarize the main concepts in this PDF');
    await page.getByRole('main').getByRole('combobox').selectOption('summary');
    await page.getByRole('button', { name: /Run Agents/i }).click();

    await expect(page.getByText(/completed/i).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Recent Runs \(1\)/i)).toBeVisible();
  });
});
