/**
 * The Android app (folder /android) shows PDF Station in a window that has no way to reach the internet:
 * the app does not ask Android for that permission. A window like this has no downloads, no share menu
 * no printing and no "open with" of its own, so the app offers a few small doors. This is the page's side of them:
 *
 *  - files that another app shared or opened come in through /__app/shared (answered inside the phone),
 *  - results go out in pieces through `PdfStationApp`, into Downloads or into Android's share menu,
 *  - a page can be printed, and the bars around the page follow its colours.
 *
 * On the website `PdfStationApp` does not exist and nothing here runs.
 */
interface AndroidDoors {
  /** Starts a file and returns its number, or an empty text when the phone has no room. */
  begin(fileName: string, mimeType: string): string;
  /** Adds the next piece, as Base64. */
  write(id: string, piece: string): boolean;
  /** Puts the finished file into Downloads and shows `message`. */
  save(id: string, message: string): boolean;
  /** Opens Android's share menu with the finished file. */
  share(id: string): boolean;
  cancel(id: string): void;
  /** Opens Android's print dialog with this page. */
  print(html: string, title: string): void;
  /** Gives the bars above and below the page's colour. */
  theme(dark: boolean): void;
}

declare global {
  interface Window {
    readonly PdfStationApp?: AndroidDoors;
  }
}

export const PUBLIC_ADDRESS = 'https://jssrom.github.io/PDFStation/';
export const SHARED_FILES_EVENT = 'pdfstation:shared';
const SHARED_FILES_PATH = '/__app/shared';
/** Divisible by three, so that the Base64 pieces can be put back together one by one. */
export const PIECE_BYTES = 768 * 1024;

export const inAndroidApp = (): boolean => typeof window !== 'undefined' && window.PdfStationApp !== undefined;

function base64Of(piece: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      resolve(text.slice(text.indexOf(',') + 1));
    };
    reader.onerror = () => { reject(reader.error ?? new Error('read failed')); };
    reader.readAsDataURL(piece);
  });
}

async function handOver(blob: Blob, fileName: string, finish: (doors: AndroidDoors, id: string) => boolean): Promise<boolean> {
  const doors = window.PdfStationApp;
  if (doors === undefined) return false;
  const id = doors.begin(fileName, blob.type.split(';')[0] ?? '');
  if (id === '') return false;
  try {
    for (let at = 0; at < blob.size; at += PIECE_BYTES) {
      if (!doors.write(id, await base64Of(blob.slice(at, at + PIECE_BYTES)))) throw new Error('write failed');
    }
    return finish(doors, id);
  } catch {
    doors.cancel(id);
    return false;
  }
}

export const saveInAndroid = (blob: Blob, fileName: string, message: string): Promise<boolean> =>
  handOver(blob, fileName, (doors, id) => doors.save(id, message));

export const shareInAndroid = (blob: Blob, fileName: string): Promise<boolean> =>
  handOver(blob, fileName, (doors, id) => doors.share(id));

export const printInAndroid = (html: string, title: string): void => { window.PdfStationApp?.print(html, title); };

interface SharedEntry {
  readonly url: string;
  readonly name: string;
  readonly type: string;
}

/** Takes the files that are waiting. Each batch is handed out once, so a reload does not add it again. */
async function takeSharedFiles(): Promise<readonly File[]> {
  const list = (await (await fetch(SHARED_FILES_PATH)).json()) as readonly SharedEntry[];
  const files: File[] = [];
  for (const entry of list) {
    const answer = await fetch(entry.url);
    if (answer.ok) files.push(new File([await answer.blob()], entry.name, { type: entry.type }));
  }
  return files;
}

/** Calls `onFiles` for what was shared before the page was ready, and again for every later share. */
export function receiveAndroidFiles(onFiles: (files: readonly File[]) => void): () => void {
  if (!inAndroidApp()) return () => { /* the website */ };
  const take = (): void => {
    void takeSharedFiles().then((files) => { if (files.length > 0) onFiles(files); }, () => { /* nothing waiting */ });
  };
  window.addEventListener(SHARED_FILES_EVENT, take);
  take();
  return () => { window.removeEventListener(SHARED_FILES_EVENT, take); };
}
