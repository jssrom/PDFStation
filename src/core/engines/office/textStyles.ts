import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { heightOf, middleIn, shared, type Box } from './boxes';

/** How the words of a page look: size, font, weight and color, read from MuPDF by their place. */

interface MuFont { getName(): string; isBold(): boolean; isItalic(): boolean; destroy(): void }
interface MuStructuredText { walk(walker: unknown): void; destroy(): void }
export interface MuStylePage {
  getBounds(): readonly number[];
  toStructuredText(options: string): MuStructuredText;
}

export interface TextLook {
  readonly size: number;
  readonly font: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Six hexadecimal digits. */
  readonly color: string;
}
export interface StyledRun extends TextLook { readonly box: Box }

const hexOf = (color: readonly number[]): string => {
  const [r = 0, g = r, b = r] = color.length === 4
    ? [0, 1, 2].map((i) => (1 - (color[i] ?? 0)) * (1 - (color[3] ?? 0)))
    : color.length === 1 ? [color[0] ?? 0, color[0] ?? 0, color[0] ?? 0] : color;
  return [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
};

const KNOWN_FONTS: readonly (readonly [RegExp, string])[] = [
  [/^arial/i, 'Arial'], [/^helvetica/i, 'Arial'], [/^times/i, 'Times New Roman'], [/^courier/i, 'Courier New'],
  [/^segoeui/i, 'Segoe UI'], [/^sakkalmajalla/i, 'Sakkal Majalla'], [/^simplifiedarabic/i, 'Simplified Arabic'],
  [/^traditionalarabic/i, 'Traditional Arabic'], [/^carlito/i, 'Calibri'], [/^caladea/i, 'Cambria'],
  [/^liberationsans/i, 'Arial'], [/^liberationserif/i, 'Times New Roman'], [/^liberationmono/i, 'Courier New'],
  // Fonts of LaTeX, which nobody has in an office program.
  [/^(cm|lm|sf)(r|b|mi|sy|ti|bx|roman)/i, 'Times New Roman'], [/^nimbusrom/i, 'Times New Roman'], [/^nimbussan/i, 'Arial'],
];

/** "BCDEEE+OpenSans-SemiBold" → "Open Sans". */
export function familyOf(font: string): string {
  const name = font.replace(/^[A-Z]{6}\+/, '');
  const known = KNOWN_FONTS.find(([rx]) => rx.test(name.replace(/[\s-]/g, '')));
  if (known !== undefined) return known[1];
  const family = name
    .split(/[-,]/)[0]
    ?.replace(/(PS|MT|PSMT)$/, '')
    .replace(/_\d+Bold.*$/i, '')
    .replace(/(Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black)+$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim() ?? '';
  return family.length < 2 || /^(f|font|tt|cid|g d)\s?\d/i.test(family) ? 'Arial' : family;
}

export function readLooks(page: MuStylePage): readonly StyledRun[] {
  const [ox = 0, oy = 0] = page.getBounds();
  const runs: { look: TextLook; box: Box }[] = [];
  const names = new Map<string, { readonly font: string; readonly bold: boolean; readonly italic: boolean }>();
  let open: (typeof runs)[number] | null = null;
  const st = page.toStructuredText('preserve-whitespace,inhibit-spaces');
  try {
    st.walk({
      onChar: (c: string, origin: readonly number[], font: MuFont, size: number, q: readonly number[], color: readonly number[]) => {
        const raw = font.getName();
        let face = names.get(raw);
        if (face === undefined) {
          face = { font: raw, bold: font.isBold() || /bold|black|heavy/i.test(raw), italic: font.isItalic() || /italic|oblique/i.test(raw) };
          names.set(raw, face);
        }
        font.destroy();
        if (/\s/.test(c)) return;
        const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0];
        const y = (origin[1] ?? 0) - oy;
        const box: Box = { x0: Math.min(...xs) - ox, x1: Math.max(...xs) - ox, y0: y - size * 0.8, y1: y + size * 0.2 };
        const look: TextLook = { ...face, size, color: hexOf(color) };
        const last = open;
        if (last !== null && last.look.font === look.font && last.look.color === look.color && Math.abs(last.look.size - size) < 0.3 && Math.abs(last.box.y1 - box.y1) < 1 && box.x0 - last.box.x1 < size * 3 && last.box.x0 - box.x1 < size * 3) {
          last.box = { ...last.box, x0: Math.min(last.box.x0, box.x0), x1: Math.max(last.box.x1, box.x1) };
        } else {
          open = { look, box };
          runs.push(open);
        }
      },
      endLine: () => { open = null; },
    });
  } finally {
    st.destroy();
  }
  return runs.map((r) => ({ ...r.look, box: r.box }));
}

export type LookUp = (box: Box) => TextLook | null;

/** Finds the look of the words in a place: the run that fills most of it. */
export function looksByPlace(runs: readonly StyledRun[]): LookUp {
  const rows = new Map<number, StyledRun[]>();
  for (const run of runs) {
    for (let row = Math.floor(run.box.y0 / 20); row <= Math.floor(run.box.y1 / 20); row += 1) rows.set(row, [...(rows.get(row) ?? []), run]);
  }
  return (box) => {
    let best: StyledRun | null = null;
    let most = 0;
    for (const run of new Set([...(rows.get(Math.floor(box.y0 / 20)) ?? []), ...(rows.get(Math.floor(box.y1 / 20)) ?? [])])) {
      const together = shared(run.box.x0, run.box.x1, box.x0, box.x1) * (shared(run.box.y0, run.box.y1, box.y0, box.y1) / Math.max(1, heightOf(run.box)));
      if (together > most) { most = together; best = run; }
    }
    return best;
  };
}

/** Where an item stands, from the top left. The items themselves count from the bottom. */
export function boxOfItem(item: PdfJsTextItem, pageHeight: number): Box {
  const tr = item.transform ?? [1, 0, 0, 1, 0, 0];
  const size = Math.hypot(tr[2] ?? 0, tr[3] ?? 0) || 12;
  const baseline = pageHeight - (tr[5] ?? 0);
  const x0 = tr[4] ?? 0;
  const width = typeof item.width === 'number' && item.width > 0 ? item.width : (item.str ?? '').length * size * 0.45;
  return { x0, x1: x0 + width, y0: baseline - size * 0.8, y1: baseline + size * 0.2 };
}

export const itemIn = (item: PdfJsTextItem, box: Box, pageHeight: number): boolean => middleIn(boxOfItem(item, pageHeight), box);
