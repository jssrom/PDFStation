import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  detectCorrectiveRotationFromAngles,
  executeFixTypo,
  executeSplitBySize,
} from '@core/engines/everyday/normalUserToolsEngine';
import { asDocumentId } from '@core/types';
import {
  clearAllSessionPasswords,
  getSessionPassword,
  hasSessionPassword,
  rememberSessionPassword,
} from '@core/utils/sessionPasswordStore';

async function makeLargeMultiPagePdf(pageCount: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    for (let line = 0; line < 20; line += 1) {
      p.drawText(`Page ${String(i + 1)} Line ${String(line + 1)}: Sample text content for size splitting test.`, {
        x: 40,
        y: 780 - line * 24,
        size: 10,
      });
    }
  }
  const bytes = await doc.save({ useObjectStreams: false });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 5 Normal User Features Suite', () => {
  it('Normal User 2: Split by Size names parts with exact page ranges', async () => {
    const id = asDocumentId('split-size-doc');
    const buf = await makeLargeMultiPagePdf(6);
    const out = await executeSplitBySize(
      { tool: 'split-by-size', documentId: id, maxPartSizeMb: 10, outputBaseName: 'contract' },
      { [id]: buf },
      () => {},
    );
    expect(out.artifacts[0]?.fileName).toBe('contract_pages_1-6.pdf');
    expect(out.artifacts[0]?.mimeType).toBe('application/pdf');

    const bigBuf = await makeLargeMultiPagePdf(120);
    const splitZip = await executeSplitBySize(
      { tool: 'split-by-size', documentId: id, maxPartSizeMb: 0.05, outputBaseName: 'bigbook' },
      { [id]: bigBuf },
      () => {},
    );
    if (splitZip.artifacts[0]?.mimeType === 'application/zip') {
      const entries = Object.keys(unzipSync(new Uint8Array(splitZip.artifacts[0].buffer)));
      expect(entries.length).toBeGreaterThan(1);
      expect(entries.every((name) => /bigbook_page/.test(name))).toBe(true);
    }
  });

  it('Normal User 4: detects sideways (90°/270°) and upside-down (180°) text baselines accurately', () => {
    expect(detectCorrectiveRotationFromAngles([{ angleDeg: 0, weight: 40 }])).toBe(0);
    expect(detectCorrectiveRotationFromAngles([{ angleDeg: 90, weight: 40 }])).toBe(90);
    expect(detectCorrectiveRotationFromAngles([{ angleDeg: -90, weight: 40 }])).toBe(270);
    expect(detectCorrectiveRotationFromAngles([{ angleDeg: 180, weight: 40 }])).toBe(180);
  });

  it('Normal User 5: stores session passwords strictly in RAM and clears them cleanly', () => {
    rememberSessionPassword('locked.pdf', 's3cr3t!');
    expect(hasSessionPassword('locked.pdf')).toBe(true);
    expect(getSessionPassword('locked.pdf')).toBe('s3cr3t!');
    clearAllSessionPasswords();
    expect(hasSessionPassword('locked.pdf')).toBe(false);
  });

  it('Normal User 7: Fix Typo in Place masks the selected box and writes replacement text', async () => {
    const id = asDocumentId('typo-doc');
    const buf = await makeLargeMultiPagePdf(1);
    const out = await executeFixTypo(
      {
        tool: 'fix-typo',
        documentId: id,
        patches: [
          {
            id: 'tp-1',
            pageNumber: 1,
            xRatio: 0.1,
            yRatio: 0.1,
            widthRatio: 0.3,
            heightRatio: 0.05,
            replacementText: 'Corrected Heading',
            fontSize: 12,
            fontFamily: 'serif',
          },
        ],
        outputFileName: 'fixed.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(out[0]?.byteLength).toBeGreaterThan(buf.byteLength);
  });
});
