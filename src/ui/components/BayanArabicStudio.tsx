import { useMemo, useState, type ClipboardEvent } from 'react';
import {
  BAYAN_BROKEN_FIXTURES,
  BAYAN_MARKDOWN_TEMPLATES,
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  runArabicRepairPipeline,
  type ArabicDirectionMode,
  type ArabicRepairOptions,
  type NumeralUnificationMode,
} from '@core/engines/arabic/arabicRepairPipeline';
import type { PageTextVerdict } from '@core/engines/arabic/pageTextVerdict';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { useI18n } from '@i18n/I18nProvider';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';

export interface BayanArabicStudioProps {
  readonly hasActivePdf: boolean;
  readonly activePdfName: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
}

type StudioBlock =
  | { readonly kind: 'h1' | 'h2' | 'h3'; readonly text: string; readonly id: string }
  | { readonly kind: 'p'; readonly text: string }
  | { readonly kind: 'callout'; readonly tone: 'note' | 'warn'; readonly label: string; readonly text: string }
  | { readonly kind: 'code'; readonly lang: string; readonly code: string }
  | { readonly kind: 'math'; readonly expr: string }
  | { readonly kind: 'table'; readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'image'; readonly alt: string; readonly src: string }
  | { readonly kind: 'toc' }
  | { readonly kind: 'pagebreak' };

function parseBayanMarkdown(md: string): readonly StudioBlock[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: StudioBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    if (trimmed === '---pagebreak---' || trimmed === '<!-- pagebreak -->') {
      blocks.push({ kind: 'pagebreak' });
      i += 1;
      continue;
    }

    if (trimmed.toUpperCase() === '[TOC]') {
      blocks.push({ kind: 'toc' });
      i += 1;
      continue;
    }

    // Fenced code block (auto-isolated LTR)
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Display math block $$...$$
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      blocks.push({ kind: 'math', expr: trimmed.slice(2, -2).trim() });
      i += 1;
      continue;
    }

    // Image ![alt](data:image/...)
    const imgMatch = /^!\[([^\]]*)\]\((data:image\/[^)]+)\)$/.exec(trimmed);
    if (imgMatch?.[2] !== undefined) {
      blocks.push({ kind: 'image', alt: imgMatch[1] ?? 'Image', src: imgMatch[2] });
      i += 1;
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      const text = trimmed.slice(4).trim();
      blocks.push({ kind: 'h3', text, id: `h-${String(blocks.length)}` });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      const text = trimmed.slice(3).trim();
      blocks.push({ kind: 'h2', text, id: `h-${String(blocks.length)}` });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      const text = trimmed.slice(2).trim();
      blocks.push({ kind: 'h1', text, id: `h-${String(blocks.length)}` });
      i += 1;
      continue;
    }

    // Arabic / English Callouts: > [!تنبيه] ... or > [!ملاحظة] ... or > [!note] ...
    if (trimmed.startsWith('> ')) {
      const content = trimmed.slice(2).trim();
      const calloutMatch = /^\[!([^\]]+)\]\s*(.*)$/.exec(content);
      if (calloutMatch !== null) {
        const tag = (calloutMatch[1] ?? '').trim();
        const isWarn = /تنبيه|تحذير|warn|alert/i.test(tag);
        blocks.push({
          kind: 'callout',
          tone: isWarn ? 'warn' : 'note',
          label: tag,
          text: calloutMatch[2] ?? '',
        });
      } else {
        blocks.push({ kind: 'callout', tone: 'note', label: 'ملاحظة', text: content });
      }
      i += 1;
      continue;
    }

    // Pipe Table
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        tableLines.push((lines[i] ?? '').trim());
        i += 1;
      }
      const parsedRows = tableLines
        .map((l) => l.slice(1, l.endsWith('|') ? -1 : l.length).split('|').map((c) => c.trim()))
        .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
      const headers = parsedRows[0] ?? [];
      const rows = parsedRows.slice(1);
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Bullet / Numbered List
    if (/^[-*•]\s+/.test(trimmed) || /^[0-9٠-٩]+[.)]\s+/.test(trimmed)) {
      const ordered = /^[0-9٠-٩]+[.)]\s+/.test(trimmed);
      const items: string[] = [];
      while (i < lines.length) {
        const lt = (lines[i] ?? '').trim();
        if (ordered && /^[0-9٠-٩]+[.)]\s+/.test(lt)) {
          items.push(lt.replace(/^[0-9٠-٩]+[.)]\s+/, ''));
          i += 1;
        } else if (!ordered && /^[-*•]\s+/.test(lt)) {
          items.push(lt.replace(/^[-*•]\s+/, ''));
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    blocks.push({ kind: 'p', text: trimmed });
    i += 1;
  }

  return blocks;
}

function renderInlineSegments(text: string): readonly (string | { readonly kind: 'code' | 'bold'; readonly value: string })[] {
  const parts: (string | { readonly kind: 'code' | 'bold'; readonly value: string })[] = [];
  const rx = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let lastIdx = 0;
  let match = rx.exec(text);
  while (match !== null) {
    if (match.index > lastIdx) parts.push(text.slice(lastIdx, match.index));
    if (match[1] !== undefined) parts.push({ kind: 'code', value: match[1] });
    else if (match[2] !== undefined) parts.push({ kind: 'bold', value: match[2] });
    lastIdx = rx.lastIndex;
    match = rx.exec(text);
  }
  if (lastIdx < text.length) parts.push(text.slice(lastIdx));
  return parts;
}


const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ',
};
const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', i: 'ᵢ', n: 'ₙ', x: 'ₓ',
};
const LATEX_SYMBOLS: readonly (readonly [string, string])[] = [
  ['\\alpha', 'α'], ['\\beta', 'β'], ['\\gamma', 'γ'], ['\\delta', 'δ'], ['\\Delta', 'Δ'],
  ['\\theta', 'θ'], ['\\lambda', 'λ'], ['\\mu', 'μ'], ['\\pi', 'π'], ['\\sigma', 'σ'],
  ['\\Sigma', 'Σ'], ['\\omega', 'ω'], ['\\sum', '∑'], ['\\int', '∫'], ['\\infty', '∞'],
  ['\\pm', '±'], ['\\times', '×'], ['\\div', '÷'], ['\\le', '≤'], ['\\ge', '≥'],
  ['\\neq', '≠'], ['\\approx', '≈'],
];

function formatMathUnicode(expr: string): string {
  let out = expr
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1) / ($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  for (const [cmd, sym] of LATEX_SYMBOLS) out = out.split(cmd).join(sym);
  return out
    .replace(/\^\{([^{}]+)\}/g, (_, g: string) => Array.from(g).map((c) => SUPERSCRIPT_MAP[c] ?? c).join(''))
    .replace(/\^([0-9n+-])/g, (_, c: string) => SUPERSCRIPT_MAP[c] ?? c)
    .replace(/_\{([^{}]+)\}/g, (_, g: string) => Array.from(g).map((c) => SUBSCRIPT_MAP[c] ?? c).join(''))
    .replace(/_([0-9inx+-])/g, (_, c: string) => SUBSCRIPT_MAP[c] ?? c);
}

function openVectorRtlPrintWindow(blocks: readonly StudioBlock[], docTitle: string): boolean {
  const win = window.open('', '_blank', 'width=960,height=1100');
  if (win === null) return false;
  win.opener = null;

  const doc = win.document;
  doc.documentElement.lang = 'ar';
  doc.documentElement.dir = 'rtl';
  doc.title = docTitle;

  const style = doc.createElement('style');
  style.textContent = `
    @page { size: A4; margin: 18mm; }
    body {
      font-family: 'IBM Plex Sans Arabic', 'Noto Naskh Arabic', 'Segoe UI', Tahoma, sans-serif;
      color: #0f172a;
      background: #ffffff;
      direction: rtl;
      text-align: right;
      line-height: 1.82;
      font-size: 11.5pt;
      margin: 0;
    }
    h1 { font-size: 20pt; color: #0f294a; border-bottom: 2px solid #0284c7; padding-bottom: 6pt; margin: 0 0 12pt; }
    h2 { font-size: 15pt; color: #0f294a; margin: 16pt 0 8pt; break-after: avoid; }
    h3 { font-size: 12.5pt; color: #1e3a5f; margin: 12pt 0 6pt; break-after: avoid; }
    p { margin: 0 0 9pt; }
    code { font-family: ui-monospace, Consolas, monospace; direction: ltr; unicode-bidi: isolate; background: #f1f5f9; padding: 1pt 4pt; border-radius: 3pt; font-size: 9.5pt; }
    pre { direction: ltr; text-align: left; background: #0f172a; color: #f8fafc; padding: 10pt 12pt; border-radius: 6pt; font-size: 9.5pt; line-height: 1.5; overflow-wrap: anywhere; break-inside: avoid; }
    .callout { padding: 9pt 12pt; border-inline-start: 4px solid #0284c7; background: #f0f9ff; border-radius: 4pt; margin: 10pt 0; break-inside: avoid; }
    .callout--warn { border-inline-start-color: #d97706; background: #fffbeb; }
    .math-block { direction: ltr; text-align: center; font-family: Georgia, serif; font-size: 13pt; padding: 8pt; background: #f8fafc; border-radius: 4pt; margin: 10pt 0; break-inside: avoid; }
    table { width: 100%; border-collapse: collapse; margin: 10pt 0; font-size: 10.5pt; }
    th, td { border: 1px solid #cbd5e1; padding: 6pt 8pt; text-align: right; }
    th { background: #e2e8f0; font-weight: 700; }
    tr { break-inside: avoid; }
    .toc-box { padding: 10pt 14pt; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6pt; margin: 10pt 0; break-inside: avoid; }
    .page-break { break-after: page; page-break-after: always; height: 0; }
    img { max-width: 100%; height: auto; display: block; margin: 10pt auto; border-radius: 4pt; break-inside: avoid; }
  `;
  doc.head.appendChild(style);

  const headings = blocks.filter((b): b is Extract<StudioBlock, { readonly kind: 'h1' | 'h2' | 'h3' }> => b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3');

  const appendInline = (parent: HTMLElement, text: string): void => {
    for (const seg of renderInlineSegments(text)) {
      if (typeof seg === 'string') {
        parent.appendChild(doc.createTextNode(seg));
      } else if (seg.kind === 'code') {
        const el = doc.createElement('code');
        el.textContent = seg.value;
        parent.appendChild(el);
      } else {
        const el = doc.createElement('strong');
        el.textContent = seg.value;
        parent.appendChild(el);
      }
    }
  };

  for (const block of blocks) {
    if (block.kind === 'h1' || block.kind === 'h2' || block.kind === 'h3') {
      const el = doc.createElement(block.kind);
      el.textContent = block.text;
      doc.body.appendChild(el);
    } else if (block.kind === 'p') {
      const p = doc.createElement('p');
      appendInline(p, block.text);
      doc.body.appendChild(p);
    } else if (block.kind === 'callout') {
      const div = doc.createElement('div');
      div.className = block.tone === 'warn' ? 'callout callout--warn' : 'callout';
      const strong = doc.createElement('strong');
      strong.textContent = `${block.label}: `;
      div.appendChild(strong);
      appendInline(div, block.text);
      doc.body.appendChild(div);
    } else if (block.kind === 'code') {
      const pre = doc.createElement('pre');
      pre.textContent = block.code;
      doc.body.appendChild(pre);
    } else if (block.kind === 'math') {
      const div = doc.createElement('div');
      div.className = 'math-block';
      div.textContent = formatMathUnicode(block.expr);
      doc.body.appendChild(div);
    } else if (block.kind === 'list') {
      const listEl = doc.createElement(block.ordered ? 'ol' : 'ul');
      for (const item of block.items) {
        const li = doc.createElement('li');
        appendInline(li, item);
        listEl.appendChild(li);
      }
      doc.body.appendChild(listEl);
    } else if (block.kind === 'table') {
      const tbl = doc.createElement('table');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of block.headers) {
        const th = doc.createElement('th');
        th.textContent = h;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = doc.createElement('tbody');
      for (const row of block.rows) {
        const tr = doc.createElement('tr');
        for (const cell of row) {
          const td = doc.createElement('td');
          appendInline(td, cell);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      doc.body.appendChild(tbl);
    } else if (block.kind === 'toc') {
      const box = doc.createElement('div');
      box.className = 'toc-box';
      const title = doc.createElement('strong');
      title.textContent = 'فهرس المحتويات';
      box.appendChild(title);
      const ul = doc.createElement('ul');
      headings.forEach((h, hIdx) => {
        const li = doc.createElement('li');
        li.textContent = `${String(hIdx + 1)}. ${h.text}`;
        ul.appendChild(li);
      });
      box.appendChild(ul);
      doc.body.appendChild(box);
    } else if (block.kind === 'image') {
      const img = doc.createElement('img');
      img.src = block.src;
      img.alt = block.alt;
      doc.body.appendChild(img);
    } else {
      const br = doc.createElement('div');
      br.className = 'page-break';
      doc.body.appendChild(br);
    }
  }

  const triggerPrint = (): void => { win.focus(); win.print(); };
  void doc.fonts.ready.then(() => { win.setTimeout(triggerPrint, 80); });
  return true;
}

/** Says which pages gave no text or incomplete text, so an empty result is never a silent one. */
function PageVerdictNotice({ verdicts, isAr }: { readonly verdicts: readonly PageTextVerdict[]; readonly isAr: boolean }) {
  const pages = (match: (v: PageTextVerdict) => boolean): string =>
    verdicts.filter(match).map((v) => String(v.page)).join(isAr ? '، ' : ', ');
  const noText = pages((v) => v.state === 'needs-ocr' && v.reason === 'no-text');
  const unreadable = pages((v) => v.state === 'needs-ocr' && v.reason !== 'no-text');
  const partial = pages((v) => v.state === 'partial');
  if (noText === '' && unreadable === '' && partial === '') return null;
  return (
    <div className="alert-banner alert-banner--warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem' }}>
      {noText !== '' && (
        <span>
          {isAr
            ? `صفحات بلا نص (فارغة أو صورة): ${noText}. إن كانت صورة فاستخدم أداة «قراءة النص من الصور والمسح».`
            : `Pages with no text (blank or a picture): ${noText}. For a picture, use “Read Text in Scans & Photos”.`}
        </span>
      )}
      {unreadable !== '' && (
        <span>
          {isAr
            ? `صفحات لا يعرّف الملف كثيرًا من حروفها: ${unreadable}. استخدم أداة «قراءة النص من الصور والمسح» لقراءتها.`
            : `Pages where the file does not name many of the letters: ${unreadable}. Use “Read Text in Scans & Photos” to read them.`}
        </span>
      )}
      {partial !== '' && (
        <span>
          {isAr
            ? `صفحات فيها حروف ناقصة ظهرت بالرمز �: ${partial}. راجعها مع الملف الأصلي.`
            : `Pages with some missing letters, shown as �: ${partial}. Check them against the PDF.`}
        </span>
      )}
    </div>
  );
}

export function BayanArabicStudio({
  hasActivePdf,
  activePdfName,
  loadActivePdfBuffer,
}: BayanArabicStudioProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const [activeTab, setActiveTab] = useState<'repair' | 'export'>('repair');
  const [rawInput, setRawInput] = useState('');
  const [pageRangeExpr, setPageRangeExpr] = useState('');
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [pageVerdicts, setPageVerdicts] = useState<readonly PageTextVerdict[]>([]);
  const [printBlockedError, setPrintBlockedError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [repairOpts, setRepairOpts] = useState<ArabicRepairOptions>(DEFAULT_ARABIC_REPAIR_OPTIONS);
  const [markdownSource, setMarkdownSource] = useState(
    BAYAN_MARKDOWN_TEMPLATES[0]?.content ?? '',
  );

  const repairResult = useMemo(
    () => runArabicRepairPipeline(rawInput, repairOpts),
    [rawInput, repairOpts],
  );

  const parsedBlocks = useMemo(() => parseBayanMarkdown(markdownSource), [markdownSource]);
  const tocHeadings = useMemo(
    () =>
      parsedBlocks.filter(
        (b): b is Extract<StudioBlock, { readonly kind: 'h1' | 'h2' | 'h3' }> =>
          b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3',
      ),
    [parsedBlocks],
  );

  const handleExtractFromLoadedPdf = async (): Promise<void> => {
    setExtractError(null);
    setPageVerdicts([]);
    setExtractingPdf(true);
    try {
      const buf = await loadActivePdfBuffer();
      if (buf === null) return;
      const extracted = await extractArabicTextFromPdfBuffer(buf, pageRangeExpr, repairOpts);
      setRawInput(extracted.rawText);
      setPageVerdicts(extracted.pageVerdicts);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setExtractingPdf(false);
    }
  };

  const handlePasteImage = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const items = Array.from(e.clipboardData.items);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem === undefined) return;
    const file = imgItem.getAsFile();
    if (file === null) return;
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl === 'string') {
        setMarkdownSource((prev) => `${prev}\n\n![صورة ملصقة](${dataUrl})\n`);
      }
    };
    reader.readAsDataURL(file);
  };

  const downloadRepairedText = (ext: 'txt' | 'md'): void => {
    const bytes = new TextEncoder().encode(`\uFEFF${repairResult.repairedText}`);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerArtifactDownload({
      fileName: `bayan-repaired.${ext}`,
      mimeType: ext === 'md' ? 'text/markdown' : 'text/plain',
      byteLength: copy.byteLength,
      buffer: copy.buffer,
    });
  };

  return (
    <div className="bayan-studio">
      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        <button
          type="button"
          className={activeTab === 'repair' ? 'btn btn--primary' : 'btn'}
          onClick={() => { setActiveTab('repair'); }}
        >
          1. {isAr ? 'إصلاح النص العربي المكسور' : 'Arabic Text Repair (5-Stage)'}
        </button>
        <button
          type="button"
          className={activeTab === 'export' ? 'btn btn--primary' : 'btn'}
          onClick={() => { setActiveTab('export'); }}
        >
          2. {isAr ? 'محرر RTL وتصدير PDF متجه' : 'RTL Markdown -> Vector PDF Studio'}
        </button>
      </div>

      {activeTab === 'repair' ? (
        <div className="tool-panel">
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            {BAYAN_BROKEN_FIXTURES.map((fx) => (
              <button
                key={fx.id}
                type="button"
                className="btn btn--sm"
                onClick={() => { setRawInput(fx.sample); setPageVerdicts([]); }}
              >
                🧪 {isAr ? fx.labelAr : fx.labelEn}
              </button>
            ))}
            {hasActivePdf && (
              <>
                <input
                  type="text"
                  dir="ltr"
                  className="text-input"
                  style={{ maxInlineSize: '150px' }}
                  value={pageRangeExpr}
                  onChange={(e) => { setPageRangeExpr(e.target.value); }}
                  placeholder={isAr ? 'نطاق: 1-5، 8' : 'Pages: 1-5, 8'}
                />
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={extractingPdf}
                  onClick={() => { void handleExtractFromLoadedPdf(); }}
                >
                  {extractingPdf
                    ? '...'
                    : isAr
                      ? `استخراج من ${activePdfName ?? 'PDF'}`
                      : `Extract from ${activePdfName ?? 'PDF'}`}
                </button>
              </>
            )}
          </div>

          {extractError !== null && (
            <div className="alert-banner alert-banner--danger" role="alert">{extractError}</div>
          )}
          <PageVerdictNotice verdicts={pageVerdicts} isAr={isAr} />

          <div className="form-grid">
            <label className="field">
              <span>{isAr ? 'اكتشاف اتجاه السطور' : 'Direction Detection'}</span>
              <select
                className="select-input"
                value={repairOpts.directionMode}
                onChange={(e) => {
                  setRepairOpts((o) => ({ ...o, directionMode: e.target.value as ArabicDirectionMode }));
                }}
              >
                <option value="auto">{isAr ? 'كشف تلقائي ذكي (موصى به)' : 'Smart Auto-Detect (Recommended)'}</option>
                <option value="force-reverse">{isAr ? 'عكس جميع السطور العربية' : 'Force Reverse All Arabic Lines'}</option>
                <option value="keep-order">{isAr ? 'الحفاظ على الترتيب (تنظيف فقط)' : 'Keep Order (Normalize Only)'}</option>
              </select>
            </label>

            <label className="field">
              <span>{isAr ? 'توحيد الأرقام' : 'Unify Numerals'}</span>
              <select
                className="select-input"
                value={repairOpts.numeralMode}
                onChange={(e) => {
                  setRepairOpts((o) => ({ ...o, numeralMode: e.target.value as NumeralUnificationMode }));
                }}
              >
                <option value="keep">{isAr ? 'الإبقاء كما هي' : 'Keep Original'}</option>
                <option value="western">{isAr ? 'أرقام غربية (0-9)' : 'Western (0-9)'}</option>
                <option value="arabic-indic">{isAr ? 'أرقام عربية (٠-٩)' : 'Arabic-Indic (٠-٩)'}</option>
              </select>
            </label>
          </div>

          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={repairOpts.rejoinSpacedLetters}
                onChange={(e) => { setRepairOpts((o) => ({ ...o, rejoinSpacedLetters: e.target.checked })); }}
              />
              <span>{isAr ? 'وصل الحروف المتباعدة (ت ق ر ي ر)' : 'Rejoin spaced-out letters'}</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={repairOpts.stripTatweel}
                onChange={(e) => { setRepairOpts((o) => ({ ...o, stripTatweel: e.target.checked })); }}
              />
              <span>{isAr ? 'إزالة التطويل الزائد (ـــ)' : 'Strip excessive Tatweel'}</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={repairOpts.mergeBrokenParagraphs}
                onChange={(e) => { setRepairOpts((o) => ({ ...o, mergeBrokenParagraphs: e.target.checked })); }}
              />
              <span>{isAr ? 'دمج أسطر الفقرات المقطّعة' : 'Smart paragraph merging'}</span>
            </label>
          </div>

          {/* Live Diagnostic Counters */}
          <div className="bayan-diagnostics" aria-live="polite">
            <span className="badge-pill">
              {isAr ? `سطور معكوسة: ${String(repairResult.diagnostics.linesReversed)}` : `Lines reversed: ${String(repairResult.diagnostics.linesReversed)}`}
            </span>
            <span className="badge-pill">
              {isAr ? `أشكال عرض مصلّحة: ${String(repairResult.diagnostics.presentationFormsNormalized)}` : `Presentation forms: ${String(repairResult.diagnostics.presentationFormsNormalized)}`}
            </span>
            <span className="badge-pill">
              {isAr ? `كلمات موصولة: ${String(repairResult.diagnostics.spacedWordsRejoined)}` : `Spaced words rejoined: ${String(repairResult.diagnostics.spacedWordsRejoined)}`}
            </span>
            <span className="badge-pill">
              {isAr ? `مقاطع LTR محفوظة: ${String(repairResult.diagnostics.ltrRunsPreserved)}` : `LTR runs preserved: ${String(repairResult.diagnostics.ltrRunsPreserved)}`}
            </span>
          </div>

          {/* Side-by-Side Before / After */}
          <div className="bayan-split-grid">
            <label className="field">
              <span>{isAr ? 'قبل الإصلاح (النص المنسوخ من PDF)' : 'Before (Raw Broken PDF Text)'}</span>
              <textarea
                className="text-input"
                dir="rtl"
                rows={8}
                value={rawInput}
                onChange={(e) => { setRawInput(e.target.value); }}
                placeholder={isAr ? 'الصق النص العربي المكسور هنا أو اضغط على نموذج تجريبي أعلاه...' : 'Paste corrupted Arabic PDF text here or click a fixture above...'}
              />
            </label>

            <label className="field">
              <span>{isAr ? 'بعد الإصلاح (جاهز للنسخ والتصدير)' : 'After (Clean Logical Arabic)'}</span>
              <textarea
                readOnly
                className="text-input"
                dir="rtl"
                rows={8}
                value={repairResult.repairedText}
              />
            </label>
          </div>

          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button
              type="button"
              className="btn btn--primary"
              disabled={repairResult.repairedText.trim().length === 0}
              onClick={() => {
                setMarkdownSource(repairResult.repairedText);
                setActiveTab('export');
              }}
            >
              ➜ {isAr ? 'إرسال إلى محرر RTL وتصدير PDF (Fix → Edit → Export)' : 'Send to RTL Studio & Export PDF (Fix → Edit → Export)'}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={repairResult.repairedText.trim().length === 0}
              onClick={() => {
                void navigator.clipboard.writeText(repairResult.repairedText).then(() => {
                  setCopied(true);
                  window.setTimeout(() => { setCopied(false); }, 2000);
                });
              }}
            >
              {copied ? (isAr ? '✓ تم النسخ' : '✓ Copied') : (isAr ? 'نسخ النص المصلّح' : 'Copy Repaired')}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={repairResult.repairedText.trim().length === 0}
              onClick={() => { downloadRepairedText('txt'); }}
            >
              ⬇ .txt
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={repairResult.repairedText.trim().length === 0}
              onClick={() => { downloadRepairedText('md'); }}
            >
              ⬇ .md
            </button>
          </div>
        </div>
      ) : (
        <div className="tool-panel">
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            {BAYAN_MARKDOWN_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="btn btn--sm"
                onClick={() => { setMarkdownSource(tpl.content); }}
              >
                📄 {isAr ? tpl.labelAr : tpl.labelEn}
              </button>
            ))}
            <button
              type="button"
              className="btn btn--primary"
              disabled={markdownSource.trim().length === 0}
              onClick={() => { setPrintBlockedError(null); if (!openVectorRtlPrintWindow(parsedBlocks, 'BayanPDF-Document')) setPrintBlockedError(isAr ? 'حظر المتصفح نافذة الطباعة المنبثقة. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد الضغط على تصدير PDF.' : 'Your browser blocked the print popup window. Allow popups for this site and click Export PDF again.'); }}
            >
              🖨 {isAr ? 'تصدير PDF متجه عالي الدقة (A4 Vector)' : 'Export Crisp Vector Arabic PDF (A4)'}
            </button>
          </div>

          {printBlockedError !== null && (<div className="alert-banner alert-banner--warn" role="alert">{printBlockedError}</div>)}
          <div className="bayan-split-grid">
            <label className="field">
              <span>{isAr ? 'محرر Markdown العربي (يدعم لصق الصور، [TOC]، تنبيه، ---pagebreak---)' : 'Native RTL Markdown Editor (paste images, [TOC], callouts, ---pagebreak---)'}</span>
              <textarea
                className="text-input"
                dir="rtl"
                rows={14}
                value={markdownSource}
                onChange={(e) => { setMarkdownSource(e.target.value); }}
                onPaste={handlePasteImage}
              />
            </label>

            <div className="bayan-preview-pane" dir="rtl" aria-label={isAr ? 'معاينة فورية للمستند' : 'Live RTL Document Preview'}>
              {parsedBlocks.map((block, idx) => {
                if (block.kind === 'h1') return <h1 key={idx} className="bayan-h1">{block.text}</h1>;
                if (block.kind === 'h2') return <h2 key={idx} className="bayan-h2">{block.text}</h2>;
                if (block.kind === 'h3') return <h3 key={idx} className="bayan-h3">{block.text}</h3>;
                if (block.kind === 'p') {
                  return (
                    <p key={idx} className="bayan-p">
                      {renderInlineSegments(block.text).map((seg, sIdx) =>
                        typeof seg === 'string' ? seg : seg.kind === 'code' ? <code key={sIdx} className="bayan-inline-code">{seg.value}</code> : <strong key={sIdx}>{seg.value}</strong>,
                      )}
                    </p>
                  );
                }
                if (block.kind === 'callout') {
                  return (
                    <div key={idx} className={block.tone === 'warn' ? 'bayan-callout bayan-callout--warn' : 'bayan-callout'}>
                      <strong>{block.label}: </strong>
                      <span>{block.text}</span>
                    </div>
                  );
                }
                if (block.kind === 'code') {
                  return <pre key={idx} className="bayan-code-block" dir="ltr"><code>{block.code}</code></pre>;
                }
                if (block.kind === 'math') {
                  return <div key={idx} className="bayan-math-block" dir="ltr">{formatMathUnicode(block.expr)}</div>;
                }
                if (block.kind === 'list') {
                  const ListTag = block.ordered ? 'ol' : 'ul';
                  return (
                    <ListTag key={idx} className="bayan-list">
                      {block.items.map((it, lIdx) => <li key={lIdx}>{it}</li>)}
                    </ListTag>
                  );
                }
                if (block.kind === 'table') {
                  return (
                    <table key={idx} className="bayan-table">
                      <thead>
                        <tr>{block.headers.map((h, hIdx) => <th key={hIdx}>{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {block.rows.map((r, rIdx) => (
                          <tr key={rIdx}>{r.map((c, cIdx) => <td key={cIdx}>{c}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  );
                }
                if (block.kind === 'toc') {
                  return (
                    <div key={idx} className="bayan-toc">
                      <strong>{isAr ? 'فهرس المحتويات' : 'Table of Contents'}</strong>
                      <ul>{tocHeadings.map((h) => <li key={h.id}>{h.text}</li>)}</ul>
                    </div>
                  );
                }
                if (block.kind === 'image') {
                  return <img key={idx} src={block.src} alt={block.alt} className="bayan-img" />;
                }
                return <hr key={idx} className="bayan-pagebreak" />;
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
