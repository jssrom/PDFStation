import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Suggestion 17 (v5.9): automatic accessibility check on every pull request.
 *
 * axe-core checks contrast, labels, names, roles, headings and ARIA on the home page and a few
 * busy tool pages, in Arabic and English. "serious" and "critical" problems fail the build; smaller
 * ones are printed so they can be fixed over time.
 */

const PAGES: readonly { readonly name: string; readonly path: string }[] = [
  { name: 'home', path: '/' },
  { name: 'merge', path: '/?tool=merge' },
  { name: 'redact', path: '/?tool=redact-by-search' },
  { name: 'ocr', path: '/?tool=offline-ocr' },
  { name: 'search many PDFs', path: '/?tool=multi-pdf-search' },
];

// Nothing is tolerated: colour contrast is checked too (v5.9, suggestion 15).
const TEMPORARILY_TOLERATED = new Set<string>();

async function scan(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = results.violations.filter(
    (v) => (v.impact === 'serious' || v.impact === 'critical') && !TEMPORARILY_TOLERATED.has(v.id),
  );
  for (const v of results.violations) {
    console.warn(`[axe] ${v.impact ?? 'n/a'} ${v.id}: ${v.help} (${String(v.nodes.length)} element(s))`);
  }
  expect(
    blocking.map((v) => `${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([]);
}

for (const locale of ['ar', 'en'] as const) for (const theme of ['dark', 'light'] as const) {
  test.describe(`accessibility (${locale}, ${theme})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([loc, thm]) => {
        window.localStorage.setItem('pdftoolbox.locale', loc);
        window.localStorage.setItem('pdftoolbox.theme.mode.v1', thm);
        window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
      }, [locale, theme] as const);
    });

    for (const p of PAGES) {
      test(`${p.name} has no serious accessibility problems`, async ({ page }) => {
        await page.goto(p.path);
        await page.waitForLoadState('networkidle');
        await scan(page);
      });
    }
  });
}
