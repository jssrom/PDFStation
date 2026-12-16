declare module 'mupdf' {
  export interface MuPdfObject {
    get(key: string): MuPdfObject | null;
    delete(key: string): void;
    isDictionary(): boolean;
    isNull(): boolean;
  }

  export interface MuPdfPage {
    getObject(): MuPdfObject;
    destroy(): void;
  }

  export interface MuPdfDocument {
    countPages(): number;
    getTrailer(): MuPdfObject;
    loadPage(index: number): MuPdfPage;
    bake(bakeAnnots: boolean, bakeWidgets: boolean): void;
    saveToBuffer(options: string): { asUint8Array(): Uint8Array };
    needsPassword(): boolean;
    authenticatePassword(password: string): boolean;
    destroy(): void;
  }

  export const PDFDocument: {
    openDocument(buffer: Uint8Array, magic: string): MuPdfDocument;
  };
}
