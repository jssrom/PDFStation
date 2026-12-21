export type Locale = 'ar' | 'en';
export type Direction = 'rtl' | 'ltr';
export type TextDirection = Direction;

export interface I18nDictionary {
  readonly app: {
    readonly title: string;
    readonly subtitle: string;
    readonly privacyBadge: string;
    readonly offlineActive: string;
    readonly dropHint: string;
    readonly selectFiles: string;
    readonly processButton: string;
    readonly cancelButton: string;
    readonly downloadButton: string;
    readonly clearWorkspace: string;
    readonly switchLanguage: string;
    readonly toggleTheme: string;
    readonly pagesLabel: string;
    readonly filesLabel: string;
    readonly readyResultTitle: string;
    readonly simpleMode: string;
    readonly allToolsMode: string;
    readonly searchLabel: string;
    readonly settingsLabel: string;
    readonly keepDrafts: string;
    readonly samplePdfButton: string;
    readonly generatingSample: string;
  };
  readonly actions: {
    readonly process: string;
    readonly cancel: string;
    readonly download: string;
    readonly clearAll: string;
    readonly wipeMetadataForPrivacy: string;
  };
  readonly audiences: {
    readonly all: string;
    readonly everyday: string;
    readonly student: string;
    readonly teacher: string;
    readonly designer: string;
  };
  readonly workspace: {
    readonly workingOn: string;
    readonly modeSwitchLabel: string;
    readonly moreToolsLabel: string;
    readonly filterByRole: string;
    readonly sessionTrayTitle: string;
    readonly undoLabel: string;
    readonly redoLabel: string;
    readonly recentTools: string;
    readonly pinnedTools: string;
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
  readonly compression: {
    readonly webPreset: string;
    readonly balancedPreset: string;
    readonly printPreset: string;
    readonly keptOriginalNotice: string;
    readonly noSavingsNotice: string;
  };
  readonly warnings: {
    readonly digitalSignatureTitle: string;
    readonly digitalSignatureBody: string;
    readonly digitalSignatureConfirm: string;
    readonly embeddedScriptsTitle: string;
    readonly embeddedScriptsBody: string;
    readonly encryptedTitle: string;
    readonly encryptedBody: string;
    readonly corruptedTitle: string;
    readonly corruptedBody: string;
  };
  readonly errors: {
    readonly memoryLimitExceeded: string;
    readonly unknownError: string;
  };
}

export type TranslationDictionary = I18nDictionary;
