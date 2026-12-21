/** Suggestion 5 (v5.9): offline check of digital signatures. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPdfSignatures, formatPdfDate } from '@core/inspection/signatureCheck';

const DIR = path.resolve(__dirname, '../fixtures/signatures');
const load = (name: string): ArrayBuffer => {
  const b = fs.readFileSync(path.join(DIR, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

describe('signature check', () => {
  it('reads who signed, when and why, and confirms the content is intact', async () => {
    const [sig, ...rest] = await checkPdfSignatures(load('signed-self-signed.pdf'));
    expect(rest).toHaveLength(0);
    expect(sig?.signerName).toBe('Registrar Test Signer');
    expect(sig?.reason).toBe('اعتماد جدول الاختبارات');
    expect(sig?.location).toBe('Muscat');
    expect(sig?.integrity).toBe('intact');
    expect(sig?.digestAlgorithm).toBe('SHA-256');
    expect(sig?.coversWholeFile).toBe(true);
  });

  it('says when the file was changed after signing', async () => {
    const [sig] = await checkPdfSignatures(load('signed-then-changed.pdf'));
    expect(sig?.integrity).toBe('intact');
    expect(sig?.coversWholeFile).toBe(false);
    expect(sig?.bytesAddedAfter).toBeGreaterThan(100);
  });

  it('catches signed content that was altered', async () => {
    const [sig] = await checkPdfSignatures(load('signed-content-altered.pdf'));
    expect(sig?.integrity).toBe('altered');
  });

  it('finds no signature in an unsigned file', async () => {
    const b = fs.readFileSync(path.resolve(__dirname, '../fixtures/arabic/chrome-exam-notice.pdf'));
    expect(await checkPdfSignatures(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))).toHaveLength(0);
  });

  it('formats PDF dates', () => {
    expect(formatPdfDate("D:20261201083000+04'00'")).toBe('2026-12-01 08:30 (+04:00)');
    expect(formatPdfDate('D:20261201083000Z')).toBe('2026-12-01 08:30 (UTC)');
  });
});
