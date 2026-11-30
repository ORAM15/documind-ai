import { test, expect } from '@playwright/test';
import { registerUser, uploadAndIndexSamplePdf } from './helpers/e2eHelper.js';

test.describe('AI Document Chat', () => {
  test('ask question in Fast RAG mode and receive answer with citations', async ({ page }) => {
    await registerUser(page, { name: 'Chat Tester' });
    await uploadAndIndexSamplePdf(page);

    await page.goto('/chat');
    await expect(page.getByText(/Ask anything about sample\.pdf/i)).toBeVisible();

    const input = page.getByPlaceholder(/Ask a question|Type your question/i);
    await input.fill('What is gradient descent used for?');
    await page.locator('form button[type="submit"]').click();

    // Wait for assistant response
    await expect(page.getByText(/optimization|loss/i).first()).toBeVisible({ timeout: 45_000 });
    // Citations badge / page reference
    await expect(page.getByText(/Pages:/i).first()).toBeVisible({ timeout: 15_000 });
  });
});
