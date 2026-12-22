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

async function setThemeViaSettingsMenu(page: Page, mode: 'light' | 'dark'): Promise<void> {
  const menuBtn = page.getByTestId('header-menu-button');
  await menuBtn.click();
  await page.getByRole('combobox', { name: /Theme mode|المظهر/i }).selectOption(mode);
  await menuBtn.click();
}

async function switchLanguageViaMenu(page: Page): Promise<void> {
  const menuBtn = page.getByTestId('header-menu-button');
  await menuBtn.click();
  const language = page.getByRole('combobox', { name: /Language|اللغة/i });
  await language.selectOption((await language.inputValue()) === 'ar' ? 'en' : 'ar');
  await menuBtn.click();
}

test.describe('Dual-Theme, Bilingual RTL/LTR & Visual Token Regression Suite', () => {
  test('verifies computed CSS tokens and captures home screenshots across all 4 theme/language combinations', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('pdftoolbox.locale', 'ar');
      window.localStorage.setItem('pdftoolbox.theme.mode.v1', 'dark');
      window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
    });

    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    // The privacy badge lives in the header menu.
    await page.getByTestId('header-menu-button').click();
    await page.getByRole('tab', { name: 'الخصوصية' }).click();
    await expect(page.getByTestId('privacy-badge')).toBeVisible();
    await page.getByRole('tab', { name: 'المظهر' }).click();
    await page.getByTestId('header-menu-button').click();

    await assertDesignTokensLoaded(page, 'dark');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-ar-dark.png', fullPage: true });

    await setThemeViaSettingsMenu(page, 'light');
    await assertDesignTokensLoaded(page, 'light');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-ar-light.png', fullPage: true });

    await switchLanguageViaMenu(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await assertDesignTokensLoaded(page, 'light');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-en-light.png', fullPage: true });

    await setThemeViaSettingsMenu(page, 'dark');
    await assertDesignTokensLoaded(page, 'dark');
    await page.screenshot({ path: 'test-results/visual-snapshots/home-en-dark.png', fullPage: true });
  });

  test('opens job-based sidebar with role filters and hidden #styleguide QA route', async ({ page }) => {
    await page.goto('/#styleguide');
    await expect(page.getByText(/Style Guide|دليل التصميم/i)).toBeVisible();

    await page.getByRole('button', { name: /Back to App|العودة للتطبيق/i }).click();
    await page.getByRole('button', { name: /All Tools|كل الأدوات/i }).first().click();
    // One "Tools for" choice instead of a row of role chips (v5.9).
    const roleChoice = page.getByRole('combobox', { name: /Filter tools by role|تصفية الأدوات حسب الاستخدام/i });
    await expect(roleChoice.locator('option', { hasText: /Students|الطلاب/ })).toHaveCount(1);
    await expect(roleChoice.locator('option', { hasText: /Teachers|المعلمين/ })).toHaveCount(1);
  });

  test('audits zero horizontal overflow across 320px, 390px, 768px & 1280px in AR/EN and Light/Dark', async ({ page }) => {
    const viewports = [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ] as const;

    for (const locale of ['ar', 'en'] as const) {
      for (const theme of ['light', 'dark'] as const) {
        await page.addInitScript(
          ({ loc, thm }) => {
            window.localStorage.setItem('pdftoolbox.locale', loc);
            window.localStorage.setItem('pdftoolbox.theme.mode.v1', thm);
            window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
          },
          { loc: locale, thm: theme },
        );
        for (const vp of viewports) {
          await page.setViewportSize(vp);
          await page.goto('/');
          await expect(page.getByTestId('header-menu-button')).toBeVisible();
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }));
          expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 2);
        }
      }
    }
  });
});
