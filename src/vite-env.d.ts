/// <reference types="vite/client" />

declare const __APP_VERSION__: string | undefined;

declare module 'pdfjs-dist/legacy/build/pdf.min.mjs' {
  const reader: Record<string, unknown>;
  export = reader;
}

declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs' {
  const workerExports: Record<string, unknown>;
  export = workerExports;
}
