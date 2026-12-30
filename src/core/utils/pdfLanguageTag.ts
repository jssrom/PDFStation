import { PDFBool, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { openLocalPdfJsDocument } from '../rendering/pdfjsLoader';
import { languageOfText, type ScriptLanguage } from './arabicLanguages';
import { savePdfClean } from './pdfCleanSave';

/**
 * Suggestion 4 (v5.9): mark the PDFs the app saves with their language.
 *
 * Without a document language (/Lang in the catalog), screen readers such as NVDA, JAWS, VoiceOver
 * and TalkBack read an Arabic PDF with the device's default voice, often an English one, and
 * accessibility checkers (PDF/UA, government portals) report it as an error. When the document has a
 * title, /DisplayDocTitle makes viewers show the title instead of the file name.
 *
 * Files are left untouched when they already declare a language, are signed (re-saving would break
 * the signature), are encrypted, or are large (re-saving costs time for no visible gain).
 */
export const LANGUAGE_TAG_MAX_BYTES = 25 * 1024 * 1024;

const latin1 = new TextDecoder('latin1');

function hasPdfName(raw: string, name: string): boolean {
  return new RegExp(`/${name}(?=[\\s/<>\\[\\]()%])`).test(raw);
}

/** 'ar', 'fa', 'ur' or 'en' from the text of the first pages, or null when there is (almost) no text. */
export async function detectPdfTextLanguage(bytes: Uint8Array, maxPages = 2): Promise<ScriptLanguage | 'en' | null> {
  const doc = await openLocalPdfJsDocument(bytes);
  try {
    let arabic = 0;
    let latin = 0;
    let text = '';
    for (let i = 1; i <= Math.min(maxPages, doc.numPages); i += 1) {
      const page = await doc.getPage(i);
      try {
        const tc = await page.getTextContent();
        for (const it of tc.items) {
          const s = it.str ?? '';
          text += `${s} `;
          arabic += (s.match(/[\u0621-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF]/g) ?? []).length;
          latin += (s.match(/[A-Za-z]/g) ?? []).length;
        }
      } finally {
        page.cleanup();
      }
    }
    if (arabic + latin < 12) return null;
    // Arabic documents often quote Latin course codes and e-mail addresses.
    return arabic >= latin * 0.4 ? languageOfText(text) : 'en';
  } finally {
    await doc.destroy();
  }
}

export async function addPdfLanguageTag(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  if (buffer.byteLength === 0 || buffer.byteLength > LANGUAGE_TAG_MAX_BYTES) return buffer;
  const bytes = new Uint8Array(buffer);
  const raw = latin1.decode(bytes);
  if (!raw.startsWith('%PDF-')) return buffer;
  if (hasPdfName(raw, 'Lang') || hasPdfName(raw, 'ByteRange') || hasPdfName(raw, 'Encrypt')) return buffer;

  const lang = await detectPdfTextLanguage(bytes);
  if (lang === null) return buffer;

  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  // A signature field can sit in a compressed object stream, out of reach of the byte check.
  const acroForm = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acroForm?.get(PDFName.of('SigFlags')) !== undefined) return buffer;
  doc.catalog.set(PDFName.of('Lang'), PDFString.of(lang));
  if ((doc.getTitle() ?? '').trim().length > 0) {
    const existing = doc.catalog.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
    const prefs = existing ?? doc.context.obj({});
    prefs.set(PDFName.of('DisplayDocTitle'), PDFBool.True);
    if (existing === undefined) doc.catalog.set(PDFName.of('ViewerPreferences'), prefs);
  }
  const saved = await savePdfClean(doc);
  const out = new Uint8Array(saved.byteLength);
  out.set(saved);
  return out.buffer;
}
