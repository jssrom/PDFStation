import { expect, test } from '@playwright/test';

test.describe('Dual-Theme, Bilingual RTL/LTR & Style Guide Smoke Suite', () => {
  test('renders Arabic RTL dark mode cleanly and switches to English LTR light mode', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.getByTestId('privacy-badge')).toBeVisible();

    // Switch to English (LTR)
    await page.getByRole('button', { name: /Switch language|تبديل اللغة/i }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // Switch to Light theme
    await page.getByRole('button', { name: /Toggle theme|تبديل المظهر/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('opens job-based sidebar with audience filters and hidden #styleguide QA route', async ({ page }) => {
    await page.goto('/#styleguide');
    await expect(page.getByText(/Style Guide|دليل التصميم/i)).toBeVisible();

    // Return to main app and switch to All Tools sidebar
    await page.getByRole('button', { name: /Back to App|العودة للتطبيق/i }).click();
    await page.getByRole('button', { name: /All Tools|كل الأدوات/i }).click();
    await expect(page.getByRole('tab', { name: /Student|طالب/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Teacher|معلم/i })).toBeVisible();
  });
});
