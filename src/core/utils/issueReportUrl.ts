import { summarizeFeedbackForTool } from './feedbackStore';

export interface PrivateProblemReportContext {
  readonly appVersion: string;
  readonly toolId: string;
  readonly locale: 'ar' | 'en';
  readonly errorSummary?: string;
}

const REPO_ISSUES_BASE = 'https://github.com/jssrom/PDFToolbox-WASM/issues/new';

export function buildPrivateProblemReportUrl(ctx: PrivateProblemReportContext): string {
  const browserInfo =
    typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 140) : 'Unknown Browser';
  const safeError = (ctx.errorSummary ?? 'None')
    .replace(/[A-Za-z0-9._-]+\.(?:pdf|png|jpg|jpeg|csv|zip)/gi, '[redacted-filename]')
    .slice(0, 260);
  const feedbackNote = summarizeFeedbackForTool(ctx.toolId);

  const title = `[Bug] Tool: ${ctx.toolId} (v${ctx.appVersion})`;
  const body = [
    '### Environment (auto-filled — no user files included)',
    `- **App Version:** v${ctx.appVersion}`,
    `- **Active Tool:** \`${ctx.toolId}\``,
    `- **UI Locale:** ${ctx.locale}`,
    `- **Browser:** ${browserInfo}`,
    `- **Error Message:** ${safeError}`,
    ...(feedbackNote !== null ? [`- **Local Tool Feedback:** ${feedbackNote}`] : []),
    '',
    '### Steps to Reproduce',
    '1. ',
    '2. ',
  ].join('\n');

  const params = new URLSearchParams({ title, body });
  return `${REPO_ISSUES_BASE}?${params.toString()}`;
}
