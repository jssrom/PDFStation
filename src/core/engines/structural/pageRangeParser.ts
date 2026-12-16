import { PdfToolboxDomainError } from '../../errors';
import type { SplitMode } from '../../types';

export function parseRangeExpression(
  expression: string,
  totalPages: number,
): readonly (readonly number[])[] {
  if (totalPages <= 0) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'Document has no pages.');
  }

  const trimmed = expression.trim();
  if (trimmed.length === 0) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'Page range expression is empty.');
  }

  const segments = trimmed
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (segments.length === 0) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'No valid page segments found.');
  }

  const MAX_EXPANDED_PAGES = 2000;
  let totalExpanded = 0;
  const groups: number[][] = [];

  for (const segment of segments) {
    if (segment.includes('-')) {
      const parts = segment.split('-').map((p) => p.trim().toLowerCase());
      if (parts.length !== 2) {
        throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Invalid range segment: "${segment}"`);
      }

      const startRaw = parts[0];
      const endRaw = parts[1];
      if (startRaw === undefined || endRaw === undefined) {
        throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Invalid range segment: "${segment}"`);
      }

      const start = parsePageToken(startRaw, totalPages);
      const end = parsePageToken(endRaw, totalPages);

      if (start > end) {
        throw new PdfToolboxDomainError(
          'INVALID_PAGE_RANGE',
          `Range start (${String(start)}) is greater than end (${String(end)}).`,
        );
      }

      const group: number[] = [];
      totalExpanded += end - start + 1;
      if (totalExpanded > MAX_EXPANDED_PAGES) {
        throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Selection exceeds maximum of ${String(MAX_EXPANDED_PAGES)} expanded pages.`);
      }
      for (let page = start; page <= end; page += 1) {
        group.push(page - 1);
      }
      groups.push(group);
    } else {
      const page = parsePageToken(segment.toLowerCase(), totalPages);
      totalExpanded += 1;
      if (totalExpanded > MAX_EXPANDED_PAGES) {
        throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Selection exceeds maximum of ${String(MAX_EXPANDED_PAGES)} expanded pages.`);
      }
      groups.push([page - 1]);
    }
  }

  return groups;
}

function parsePageToken(token: string, totalPages: number): number {
  if (token === 'end' || token === 'last') {
    return totalPages;
  }
  if (!/^\d+$/.test(token)) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Invalid page number: "${token}"`);
  }
  const num = Number.parseInt(token, 10);
  if (num < 1 || num > totalPages) {
    throw new PdfToolboxDomainError(
      'INVALID_PAGE_RANGE',
      `Page ${String(num)} is out of bounds (1-${String(totalPages)}).`,
    );
  }
  return num;
}

export function resolveSplitGroups(
  mode: SplitMode,
  totalPages: number,
): readonly (readonly number[])[] {
  if (totalPages <= 0) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'Document has no pages.');
  }

  switch (mode.kind) {
    case 'ranges':
      return parseRangeExpression(mode.expression, totalPages);

    case 'every-n': {
      if (!Number.isInteger(mode.interval) || mode.interval < 1) {
        throw new PdfToolboxDomainError(
          'INVALID_PAGE_RANGE',
          'Split interval must be a positive integer.',
        );
      }
      const MAX_EXPANDED_PAGES = 2000;
  let totalExpanded = 0;
  const groups: number[][] = [];
      for (let i = 0; i < totalPages; i += mode.interval) {
        const chunk: number[] = [];
        const limit = Math.min(i + mode.interval, totalPages);
        for (let p = i; p < limit; p += 1) {
          chunk.push(p);
        }
        groups.push(chunk);
      }
      return groups;
    }

    case 'extract-all': {
      const MAX_EXPANDED_PAGES = 2000;
  let totalExpanded = 0;
  const groups: number[][] = [];
      for (let i = 0; i < totalPages; i += 1) {
        groups.push([i]);
      }
      return groups;
    }
  }
}
