import { inAndroidApp, printInAndroid } from '@pwa/androidApp';

export interface PrintPage {
  readonly doc: Document;
  /** Opens the print dialog as soon as the fonts and pictures of the page are there. */
  print(): void;
}

/** An empty page to fill and print: a new window in the browser, Android's print dialog in the app. Null when the browser blocks the window. */
export function openPrintPage(title: string, size = 'width=850,height=1000'): PrintPage | null {
  if (inAndroidApp()) {
    const doc = document.implementation.createHTMLDocument(title);
    return { doc, print: () => { printInAndroid(`<!doctype html>${doc.documentElement.outerHTML}`, title); } };
  }
  const win = window.open('', '_blank', size);
  if (win === null) return null;
  win.opener = null;
  const doc = win.document;
  doc.title = title;
  return {
    doc,
    print: () => {
      const pictures = Array.from(doc.images, (img) => img.decode().catch(() => { /* print the rest */ }));
      void Promise.all([doc.fonts.ready, ...pictures]).then(() => { win.setTimeout(() => { win.focus(); win.print(); }, 80); });
    },
  };
}
