export type Locale = 'ar' | 'en';
export type TextDirection = 'rtl' | 'ltr';

export interface TranslationDictionary {
  readonly app: {
    readonly title: string;
    readonly subtitle: string;
    readonly privacyBadge: string;
    readonly offlineReady: string;
    readonly offlineActive: string;
    readonly switchLanguage: string;
    readonly toggleTheme: string;
    readonly dropHint: string;
    readonly pagesLabel: string;
    readonly readyResultTitle: string;
  };
  readonly tools: {
    readonly merge: string;
    readonly split: string;
    readonly organize: string;
    readonly compress: string;
    readonly flatten: string;
    readonly metadata: string;
    readonly imagesToPdf: string;
    readonly pdfToImages: string;
  };
  readonly warnings: {
    readonly digitalSignatureTitle: string;
    readonly digitalSignatureBody: string;
    readonly embeddedScriptsTitle: string;
    readonly embeddedScriptsBody: string;
    readonly encryptedTitle: string;
    readonly encryptedBody: string;
    readonly corruptedTitle: string;
    readonly corruptedBody: string;
  };
  readonly compression: {
    readonly webPreset: string;
    readonly balancedPreset: string;
    readonly printPreset: string;
    readonly noSavingsNotice: string;
    readonly savedPrefix: string;
  };
  readonly actions: {
    readonly selectFiles: string;
    readonly process: string;
    readonly cancel: string;
    readonly download: string;
    readonly clearAll: string;
    readonly wipeMetadataForPrivacy: string;
  };
  readonly errors: {
    readonly invalidPageRange: string;
    readonly memoryLimitExceeded: string;
    readonly wasmLoadFailed: string;
    readonly unknownError: string;
  };
}
