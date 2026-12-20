/// <reference types="vite/client" />

declare const __APP_VERSION__: string | undefined;

declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
  const workerExports: Record<string, unknown>;
  export = workerExports;
}
