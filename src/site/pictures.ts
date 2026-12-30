/**
 * A small before-and-after drawing for each tool, made of sheets of paper. Used on the pages for
 * search engines and in the pictures that chat apps show under a link (scripts/link-pictures.mjs).
 */

type Mark =
  | 'text' | 'arabic' | 'broken-arabic' | 'photo' | 'black' | 'lock' | 'sign' | 'stamp' | 'table' | 'number' | 'qr' | 'word' | 'excel' | 'slide'
  | 'image' | 'small' | 'dark' | 'highlight' | 'torn' | 'empty' | 'tilted' | 'grade' | 'bubbles' | 'search' | 'check' | 'warning' | 'contents'
  | 'grid' | 'crop' | 'card' | 'four' | 'palette' | 'clip' | 'ruler' | 'names' | 'chart' | 'question' | 'gray' | 'eye' | 'code' | 'seats' | 'two-cards';

interface Scene {
  /** One sheet per entry; a sheet can carry several marks. */
  readonly before: readonly (readonly Mark[])[];
  readonly after: readonly (readonly Mark[])[];
}

const T: Mark = 'text';
const scene = (before: readonly (readonly Mark[])[], after: readonly (readonly Mark[])[]): Scene => ({ before, after });

export const TOOL_SCENES: Readonly<Record<string, Scene>> = {
  merge: scene([[T], ['photo'], ['table']], [['contents', 'clip']]),
  split: scene([['contents', 'clip']], [[T], ['photo'], ['table']]),
  'find-duplicate-pages': scene([[T], ['photo'], ['photo']], [[T], ['photo']]),
  organize: scene([['photo'], ['tilted'], ['empty']], [[T], ['photo']]),
  'insert-note-pages': scene([[T], ['photo']], [[T], ['ruler'], ['photo']]),
  'split-submissions': scene([['names', 'clip']], [['names'], ['names'], ['names']]),
  compress: scene([['photo']], [['photo', 'small']]),
  'grayscale-pdf': scene([['photo']], [['gray']]),
  'normalize-pages': scene([[T, 'small'], ['photo'], [T]], [[T], ['photo'], [T]]),
  'nup-handout': scene([['photo'], [T], ['chart'], [T]], [['four']]),
  'auto-crop': scene([['crop']], [[T]]),
  'print-preflight': scene([['photo']], [['photo', 'check']]),
  'cmyk-soft-proof': scene([['photo']], [['photo', 'palette']]),
  'grid-guides-overlay': scene([['photo']], [['grid']]),
  'client-proof-sheet': scene([['photo']], [['photo', 'sign']]),
  'portfolio-builder': scene([['image'], ['image'], ['image']], [['photo', 'clip']]),
  'print-handoff-package': scene([['photo']], [['photo', 'check'], [T], ['palette']]),
  'bleed-crop-marks': scene([['photo']], [['crop']]),
  'step-and-repeat': scene([['card']], [['four']]),
  'sign-handwritten': scene([[T]], [[T, 'sign']]),
  'edit-text': scene([['names']], [['names', 'check']]),
  'type-and-fill': scene([['ruler']], [['names', 'check']]),
  'mark-pdf': scene([[T]], [['highlight', 'check']]),
  'make-form': scene([['ruler']], [['ruler', 'check']]),
  'quick-stamp': scene([[T]], [[T, 'stamp']]),
  'watermark-and-number': scene([[T]], [[T, 'number']]),
  'qr-stamper': scene([[T]], [[T, 'qr']]),
  'id-card-merge': scene([['card'], ['card']], [['two-cards']]),
  'letter-templates': scene([['empty']], [['arabic', 'stamp']]),
  'receipts-binder': scene([['small', T], ['small', 'table'], ['small', T]], [['table', 'check']]),
  'images-to-pdf': scene([['image'], ['image']], [['photo'], ['photo']]),
  'pdf-to-images': scene([['photo'], [T]], [['image'], ['image']]),
  'extract-palette': scene([['photo']], [['palette']]),
  'camera-scanner': scene([['tilted', 'dark']], [[T]]),
  'fix-arabic-direction': scene([['arabic', 'warning']], [['arabic', 'check']]),
  'fix-scan': scene([['tilted', 'dark'], ['empty']], [[T, 'search']]),
  'offline-ocr': scene([['tilted']], [[T, 'search']]),
  'office-to-pdf': scene([['word'], ['excel']], [[T], ['table']]),
  'pdf-attachments': scene([[T, 'clip']], [[T], ['excel']]),
  'drawing-measure': scene([['grid']], [['grid', 'ruler']]),
  'extract-images': scene([['photo'], ['photo']], [['image'], ['image']]),
  'pdf-to-word': scene([['arabic']], [['word']]),
  'extract-tables-csv': scene([['table']], [['excel']]),
  'pdf-to-powerpoint': scene([['photo'], ['chart']], [['slide']]),
  'markdown-to-pdf': scene([['code']], [['contents']]),
  'browser-batch': scene([[T], [T], [T]], [[T, 'check'], [T, 'check'], [T, 'check']]),
  'true-redaction': scene([['names']], [['black']]),
  encrypt: scene([[T]], [[T, 'lock']]),
  unlock: scene([[T, 'lock']], [[T]]),
  'repair-pdf': scene([['torn']], [[T]]),
  flatten: scene([['ruler']], [[T, 'lock']]),
  metadata: scene([['names', 'warning']], [[T, 'check']]),
  'share-safe-preset': scene([['black', 'warning']], [['black', 'check']]),
  'visual-diff': scene([[T], [T, 'photo']], [['highlight']]),
  'run-pipeline': scene([['tilted']], [['photo', 'number', 'lock']]),
  'check-redaction': scene([['black', 'eye']], [['black', 'check']]),
  'verify-signature': scene([[T, 'sign']], [[T, 'sign', 'check']]),
  'multi-pdf-search': scene([[T], [T], [T]], [['highlight', 'search']]),
  'bayan-arabic-studio': scene([['broken-arabic']], [['arabic']]),
  'thesis-wizard': scene([[T]], [['stamp', T], ['contents'], [T, 'number']]),
  'lms-submission-check': scene([[T]], [[T, 'check']]),
  'edit-bookmarks': scene([[T]], [['contents']]),
  'highlights-to-notes': scene([['highlight']], [['question', 'check']]),
  'bibtex-references': scene([['code']], [['contents', 'check']]),
  'arabic-tech-glossary': scene([['arabic'], [T]], [['table']]),
  'cheat-sheet-builder': scene([['highlight'], ['chart'], ['table']], [['four']]),
  'chapter-word-count': scene([['contents']], [['chart']]),
  'exam-builder': scene([['question']], [['question', 'number'], ['question', 'number']]),
  'grade-report-pdf': scene([['excel']], [['chart']]),
  'ministry-plan-template': scene([['empty']], [['table', 'stamp']]),
  'class-list-personalize': scene([[T], ['excel']], [['names'], ['names'], ['names']]),
  'tap-to-grade': scene([[T]], [[T, 'grade']]),
  'bubble-answer-sheet': scene([['bubbles']], [['bubbles', 'grade']]),
  'anonymous-marking': scene([['names']], [['black', 'number']]),
  'moderate-rubric-grading': scene([['table', 'grade'], ['table', 'grade']], [['chart']]),
  'practice-paper': scene([['empty']], [['grid']]),
  'exam-room-labels': scene([['excel']], [['seats'], ['card']]),
  'signin-sheet-generator': scene([['excel']], [['names', 'sign']]),
};

const C = { line: '#c9cbe6', edge: '#8f7be8', paper: '#ffffff', fold: '#ffd3bd', violet: '#6835df', orange: '#ff7a3d', green: '#12a06a', red: '#d9343f', ink: '#23264d' } as const;
const lines = (from: number, count: number, width = 34): string =>
  Array.from({ length: count }, (_, i) => `<rect x="11" y="${String(from + i * 9)}" width="${String(i === count - 1 ? width * 0.6 : width)}" height="4" rx="2" fill="${C.line}"/>`).join('');
const badge = (color: string, inside: string): string => `<g transform="translate(46 66)"><circle r="13" fill="${color}" stroke="#fff" stroke-width="3"/>${inside}</g>`;
const pen = (d: string, color = '#fff', width = 3): string => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${String(width)}" stroke-linecap="round" stroke-linejoin="round"/>`;
const text = (s: string, x: number, y: number, size: number, color: string): string => `<text x="${String(x)}" y="${String(y)}" font-size="${String(size)}" font-weight="700" fill="${color}" text-anchor="middle" font-family="Alexandria, 'DM Sans', system-ui, sans-serif">${s}</text>`;

/** Marks that fill the sheet come first in the list; badges lie on top of them. */
const DRAW: Readonly<Record<Mark, string>> = {
  text: lines(22, 5),
  arabic: `${text('أبجد', 28, 36, 14, C.violet)}${lines(46, 3)}`,
  'broken-arabic': `${text('ﺪ ﺠ ﺑ ﺃ', 28, 36, 12, C.red)}${pen('M12 48h32M12 57h22', C.line, 4)}${pen('M14 67l28 -6', C.red, 2)}`,
  photo: `<rect x="10" y="22" width="36" height="28" rx="4" fill="#d9d0fb"/><circle cx="20" cy="31" r="4" fill="${C.orange}"/><path d="M12 48l11-11 7 7 6-5 9 9z" fill="${C.violet}"/>${lines(57, 2)}`,
  gray: `<rect x="10" y="22" width="36" height="28" rx="4" fill="#dcdce2"/><circle cx="20" cy="31" r="4" fill="#a7a7b2"/><path d="M12 48l11-11 7 7 6-5 9 9z" fill="#77778a"/>${lines(57, 2)}`,
  image: `<rect x="4" y="16" width="48" height="46" rx="6" fill="#d9d0fb"/><circle cx="17" cy="30" r="6" fill="${C.orange}"/><path d="M6 60l16-17 10 10 8-7 11 12v1a5 5 0 0 1-5 5H11a5 5 0 0 1-5-4z" fill="${C.violet}"/>`,
  black: `${lines(22, 5)}<rect x="10" y="29" width="26" height="8" fill="${C.ink}"/><rect x="18" y="47" width="28" height="8" fill="${C.ink}"/>`,
  lock: badge(C.violet, `<rect x="-6" y="-2" width="12" height="9" rx="2" fill="#fff"/>${pen('M-3.5 -2v-3a3.5 3.5 0 0 1 7 0v3', '#fff', 2.2)}`),
  sign: pen('M12 66c4-10 8-10 7-2s6 1 9-4 4 6 8 2 5-3 8-3', C.violet, 2.6),
  stamp: `<circle cx="38" cy="60" r="12" fill="none" stroke="${C.red}" stroke-width="2.6"/><circle cx="38" cy="60" r="6.5" fill="none" stroke="${C.red}" stroke-width="1.6"/>`,
  table: `<rect x="10" y="22" width="36" height="42" rx="3" fill="none" stroke="${C.edge}" stroke-width="2"/><path d="M10 32h36M10 43h36M10 54h36M24 22v42" stroke="${C.edge}" stroke-width="1.6"/><rect x="11" y="23" width="34" height="8" fill="#e4defb"/>`,
  number: `<rect x="19" y="64" width="18" height="11" rx="5.5" fill="${C.violet}"/>${text('12', 28, 73, 9, '#fff')}`,
  qr: `<g transform="translate(27 50)" fill="${C.ink}"><path d="M0 0h7v7H0zM11 0h7v7h-7zM0 11h7v7H0zM11 11h3v3h-3zM15 15h3v3h-3z"/></g>`,
  slide: `<rect x="6" y="20" width="32" height="17" rx="5" fill="${C.orange}"/>${text('PPT', 22, 32.5, 11, '#fff')}<rect x="10" y="46" width="36" height="24" rx="3" fill="none" stroke="${C.edge}" stroke-width="2"/>${pen('M16 63v-6M23 63v-11M30 63v-8M37 63v-4', C.violet, 3.4)}`,
  word: `<rect x="6" y="20" width="32" height="17" rx="5" fill="${C.violet}"/>${text('DOC', 22, 32.5, 11, '#fff')}${lines(48, 3)}`,
  excel: `<rect x="6" y="20" width="32" height="17" rx="5" fill="${C.green}"/>${text('XLS', 22, 32.5, 11, '#fff')}<path d="M10 50h36M10 59h36M10 68h36M22 50v18M34 50v18" stroke="${C.line}" stroke-width="2"/>`,
  small: '',
  dark: `<rect x="2" y="14" width="52" height="62" rx="4" fill="#4b4770" opacity=".28"/>`,
  highlight: `<rect x="9" y="28" width="38" height="9" rx="2" fill="#ffe27a"/><rect x="9" y="46" width="24" height="9" rx="2" fill="#ffe27a"/>${lines(22, 5)}`,
  torn: `${lines(22, 2)}<path d="M-2 46l12-6 8 7 9-8 8 7 9-6 14 7v5l-14-7-9 6-8-7-9 8-8-7-12 6z" fill="#f4f3ff" stroke="${C.red}" stroke-width="1.6"/>${lines(60, 2)}`,
  empty: '',
  tilted: `<g transform="rotate(-9 28 44)">${lines(24, 5)}</g>`,
  grade: `${pen('M30 30l5 6 11-14', C.red, 3.4)}${text('9', 40, 70, 17, C.red)}`,
  bubbles: Array.from({ length: 5 }, (_, r) => Array.from({ length: 4 }, (_, c) => `<circle cx="${String(16 + c * 9)}" cy="${String(26 + r * 10)}" r="3.2" fill="${(r * 3 + 1) % 4 === c ? C.ink : 'none'}" stroke="${C.edge}" stroke-width="1.4"/>`).join('')).join(''),
  search: badge(C.violet, `<circle cx="-1.5" cy="-1.5" r="4.5" fill="none" stroke="#fff" stroke-width="2.4"/>${pen('M2 2l4 4', '#fff', 2.6)}`),
  check: badge(C.green, pen('M-5 0l4 4 7-8')),
  warning: badge(C.red, pen('M0 -6v7M0 6v.1')),
  eye: badge(C.red, `${pen('M-7 0c4-6 10-6 14 0c-4 6-10 6-14 0z', '#fff', 2)}<circle r="2.2" fill="#fff"/>`),
  contents: `<rect x="10" y="20" width="24" height="6" rx="3" fill="${C.violet}"/>${Array.from({ length: 4 }, (_, i) => `<rect x="11" y="${String(35 + i * 9)}" width="22" height="4" rx="2" fill="${C.line}"/><rect x="40" y="${String(35 + i * 9)}" width="6" height="4" rx="2" fill="${C.orange}"/>`).join('')}`,
  grid: `<path d="M8 22h40M8 32h40M8 42h40M8 52h40M8 62h40M12 18v50M22 18v50M32 18v50M42 18v50" stroke="#bfb4f3" stroke-width="1.4"/>${pen('M12 60l12-20 10 8 10-22', C.violet, 2.6)}`,
  crop: `<rect x="13" y="24" width="30" height="40" fill="#e9e4fd"/><path d="M13 14v7M6 24h5M43 14v7M45 24h6M13 67v7M6 64h5M43 67v7M45 64h6" stroke="${C.orange}" stroke-width="2.2"/>`,
  card: `<rect x="8" y="28" width="40" height="26" rx="4" fill="#e4defb" stroke="${C.edge}" stroke-width="1.6"/><circle cx="18" cy="39" r="4.5" fill="${C.violet}"/><rect x="27" y="35" width="16" height="3.4" rx="1.7" fill="${C.edge}"/><rect x="27" y="42" width="11" height="3.4" rx="1.7" fill="${C.line}"/>`,
  'two-cards': [20, 48].map((y) => `<rect x="9" y="${String(y)}" width="38" height="22" rx="4" fill="#e4defb" stroke="${C.edge}" stroke-width="1.6"/><circle cx="18" cy="${String(y + 10)}" r="4" fill="${C.violet}"/><rect x="26" y="${String(y + 7)}" width="16" height="3.4" rx="1.7" fill="${C.edge}"/>`).join(''),
  four: [[9, 20], [30, 20], [9, 46], [30, 46]].map(([x, y]) => `<rect x="${String(x)}" y="${String(y)}" width="17" height="21" rx="2.5" fill="#ece8fd" stroke="${C.edge}" stroke-width="1.4"/><rect x="${String((x ?? 0) + 4)}" y="${String((y ?? 0) + 6)}" width="9" height="2.6" rx="1.3" fill="${C.violet}"/><rect x="${String((x ?? 0) + 4)}" y="${String((y ?? 0) + 11)}" width="7" height="2.6" rx="1.3" fill="${C.line}"/>`).join(''),
  palette: ['#6835df', '#ff7a3d', '#12a06a', '#ffd34d'].map((c, i) => `<circle cx="${String(14 + i * 9.4)}" cy="64" r="6" fill="${c}" stroke="#fff" stroke-width="2"/>`).join(''),
  clip: `<path d="M12 6v14a5 5 0 0 0 10 0V3a3.4 3.4 0 0 0-6.8 0v14" fill="none" stroke="${C.violet}" stroke-width="2.4" stroke-linecap="round"/>`,
  ruler: `<path d="M10 28h36M10 40h36M10 52h36M10 64h24" stroke="${C.edge}" stroke-width="1.6" stroke-dasharray="3 3"/>`,
  names: `<circle cx="17" cy="28" r="5.5" fill="${C.violet}"/><rect x="26" y="24" width="20" height="4" rx="2" fill="${C.ink}"/><rect x="26" y="31" width="13" height="4" rx="2" fill="${C.line}"/>${lines(45, 3)}`,
  chart: `<path d="M11 22v42h36" fill="none" stroke="${C.edge}" stroke-width="2"/><rect x="16" y="46" width="6" height="16" fill="${C.violet}"/><rect x="26" y="34" width="6" height="28" fill="${C.orange}"/><rect x="36" y="40" width="6" height="22" fill="${C.green}"/>`,
  question: `${text('?', 18, 38, 20, C.orange)}<rect x="28" y="26" width="18" height="4" rx="2" fill="${C.ink}"/>${lines(48, 3)}`,
  code: `${text('#', 17, 34, 16, C.orange)}<rect x="26" y="26" width="18" height="4" rx="2" fill="${C.ink}"/>${text('*', 16, 56, 16, C.violet)}<rect x="24" y="45" width="20" height="4" rx="2" fill="${C.line}"/><rect x="24" y="57" width="16" height="4" rx="2" fill="${C.line}"/>`,
  seats: Array.from({ length: 9 }, (_, i) => `<rect x="${String(10 + (i % 3) * 13)}" y="${String(26 + Math.floor(i / 3) * 14)}" width="10" height="8" rx="2" fill="${i === 4 ? C.orange : '#d9d0fb'}"/>`).join(''),
};

const SHEET = `<path d="M5 8h32l15 15v53a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5z" transform="translate(2 0)" fill="${C.paper}" stroke="${C.edge}" stroke-width="1.8" stroke-linejoin="round"/><path d="M39 8v10a5 5 0 0 0 5 5h10z" fill="${C.fold}" stroke="${C.edge}" stroke-width="1.8" stroke-linejoin="round"/>`;

function sheets(list: readonly (readonly Mark[])[], x: number): string {
  const step = list.length > 3 ? 20 : 34;
  const width = 58 + (list.length - 1) * step;
  return list.map((marks, i) => {
    const scale = marks.includes('small') ? 0.66 : 1;
    const whole = marks.some((m) => m === 'image');
    const at = `translate(${String(Math.round(x - width / 2 + i * step + (58 - 58 * scale) / 2))} ${String(Math.round(8 + (i % 2) * 6 + (84 - 84 * scale)))}) scale(${String(scale)})`;
    return `<g transform="${at}">${whole ? '' : SHEET}${marks.map((m) => DRAW[m]).join('')}</g>`;
  }).join('');
}

/** The drawing on its own, 340 by 104. For Arabic pages it runs from right to left. */
export function toolPicture(toolId: string, rtl: boolean): string | null {
  const s = TOOL_SCENES[toolId];
  if (s === undefined) return null;
  const [left, right] = rtl ? [s.after, s.before] : [s.before, s.after];
  const arrow = rtl ? 'M186 52h-32m10 -10l-10 10l10 10' : 'M154 52h32m-10 -10l10 10l-10 10';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 104" aria-hidden="true">${sheets(left, 76)}${pen(arrow, C.orange, 5)}${sheets(right, 264)}</svg>`;
}
