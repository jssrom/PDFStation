import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import type { ProgressCallback } from '../structural/structuralEngine';

interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
}

interface PdfJsPage {
  getTextContent(): Promise<{ readonly items: readonly PdfJsTextItem[] }>;
  cleanup(): void;
}

interface PdfJsDocument {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
  destroy(): Promise<void>;
}

interface PdfJsModule {
  getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): {
    readonly promise: Promise<PdfJsDocument>;
  };
}

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const MIRROR_BRACKETS: Readonly<Record<string, string>> = {
  '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«',
};

export function normalizeArabicExtractedText(raw: string, reverseVisualRtlRuns: boolean): string {
  const normalized = raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/\u0640+/g, '');

  if (!reverseVisualRtlRuns) return normalized;
  return normalized
    .split('\n')
    .map((line) => fixVisuallyReversedArabicLine(line))
    .join('\n');
}

function fixVisuallyReversedArabicLine(line: string): string {
  if (!ARABIC_CHAR_REGEX.test(line)) return line;
  const tokens = line.match(/[\u0600-\u06FF\s،؛؟]+|[^\u0600-\u06FF\s،؛؟]+/g);
  if (tokens === null) return line;
  const fixedTokens = tokens.map((token) => {
    if (!ARABIC_CHAR_REGEX.test(token)) return MIRROR_BRACKETS[token] ?? token;
    return Array.from(token).reverse().join('');
  });
  return fixedTokens.reverse().join('').replace(/\s{2,}/g, ' ').trim();
}

export async function executeArabicTextFixer(
  op: Extract<CampusToolOperation, { readonly tool: 'arabic-text-fixer' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }
  onProgress(10, 'loading-text-extractor');
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)), useWorkerFetch: false }).promise;
  const pageBlocks: string[] = [];

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        let rawPage = '';
        for (const item of content.items) {
          if (typeof item.str === 'string') {
            rawPage += item.str;
            rawPage += item.hasEOL === true ? '\n' : ' ';
          }
        }
        const cleaned = normalizeArabicExtractedText(rawPage, op.reverseVisualRtlRuns);
        const heading =
          op.outputFormat === 'md'
            ? `## Page ${String(i + 1)}\n\n`
            : `--- Page ${String(i + 1)} ---\n`;
        pageBlocks.push(`${heading}${cleaned}`);
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'fixing-arabic-text');
    }
  } finally {
    await doc.destroy();
  }

  const fullText = pageBlocks.join('\n\n');
  const encoded = new TextEncoder().encode(`\uFEFF${fullText}`);
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  onProgress(100, 'done');
  return {
    extractedText: fullText,
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: op.outputFormat === 'md' ? 'text/markdown' : 'text/plain',
        byteLength: copy.byteLength,
        buffer: copy.buffer,
      },
    ],
  };
}
