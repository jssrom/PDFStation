export interface PrivateProblemReportContext {
  readonly appVersion: string;
  readonly toolId: string;
  readonly locale: 'ar' | 'en';
  readonly errorSummary?: string;
}

const REPO_ISSUES_BASE = 'https://github.com/jssrom/PDFToolbox-WASM/issues/new';

/**
 * UX 6: Builds a privacy-safe GitHub issue URL containing only app version, active tool ID,
 * browser user agent, locale, and sanitized error summary — never any file name or document bytes.
 */
export function buildPrivateProblemReportUrl(ctx: PrivateProblemReportContext): string {
  const browserInfo =
    typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 140) : 'Unknown Browser';
  const safeError = (ctx.errorSummary ?? 'None')
    .replace(/[A-Za-z0-9._-]+\.(?:pdf|png|jpg|jpeg|csv|zip)/gi, '[redacted-filename]')
    .slice(0, 260);

  const title = `[Bug] Tool: ${ctx.toolId} (v${ctx.appVersion})`;
  const body = [
    '### Environment (auto-filled — no user files included)',
    `- **App Version:** v${ctx.appVersion}`,
    `- **Active Tool:** \`${ctx.toolId}\``,
    `- **UI Locale:** ${ctx.locale}`,
    `- **Browser:** ${browserInfo}`,
    `- **Error Message:** ${safeError}`,
    '',
    '### Steps to Reproduce',
    '1. ',
    '2. ',
  ].join('\n');

  const params = new URLSearchParams({ title, body });
  return `${REPO_ISSUES_BASE}?${params.toString()}`;
}
