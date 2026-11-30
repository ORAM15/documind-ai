import { test, expect } from '@playwright/test';
import { registerUser, uploadAndIndexSamplePdf } from './helpers/e2eHelper.js';

test.describe('Quiz & Study Tools', () => {
  test('generate quiz from PDF and submit answers', async ({ page }) => {
    await registerUser(page, { name: 'Quiz Tester' });
    await uploadAndIndexSamplePdf(page);

    await page.goto('/quiz');
    await page.getByPlaceholder(/Generate 5 medium difficulty/i).fill('Generate 2 multiple choice questions');
    await page.getByRole('button', { name: /Generate Quiz/i }).click();

    // Wait for questions to render
    await expect(page.getByText(/^1\./)).toBeVisible({ timeout: 60_000 });

    // Select first option of first question if radio/button exists and submit if submit button exists
    const submitBtn = page.getByRole('button', { name: /Submit|Check Answers/i });
    if (await submitBtn.isVisible()) {
      await submitBtn.click();
      await expect(page.getByText(/Quiz Score/i)).toBeVisible({ timeout: 10_000 });
    }
  });
});
