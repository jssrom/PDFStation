import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIECE_BYTES, saveInAndroid, shareInAndroid } from '../../src/pwa/androidApp';

/** Reads a Blob the way the browser does it, for Node. */
class Reader {
  public result: string | null = null;
  public error: Error | null = null;
  public onload: (() => void) | null = null;
  public onerror: (() => void) | null = null;
  public readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
      this.onload?.();
    });
  }
}

const calls: string[] = [];
let pieces: Buffer[] = [];
let roomFor = Number.POSITIVE_INFINITY;

beforeEach(() => {
  calls.length = 0;
  pieces = [];
  roomFor = Number.POSITIVE_INFINITY;
  vi.stubGlobal('FileReader', Reader);
  vi.stubGlobal('window', {
    PdfStationApp: {
      begin: (name: string, type: string) => { calls.push(`begin ${name} ${type}`); return 'one'; },
      write: (_id: string, piece: string) => {
        if (pieces.length >= roomFor) return false;
        // Android puts each piece back on its own, so no piece but the last may end in the middle of three bytes.
        pieces.push(Buffer.from(piece, 'base64'));
        return true;
      },
      save: (_id: string, message: string) => { calls.push(`save ${message}`); return true; },
      share: () => { calls.push('share'); return true; },
      cancel: () => { calls.push('cancel'); },
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('handing a finished file to the Android app', () => {
  it('sends a big file in pieces that fit together again', async () => {
    const bytes = Uint8Array.from({ length: 2 * PIECE_BYTES + 12_345 }, (_, i) => (i * 31) % 251);
    expect(await saveInAndroid(new Blob([bytes], { type: 'text/csv;charset=utf-8' }), 'list.csv', 'Saved')).toBe(true);
    expect(pieces).toHaveLength(3);
    expect(Buffer.concat(pieces).equals(Buffer.from(bytes))).toBe(true);
    expect(calls).toEqual(['begin list.csv text/csv', 'save Saved']);
  });

  it('gives up cleanly when the phone is full', async () => {
    roomFor = 1;
    expect(await shareInAndroid(new Blob([new Uint8Array(PIECE_BYTES * 2)]), 'big.pdf')).toBe(false);
    expect(calls.at(-1)).toBe('cancel');
  });
});

describe('the Android app keeps files on the phone', () => {
  const read = (file: string): string => readFileSync(`android/app/src/main/${file}`, 'utf8');
  const manifest = read('AndroidManifest.xml').replace(/<!--[\s\S]*?-->/g, '');

  it('asks for the camera and for nothing else, above all not for the internet', () => {
    expect([...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map((m) => m[1])).toEqual(['android.permission.CAMERA']);
  });

  it('keeps its data out of backups, and WebView away from Google', () => {
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toMatch(/EnableSafeBrowsing" android:value="false"/);
    expect(manifest).toMatch(/MetricsOptOut" android:value="true"/);
  });

  it('lets the page load from inside the app only', () => {
    const rules = read('java/io/github/jssrom/pdfstation/SiteFiles.java');
    expect(rules).toContain(`"connect-src 'self' blob: data:"`);
    expect(rules).not.toMatch(/https:\/\/(?!")/);
  });
});

describe('the website never offers a share menu entry that could upload', () => {
  it('has no share_target in its manifest', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).not.toMatch(/^\s*share_target\s*:/m);
  });
});
