import { PUBLIC_ADDRESS, inAndroidApp, shareInAndroid } from '@pwa/androidApp';
import { downloadBlob } from './safeDownload';

/** A square picture with the two scores. It says nothing about the file: no name, no words, no page. */
const SIZE = 1080;

export async function drawScorePicture(before: number, after: number, isAr: boolean): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext('2d');
  if (c === null) throw new Error('No canvas');
  const face = isAr ? 'Alexandria, DM, sans-serif' : 'DM, sans-serif';
  // The fonts of the page, once they are there. Without them the picture still works.
  await Promise.all([`700 60px ${face}`, `400 60px ${face}`].map((f) => document.fonts.load(f, isAr ? 'سلامة 0' : 'Score 0'))).catch(() => undefined);
  c.fillStyle = '#10132b';
  c.fillRect(0, 0, SIZE, SIZE);
  c.textAlign = 'center';
  c.direction = isAr ? 'rtl' : 'ltr';
  const write = (text: string, x: number, y: number, size: number, weight: number, colour: string): void => {
    c.font = `${String(weight)} ${String(size)}px ${face}`;
    c.fillStyle = colour;
    c.fillText(text, x, y, SIZE - 120);
  };
  write(isAr ? 'أصلحتُ العربية في ملف PDF' : 'I repaired the Arabic in a PDF', SIZE / 2, 190, 60, 700, '#ffffff');
  const ring = (x: number, score: number, colour: string, label: string): void => {
    const [y, r] = [540, 165];
    c.lineWidth = 26;
    c.lineCap = 'round';
    c.strokeStyle = '#2a2f55';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = colour;
    c.beginPath(); c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100); c.stroke();
    write(String(score), x, y + 42, 120, 700, '#ffffff');
    write(label, x, y + 260, 44, 400, '#c9cce6');
  };
  const [first, second] = isAr ? [780, 300] : [300, 780];
  ring(first, before, '#f59e6b', isAr ? 'قبل' : 'Before');
  ring(second, after, '#5fd6a2', isAr ? 'بعد' : 'After');
  write(isAr ? '←' : '→', SIZE / 2, 565, 80, 400, '#c9cce6');
  write(isAr ? 'محطة PDF: مجاناً، والملف لا يغادر جهازك' : 'PDF Station: free, and the file never leaves your device', SIZE / 2, 935, 40, 400, '#ffffff');
  c.direction = 'ltr';
  write(PUBLIC_ADDRESS.replace(/^https:\/\/|\/$/g, ''), SIZE / 2, 1000, 36, 400, '#b69bff');
  return new Promise((resolve, reject) => { canvas.toBlob((blob) => { if (blob === null) reject(new Error('No picture')); else resolve(blob); }, 'image/png'); });
}

/** True when the picture was saved to the device, because there is no share window. */
export async function shareScorePicture(before: number, after: number, isAr: boolean): Promise<boolean> {
  const blob = await drawScorePicture(before, after, isAr);
  const name = 'arabic-pdf-score.png';
  const file = new File([blob], name, { type: 'image/png' });
  if (inAndroidApp()) { await shareInAndroid(file, name); return false; }
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* closed without sharing */ }
    return false;
  }
  downloadBlob(blob, name);
  return true;
}
