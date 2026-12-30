import type { CampusOptionsState } from '@ui/components/CampusToolPanels';
import type { DesignerOptionsState } from '@ui/components/DesignerToolPanels';
import type { EverydayOptionsState } from '@ui/components/EverydayToolPanels';
import type { Stage5OptionsState } from '@ui/components/StudentToolPanels';
import type { Stage6OptionsState } from '@ui/components/TeacherToolPanels';
import type { ToolOptionsState } from '@ui/components/ToolPanel';

type AllOptions = ToolOptionsState & CampusOptionsState & EverydayOptionsState & Stage5OptionsState & Stage6OptionsState & DesignerOptionsState;
type ChoicesFor<O> = { readonly [K in keyof O]?: readonly Extract<O[K], string | number>[] };

const DIRECTIONS = ['rtl', 'ltr'] as const;
const LANGUAGES = ['ar', 'en'] as const;
const DIGITS = ['arabic-indic', 'western'] as const;
const TEMPLATES = ['classic', 'modern', 'calligraphic'] as const;
const FRONT_STYLES = ['roman', 'arabic-abjad'] as const;
const OCR_LANGUAGES = ['ara', 'eng', 'ara+eng', 'fas+eng', 'urd+eng'] as const;

/**
 * Settings that are a choice from a list. Anything of type string that is not here is text a person
 * typed, so it is never put in a link, never taken from one, and is emptied by "Clear all".
 * TypeScript checks each value against the setting's own type.
 */
export const SETTING_CHOICES = {
  splitKind: ['ranges', 'every-n', 'extract-all'],
  compressionPreset: ['web', 'balanced', 'print'],
  paperSize: ['A4', 'LETTER', 'FIT'],
  orientation: ['portrait', 'landscape', 'auto'],
  exportImageFormat: ['image/png', 'image/jpeg'],
  exportImageDpi: [72, 150, 300],
  watermarkPosition: ['center', 'diagonal', 'top-start', 'bottom-end'],
  pageNumberFormat: DIGITS,
  batchOperationKind: ['compress', 'flatten', 'wipe-metadata'],
  nupSlidesPerPage: [2, 4, 6],
  nupOrientation: ['portrait', 'landscape'],
  invertDpi: [110, 150, 200],
  notePattern: ['blank', 'ruled', 'grid', 'dot-grid'],
  noteInsertMode: ['after-each', 'every-n', 'at-end'],
  normalizeTargetSize: ['A4', 'LETTER'],
  normalizeOrientation: ['portrait', 'landscape', 'auto'],
  coverDirection: DIRECTIONS,
  coverTemplate: TEMPLATES,
  mixedFrontStyle: FRONT_STYLES,
  mixedMainDigits: DIGITS,
  sigPlacement: ['bottom-start', 'bottom-center', 'bottom-end'],
  arabicOutputFormat: ['txt', 'md'],
  ocrLanguage: OCR_LANGUAGES,
  ocrDpi: [150, 200],
  scannerFilter: ['original', 'bw-crisp', 'high-contrast', 'whiteboard-clean'],
  scannerPaperSize: ['A4', 'LETTER', 'FIT'],
  tablesFormat: ['xlsx', 'csv'],
  markdownDirection: DIRECTIONS,
  markdownPaperSize: ['A4', 'LETTER'],
  redactionDpi: [150, 200],
  stampKind: ['true-copy', 'paid', 'approved', 'draft', 'urgent'],
  stampPlacement: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'],
  stampSealStyle: ['classic-box', 'gulf-round-seal'],
  receiptsVatMode: ['exclusive', 'inclusive'],
  qrPlacement: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
  grayscaleDpi: [110, 150, 200],
  typoDefaultFontFamily: ['sans', 'serif', 'mono'],
  errandPreset: ['visa-application', 'ministry-portal', 'university-admission'],
  passportPhotoSize: ['40x60mm', '35x45mm', '51x51mm'],
  letterKind: ['salary-certificate', 'leave-request', 'no-objection'],
  letterLanguage: LANGUAGES,
  photoOcrLanguage: OCR_LANGUAGES,
  attachmentsMode: ['extract', 'attach'],
  dupMode: ['report-only', 'remove-duplicates'],
  acroFormExportMode: ['editable', 'flattened', 'both-zip'],
  smartSigMode: ['detect-only', 'stamp-approved'],
  batchAction: ['compress-balanced', 'wipe-metadata', 'flatten-sanitize', 'rename-only'],
  thesisDirection: DIRECTIONS,
  thesisTemplate: TEMPLATES,
  thesisFrontStyle: FRONT_STYLES,
  thesisMainDigits: DIGITS,
  bibStyle: ['apa', 'ieee'],
  bibLanguage: LANGUAGES,
  cheatSheetColumns: [2, 3],
  notebookDpi: [150, 200],
  bubbleChoices: [4, 5],
  accessibleMode: ['a3-large-print', 'zoom-150'],
  redactSearchDpi: [150, 200],
  perPageQrPlacement: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
  signInDirection: DIRECTIONS,
  anonRotatedStrategy: ['require-review', 'dual-edge'],
  practiceKind: ['arabic-handwriting', 'squared-math', 'millimeter-graph'],
  practicePaperSize: ['A4', 'A3'],
  roomDirection: DIRECTIONS,
  qbDirection: DIRECTIONS,
  gradeReportMissingPolicy: ['exclude-missing', 'count-as-zero'],
  attendScanDirection: DIRECTIONS,
  reportCardLang: LANGUAGES,
  ministryPlanKind: ['weekly-plan', 'lesson-plan'],
  ministryPlanLang: LANGUAGES,
  omrReadChoices: [4, 5],
  modStrategy: ['average', 'higher', 'flag-only'],
  bleedFillMode: ['white', 'extend-edge'],
  exportFormat: ['svg', 'transparent-png'],
  exportDpi: [150, 300],
  stepSheetSize: ['A4', 'SRA3'],
  softProofProfile: ['fogra39', 'swop-v2', 'uncoated-fogra29'],
  softProofDpi: [110, 150],
  pdfXTarget: ['PDF/X-1a', 'PDF/X-4'],
  portfolioColumns: [2, 3],
  portfolioOrientation: ['landscape', 'portrait'],
  spreadsOutputMode: ['images-zip', 'spreads-pdf'],
  spreadsDpi: [150, 200],
} as const satisfies ChoicesFor<AllOptions>;

const PAGE: readonly [number, number] = [1, 5000];

/** Lowest and highest value a link may set, the same limits the panels use. */
export const SETTING_RANGES: { readonly [K in keyof AllOptions]?: readonly [number, number] } = {
  splitInterval: PAGE,
  marginMm: [0, 40],
  watermarkOpacity: [0.05, 1],
  watermarkFontSize: [14, 72],
  nupTrimHeaderPercent: [0, 20],
  cropPaddingPt: [0, 48],
  cropWhiteThreshold: [200, 252],
  noteInterval: PAGE,
  normalizeMarginMm: [0, 30],
  targetSizeMb: [0.2, 100],
  mixedSkipFirst: [0, 5000],
  mixedFrontMatterEnd: [0, 5000],
  sigPageNumber: PAGE,
  sigWidthPt: [50, 300],
  scannerCropInset: [0, 0.2],
  blankWhiteRatio: [0.95, 0.999],
  stripTopMm: [0, 60],
  stripBottomMm: [0, 60],
  stripLeftMm: [0, 60],
  stripRightMm: [0, 60],
  stampTargetPage: PAGE,
  stampScale: [0.7, 1.6],
  receiptsVatPercent: [0, 50],
  qrSizeMm: [18, 65],
  qrPageNumber: [0, 5000],
  replaceTargetPage: PAGE,
  replaceSourcePage: PAGE,
  bookletCreepMm: [0, 1.5],
  splitMaxSizeMb: [0.5, 100],
  typoDefaultFontSize: [7, 36],
  passportCopiesCount: [0, 24],
  dupThreshold: [0.75, 0.98],
  smartSigWidthPt: [60, 200],
  lmsMaxSizeMb: [0.5, 100],
  wcLimitPerChapter: [100, 100000],
  wcExcludeCover: [0, 50],
  wcExcludeLast: [0, 50],
  notebookDarkenStrength: [1, 3],
  citationContextChars: [40, 260],
  readingWpm: [60, 600],
  readingTargetMinutes: [3, 240],
  readingStartPage: PAGE,
  readingExcludeRefPages: [0, 50],
  bubbleQuestionCount: [10, 100],
  perPageQrSizeMm: [18, 50],
  anonMaskTopRatio: [0, 0.4],
  anonMaskHeightRatio: [0.04, 0.2],
  practicePageCount: [1, 20],
  roomSeatsPerRow: [2, 8],
  gradeReportMaxScore: [1, 1000],
  gradeReportPassPct: [10, 100],
  attendScanRowsPerPage: [5, 40],
  omrReadQuestionCount: [10, 100],
  modTolerancePoints: [0, 50],
  verifySplitExpectedCount: [1, 500],
  verifySplitExpectedPages: [1, 50],
  bleedMm: [0, 15],
  markLengthMm: [3, 12],
  stepSourcePage: PAGE,
  stepGapMm: [0, 15],
  palettePageNumber: PAGE,
  paletteMaxColors: [4, 12],
  inkMaxTacPercent: [200, 360],
  lowResMinPpi: [72, 600],
  richBlackMaxTextPt: [6, 36],
  guideMarginMm: [0, 50],
  guideColumns: [1, 12],
  guideGutterMm: [0, 20],
  guideBaselinePt: [0, 48],
  bleedCheckBandMm: [1, 12],
  sepPageNumber: PAGE,
  hairlineMinPt: [0.05, 2],
};

/** Consent, privacy and safety switches: only the person using the app may change these. */
export const NEVER_FROM_LINK: ReadonlySet<string> = new Set<keyof AllOptions>([
  'ocrAllowDownload',
  'photoOcrAllowDownload',
  'removeScripts',
  'flattenAnnotations',
  'targetStripMetadata',
  'shareStripAttachments',
  'shareRemoveHidden',
  'feedbackHandoffConfirmed',
]);

/** Plain settings that "Clear all" keeps: not typed text, and nothing about a person or a file. */
const KEPT_OBJECTS: ReadonlySet<string> = new Set<keyof AllOptions>(['permissions', 'formatRules']);

/** Empties everything a person typed, drew or picked for their files, and keeps switches and choices. */
export function resetPersonalSettings<T extends object>(current: T, initial: T): T {
  const next = { ...current };
  for (const key of Object.keys(initial) as (keyof T & string)[]) {
    const value = current[key];
    const isChoice = typeof value === 'boolean' || typeof value === 'number' || key in SETTING_CHOICES || KEPT_OBJECTS.has(key);
    if (!isChoice || key === 'feedbackHandoffConfirmed' || initial[key] === null) next[key] = initial[key];
  }
  return next;
}

/** True when "Clear all" would empty something in this group. */
export function hasPersonalSettings<T extends object>(current: T, initial: T): boolean {
  const cleared = resetPersonalSettings(current, initial);
  return (Object.keys(initial) as (keyof T)[]).some((key) => !Object.is(cleared[key], current[key]));
}
