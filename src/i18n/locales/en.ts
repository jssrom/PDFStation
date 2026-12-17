import type { TranslationDictionary } from '../types';

export const enDictionary: TranslationDictionary = {
  app: {
    title: 'PDFToolbox-WASM',
    subtitle: '100% local in-browser PDF processing with zero uploads',
    privacyBadge: '100% Local • Zero Network Requests',
    offlineReady: 'Offline Ready',
    offlineActive: 'Offline Mode Active — Running Locally',
    switchLanguage: 'العربية',
    toggleTheme: 'Toggle Theme',
    dropHint: 'Drop PDFs or images here, or click to select (nothing is ever uploaded)',
    pagesLabel: 'pages',
    readyResultTitle: 'Local Processing Complete',
  },
  tools: {
    merge: 'Merge PDFs',
    split: 'Split & Extract',
    organize: 'Organize & Rotate',
    compress: 'True Compress',
    flatten: 'Lock Edits & Remove Hidden Code',
    metadata: 'Edit or Wipe File Details',
    imagesToPdf: 'Images to PDF',
    pdfToImages: 'PDF to Images',
  },
  warnings: {
    digitalSignatureTitle: 'Notice: Digitally Signed Document',
    digitalSignatureBody:
      'Modifying this file will invalidate the digital signature in the exported copy. Your original file remains untouched.',
    embeddedScriptsTitle: 'Security Notice: Embedded Scripts',
    embeddedScriptsBody:
      'Active scripts (/JS or /OpenAction) were detected. Consider using Flatten & Sanitize.',
    encryptedTitle: 'Encrypted Document',
    encryptedBody: 'This document is password-protected and cannot be modified until unlocked.',
    corruptedTitle: 'Partial Structural Corruption',
    corruptedBody: 'Some PDF objects are non-standard; output rendering may vary.',
  },
  compression: {
    webPreset: 'Web (96 DPI) — Smallest Size',
    balancedPreset: 'Balanced (150 DPI) — Recommended',
    printPreset: 'Print (300 DPI) — High Quality',
    noSavingsNotice: 'Compression did not achieve meaningful savings; original file was kept.',
    savedPrefix: 'Saved',
  },
  actions: {
    selectFiles: 'Select Files',
    process: 'Process Locally',
    cancel: 'Cancel',
    download: 'Download File',
    clearAll: 'Clear Workspace',
    wipeMetadataForPrivacy: 'Wipe All for Privacy',
  },
  errors: {
    invalidPageRange: 'Invalid page range syntax. Example: 1-3, 7, 10-end',
    memoryLimitExceeded: 'File size exceeds available memory on this device.',
    wasmLoadFailed: 'Failed to load the WASM processing module. Please update your browser.',
    unknownError: 'An unexpected error occurred during local processing.',
  },
};
