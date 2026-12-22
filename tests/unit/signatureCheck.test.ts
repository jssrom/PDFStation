/** Suggestion 5 (v5.9): offline check of digital signatures. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPdfSignatures, decodePdfTextString, formatPdfDate } from '@core/inspection/signatureCheck';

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

  it('is not fooled when the stored hash is rewritten to match the changed content', async () => {
    const [sig] = await checkPdfSignatures(load('signed-hash-forged.pdf'));
    expect(sig?.integrity).toBe('altered');
  });

  it.each([
    ['signed-rsa-chain.pdf', 'Aisha Signer', 'SHA-256'],
    ['signed-rsa-pss.pdf', 'Pss Signer', 'SHA-512'],
    ['signed-ecdsa-pades.pdf', 'EC Signer', 'SHA-256'],
  ])('verifies %s with the key in its certificate', async (file, signer, hash) => {
    const [sig] = await checkPdfSignatures(load(file));
    expect(sig?.integrity).toBe('intact');
    expect(sig?.digestAlgorithm).toBe(hash);
    // The certificate's name, not the free-text /Name ("A Bank Inc" in the first file).
    expect(sig?.signerName).toBe(signer);
    expect(sig?.selfIssued).toBe(false);

    const changed = new Uint8Array(load(file));
    const at = changed.indexOf(0x20, 600);
    changed[at] = 0x09;
    expect((await checkPdfSignatures(changed.buffer))[0]?.integrity).toBe('altered');
  });

  it('says when the certificate was made by the signer', async () => {
    expect((await checkPdfSignatures(load('signed-self-signed.pdf')))[0]?.selfIssued).toBe(true);
  });

  it('reads Persian and Urdu names stored as raw UTF-16 bytes', () => {
    const name = 'چنگیز ژاله';
    const bytes = [0xfe, 0xff, ...Array.from(name).flatMap((ch) => [ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 0xff])];
    expect(decodePdfTextString(`(${String.fromCharCode(...bytes)})`)).toBe(name);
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
