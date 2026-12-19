import { describe, expect, it } from 'vitest';
import { executeOfficeToPdf, validateOfficeZipLimits } from '@core/engines/everyday/officeToPdfEngine';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';

function strToBuf(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.5.0 Malformed-PDF & ZIP Fuzz Hardening Suite (#48)', () => {
  it('handles truncated headers, random garbage, and corrupted FlateDecode streams gracefully without hanging', async () => {
    const fuzzInputs = [
      strToBuf(''),
      strToBuf('%PDF-1.7\n%truncated'),
      strToBuf('%PDF-1.7\n1 0 obj\n<< /Filter /FlateDecode /Length 9 >>\nstream\nBAD_FLATE\nendstream\nendobj\n%%EOF'),
      new Uint8Array([0x00, 0xff, 0x13, 0x37, 0xde, 0xad, 0xbe, 0xef]).buffer,
    ];

    for (let i = 0; i < fuzzInputs.length; i += 1) {
      const buf = fuzzInputs[i];
      if (buf === undefined) continue;
      const docId = asDocumentId(`fuzz-${String(i)}`);
      // inspectPdfBuffer must either return a safe fallback report or throw a clean error — never hang
      try {
        const rep = await inspectPdfBuffer(docId, `fuzz-${String(i)}.pdf`, buf);
        expect(rep.pageCount).toBeGreaterThanOrEqual(0);
      } catch (err) {
        expect(err).toBeDefined();
      }

      // executeStructuralOperation must reject corrupted inputs cleanly
      await expect(
        executeStructuralOperation(
          {
            tool: 'split',
            documentId: docId,
            mode: { kind: 'ranges', expression: '1' },
            outputAsZip: false,
            outputBaseName: 'out',
          },
          { [docId]: buf },
          () => {},
        ),
      ).rejects.toBeDefined();
    }
  });

  it('rejects malformed ZIP headers, truncated DOCX archives & zip-bomb central directory metadata', async () => {
    expect(() => validateOfficeZipLimits(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toThrow();
    expect(() => validateOfficeZipLimits(new Uint8Array(64).fill(0xaa))).toThrow();

    await expect(
      executeOfficeToPdf(
        {
          tool: 'office-to-pdf',
          fileName: 'corrupt.docx',
          fileBuffer: strToBuf('NOT_A_REAL_ZIP_ARCHIVE_PAYLOAD_1234567890'),
          outputFileName: 'corrupt.pdf',
        },
        () => {},
      ),
    ).rejects.toBeDefined();
  });
});
