/// <reference types="vite/client" />

declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
  const workerExports: Record<string, unknown>;
  export = workerExports;
}
