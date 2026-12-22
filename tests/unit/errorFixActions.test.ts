import { describe, expect, it } from 'vitest';
import { getErrorFixActions } from '@core/utils/errorFixActions';
import { toolboxErrorCodeOf } from '@core/utils/errorLocalizer';

const tools = (fixes: readonly { readonly targetTool: string }[]): string[] => fixes.map((f) => f.targetTool);

describe('Suggestion 14: a fix button for each kind of error', () => {
  it('uses the error type first', () => {
    expect(tools(getErrorFixActions('compress', 'Document is encrypted and requires a password.', 'ENCRYPTED_PDF_REQUIRES_PASSWORD'))).toEqual(['unlock']);
    expect(tools(getErrorFixActions('pdf-to-word', 'No text layer', 'NO_TEXT_LAYER'))).toEqual(['offline-ocr']);
    expect(tools(getErrorFixActions('merge', 'bad xref', 'CORRUPTED_PDF_STRUCTURE'))).toEqual(['repair-pdf']);
    expect(tools(getErrorFixActions('watermark-and-number', 'too big', 'MEMORY_LIMIT_EXCEEDED'))).toEqual(['split', 'compress']);
  });

  it('works the same in Arabic, where the message has no English keywords', () => {
    const ar = 'هذا الملف محمي بكلمة مرور أو أن كلمة المرور غير صحيحة.';
    expect(tools(getErrorFixActions('compress', ar, 'ENCRYPTED_PDF_REQUIRES_PASSWORD'))).toEqual(['unlock']);
  });

  it('does not offer another tool for a cancelled job or a bad page range', () => {
    expect(getErrorFixActions('redact-by-search', 'Operation was cancelled.', 'JOB_CANCELLED')).toEqual([]);
    expect(getErrorFixActions('split', 'Invalid page range', 'INVALID_PAGE_RANGE')).toEqual([]);
  });

  it('suggests OCR when a search finds nothing', () => {
    expect(tools(getErrorFixActions('redact-by-search', '0 matches found for your search term(s).', 'EMPTY_PAGE_SELECTION'))).toEqual(['offline-ocr']);
  });

  it('never points back to the tool that failed, has no duplicates and stops at three', () => {
    const fixes = getErrorFixActions('repair-pdf', 'Something broke', 'UNKNOWN_PROCESSING_ERROR');
    expect(tools(fixes)).not.toContain('repair-pdf');
    expect(new Set(tools(fixes)).size).toBe(fixes.length);
    expect(fixes.length).toBeLessThanOrEqual(3);
  });

  it('still reads the message when there is no error type', () => {
    expect(tools(getErrorFixActions('merge', 'This PDF is password protected', null))).toContain('unlock');
  });

  it('reads the error type from worker errors', () => {
    expect(toolboxErrorCodeOf({ code: 'NO_TEXT_LAYER', message: 'x' })).toBe('NO_TEXT_LAYER');
    expect(toolboxErrorCodeOf({ code: 'SOMETHING_ELSE' })).toBeNull();
    expect(toolboxErrorCodeOf(new Error('plain'))).toBeNull();
    expect(toolboxErrorCodeOf(null)).toBeNull();
  });
});
