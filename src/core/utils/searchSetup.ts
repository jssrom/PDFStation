import type { ActiveWorkspaceTool } from '../types.unified';
import { toWesternDigits } from './personalData';

/** A search that says more than a tool's name: "under 2 MB", "pages 3-5", "4 on a page". */
export interface SearchSetup {
  readonly tool: ActiveWorkspaceTool;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly settings:
    | { readonly kind: 'size'; readonly megabytes: number }
    | { readonly kind: 'pages'; readonly range: string }
    | { readonly kind: 'per-sheet'; readonly count: 2 | 4 | 6 };
}

const MB = /(\d+(?:[.,]\d+)?)\s*(?:mb\b|megabytes?|meg\b|ميجا(?:بايت)?|ميغا(?:بايت)?|م\.?ب)/;
const KB = /(\d+(?:[.,]\d+)?)\s*(?:kb\b|kilobytes?|كيلو(?:بايت)?|ك\.?ب)/;
const PER_SHEET = /\b([246])\s*(?:(?:pages?|slides?|صفحات|شرائح)\s*)?(?:per|on (?:a|one|each)|in (?:a|one)|في(?: كل)?|بال?)\s*(?:page|sheet|slide|صفحة|الصفحة|صفحه|ورقة|الورقة|ورقه)/;
const PAGES = /(?:pages?|(?:ال)?صفح(?:ات|ة|ه))\s*(?:من\s*)?(\d+(?:\s*(?:-|–|to|الى|إلى|حتى)\s*\d+)?(?:\s*(?:,|،|and|و)\s*\d+(?:\s*(?:-|–|to|الى|إلى|حتى)\s*\d+)?)*)/;

export function readSetup(query: string): SearchSetup | null {
  const text = toWesternDigits(query.normalize('NFKC')).toLowerCase();
  const mb = MB.exec(text);
  const kb = mb === null ? KB.exec(text) : null;
  const size = Number((mb ?? kb)?.[1]?.replace(',', '.') ?? NaN) / (mb === null ? 1000 : 1);
  if (Number.isFinite(size) && size > 0) {
    const megabytes = Math.min(100, Math.max(0.2, Math.round(size * 100) / 100));
    return {
      tool: 'compress-target-size', settings: { kind: 'size', megabytes },
      labelEn: `Make the file smaller than ${String(megabytes)} MB`, labelAr: `اجعل الملف أقل من ${String(megabytes)} ميجابايت`,
    };
  }
  const perSheet = PER_SHEET.exec(text);
  if (perSheet !== null) {
    const count = Number(perSheet[1]) as 2 | 4 | 6;
    return {
      tool: 'nup-handout', settings: { kind: 'per-sheet', count },
      labelEn: `Print ${String(count)} pages on each sheet`, labelAr: `اطبع ${count === 2 ? 'صفحتين' : `${String(count)} صفحات`} في كل ورقة`,
    };
  }
  const pages = PAGES.exec(text)?.[1];
  if (pages !== undefined) {
    const range = pages.replace(/\s*(?:–|to|الى|إلى|حتى)\s*/g, '-').replace(/\s*(?:،|and|و)\s*/g, ', ').replace(/\s*-\s*/g, '-').replace(/\s*,\s*/g, ', ').trim();
    return {
      tool: 'split', settings: { kind: 'pages', range },
      labelEn: `Take out pages ${range}`, labelAr: `استخرج الصفحات ${range}`,
    };
  }
  return null;
}
