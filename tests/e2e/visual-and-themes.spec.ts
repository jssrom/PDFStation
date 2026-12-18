import { expect, test, type Page } from '@playwright/test';

async function assertDesignTokensLoaded(page: Page, expectedTheme: 'dark' | 'light'): Promise<void> {
  const styles = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    return {
      theme: document.documentElement.dataset.theme ?? '',
      bgApp: rootStyle.getPropertyValue('--bg-app').trim(),
      surfaceCard: rootStyle.getPropertyValue('--surface-card').trim(),
      accentStrong: rootStyle.getPropertyValue('--accent-strong').trim(),
      bodyBg: bodyStyle.backgroundColor,
    };
  });
  expect(styles.theme).toBe(expectedTheme);
  expect(styles.bgApp).not.toBe('');
  expect(styles.surfaceCard).not.toBe('');
  expect(styles.accentStrong).not.toBe('');
  expect(styles.bodyBg).not.toBe('rgba(0, 0, 0, 0)');
}

test.describe('Dual-Theme, Bilingual RTL/LTR & Visual Token Regression Suite', () => {
  test('verifies computed CSS tokens and captures home screenshots across all 4 theme/language combinations', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('pdftoolbox.locale', 'ar');
      window.localStorage.setItem('pdftoolbox.theme.mode.v1', 'dark');
    });

    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.getByTestId('privacy-badge')).toBeVisible();

    await assertDesignTokensLoaded(page, 'dark');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-ar-dark.png', fullPage: true });

    await page.getByRole('button', { name: /Toggle theme|تبديل المظهر/i }).click();
    await assertDesignTokensLoaded(page, 'light');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-ar-light.png', fullPage: true });

    await page.getByRole('button', { name: /Switch language|تبديل اللغة/i }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await assertDesignTokensLoaded(page, 'light');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-en-light.png', fullPage: true });

    await page.getByRole('button', { name: /Privacy & Session Menu|إعدادات الخصوصية/i }).click();
    await page.getByLabel(/Theme mode|المظهر/i).selectOption('dark');
    await page.getByRole('button', { name: /Privacy & Session Menu|إعدادات الخصوصية/i }).click();
    await assertDesignTokensLoaded(page, 'dark');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-en-dark.png', fullPage: true });
  });

  test('opens job-based sidebar with role filters and hidden #styleguide QA route', async ({ page }) => {
    await page.goto('/#styleguide');
    await expect(page.getByText(/Style Guide|دليل التصميم/i)).toBeVisible();

    await page.getByRole('button', { name: /Back to App|العودة للتطبيق/i }).click();
    await page.getByRole('button', { name: /All Tools|كل الأدوات/i }).click();
    await expect(page.getByRole('tab', { name: /Student|طالب/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Teacher|معلم/i })).toBeVisible();
  });
});
