import { summarizeFeedbackForTool } from './feedbackStore';
import { formatApproxSizeBucket } from './workspaceUxUtils';

export interface PrivateProblemReportContext {
  readonly appVersion: string;
  readonly toolId: string;
  readonly locale: 'ar' | 'en';
  readonly errorCode?: string;
  readonly errorSummary?: string;
  readonly failureStage?: string;
  readonly approxFileBytes?: number;
  readonly includeDiagnostics?: boolean;
  readonly includeLocalFeedback?: boolean;
}

export interface PrivateProblemReportDraft {
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

const REPO_ISSUES_BASE = 'https://github.com/jssrom/PDFStation/issues/new';
const FILE_EXT_GROUP = '(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|csv|zip|txt|md|svg|ttf|otf|json|bin)';

/**
 * Aggressively scrubs filenames (Arabic, Unicode, spaces, DOCX/PDF/etc.),
 * file paths, and quoted user strings so personal names never leak into URLs (F10).
 */
export function sanitizeDiagnosticText(raw: string): string {
  return raw
    .replace(/"[^"\n]{1,180}"/g, '[redacted]')
    .replace(/«[^»\n]{1,180}»/g, '[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/(?:\+|00)\d[\d\s()-]{6,18}\d/g, '[redacted-phone]')
    .replace(/(?<![0-9٠-٩])[0-9٠-٩]{7,14}(?![0-9٠-٩])/g, '[redacted-id]')
    .replace(/[A-Za-z]:\\[^\s,;:)]+/g, '[redacted-path]')
    .replace(/(?:\/[\p{L}\p{N}._ -]+){2,}/gu, '[redacted-path]')
    .replace(new RegExp(`[\\p{L}\\p{N}._-]+(?:\\s+[\\p{L}\\p{N}._-]+){0,3}\\.${FILE_EXT_GROUP}\\b`, 'giu'), '[redacted-file]')
    .replace(new RegExp(`\\S+\\.${FILE_EXT_GROUP}\\b`, 'giu'), '[redacted-file]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

/**
 * Extracts a safe uppercase error code or generic category without echoing raw user text.
 */
export function classifySafeErrorCode(errorCode?: string, errorSummary?: string): string {
  if (errorCode !== undefined && /^[A-Z0-9_]{3,48}$/.test(errorCode.trim())) {
    return errorCode.trim();
  }
  const s = (errorSummary ?? '').toLowerCase();
  if (s.length === 0) return 'NONE';
  if (s.includes('arabic') || s.includes('font')) return 'ARABIC_FONT_REQUIRED';
  if (s.includes('password') || s.includes('encrypt')) return 'ENCRYPTED_OR_PASSWORD_ERROR';
  if (s.includes('memory') || s.includes('quota')) return 'MEMORY_OR_QUOTA_ERROR';
  if (s.includes('omr') || s.includes('fiducial') || s.includes('template')) return 'OMR_TEMPLATE_OR_ALIGNMENT_ERROR';
  if (s.includes('corrupt') || s.includes('invalid')) return 'INVALID_OR_CORRUPTED_PDF';
  return 'PROCESSING_ERROR';
}

export function buildPrivateProblemReportDraft(ctx: PrivateProblemReportContext): PrivateProblemReportDraft {
  const safeCode = classifySafeErrorCode(ctx.errorCode, ctx.errorSummary);
  const browserInfo =
    ctx.includeDiagnostics === true && typeof navigator !== 'undefined'
      ? navigator.userAgent.slice(0, 140)
      : null;
  const feedbackNote = ctx.includeLocalFeedback === true ? summarizeFeedbackForTool(ctx.toolId) : null;
  const scrubbedDetail =
    ctx.includeDiagnostics === true && ctx.errorSummary !== undefined && ctx.errorSummary.trim().length > 0
      ? sanitizeDiagnosticText(ctx.errorSummary)
      : null;

  const title = `[Bug] Tool: ${ctx.toolId} (v${ctx.appVersion})`;
  const body = [
    '### Environment (auto-filled — no user files or filenames included)',
    `- **App Version:** v${ctx.appVersion}`,
    `- **Active Tool:** \`${ctx.toolId}\``,
    `- **UI Locale:** ${ctx.locale}`,
    `- **Error Code:** \`${safeCode}\``,
    ...(ctx.failureStage !== undefined && ctx.failureStage.trim().length > 0 ? [`- **Failure Stage:** \`${sanitizeDiagnosticText(ctx.failureStage)}\``] : []),
    ...(ctx.approxFileBytes !== undefined && ctx.approxFileBytes > 0 ? [`- **Approx. File Size Bucket:** ${formatApproxSizeBucket(ctx.approxFileBytes)}`] : []),
    ...(browserInfo !== null ? [`- **Browser (opted in):** ${browserInfo}`] : []),
    ...(scrubbedDetail !== null ? [`- **Scrubbed Summary (opted in):** ${scrubbedDetail}`] : []),
    ...(feedbackNote !== null ? [`- **Local Tool Rating Summary (opted in):** ${feedbackNote}`] : []),
    '',
    '### Steps to Reproduce',
    '1. ',
    '2. ',
  ].join('\n');

  const params = new URLSearchParams({ title, body });
  return {
    title,
    body,
    url: `${REPO_ISSUES_BASE}?${params.toString()}`,
  };
}

export function buildPrivateProblemReportUrl(ctx: PrivateProblemReportContext): string {
  return buildPrivateProblemReportDraft(ctx).url;
}
