import { Links, OfficePackage, XML_HEAD, xmlEscape } from './officePackage';
import type { OfficeTable } from './officeTable';
import type { EncodedPicture } from './pageArt';
import type { ListPoint, OfficeParagraph } from './textLines';

/** Writes a Word document: paragraphs, headings, tables and pictures, one part of it for each page. */

export interface WordPicture { readonly picture: EncodedPicture; /** Size on the page, in points. */ readonly width: number; readonly height: number }
export type WordPart =
  | { readonly kind: 'paragraph'; readonly paragraph: OfficeParagraph }
  | { readonly kind: 'table'; readonly table: OfficeTable; readonly centered: boolean; readonly pictures: ReadonlyMap<string, readonly WordPicture[]> }
  | { readonly kind: 'pictures'; readonly pictures: readonly WordPicture[]; readonly side: 'left' | 'center' | 'right' };
export interface WordPage { readonly width: number; readonly height: number; readonly parts: readonly WordPart[] }
export interface WordLook { readonly font: string; readonly size: number }

const TWIPS = 20;
const EMU = 12700;
const MARGIN = 56.7;
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const twips = (pt: number): string => String(Math.round(pt * TWIPS));

/** The lists of the document: Word keeps how they look, and where each one starts, in a file of its own. */
class WordLists {
  private readonly known = new Map<string, { readonly num: number; readonly point: ListPoint }>();
  get isEmpty(): boolean { return this.known.size === 0; }
  point(point: ListPoint): string {
    // All bullets are one list. Each numbered list begins with its own number.
    const key = point.kind === 'bullet' ? 'bullet' : String(point.id);
    let list = this.known.get(key);
    if (list === undefined) { list = { num: this.known.size + 1, point }; this.known.set(key, list); }
    return `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${String(list.num)}"/></w:numPr>`;
  }
  xml(): string {
    const looks = [...this.known.values()].map(({ num, point }) => `<w:abstractNum w:abstractNumId="${String(num)}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="${String(point.start)}"/><w:numFmt w:val="${point.kind === 'bullet' ? 'bullet' : point.kind === '123' ? 'decimal' : 'hindiNumbers'}"/><w:lvlText w:val="${point.kind === 'bullet' ? '•' : '%1.'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="397"/></w:pPr></w:lvl></w:abstractNum>`);
    return `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${looks.join('')}${[...this.known.values()].map(({ num }) => `<w:num w:numId="${String(num)}"><w:abstractNumId w:val="${String(num)}"/></w:num>`).join('')}</w:numbering>`;
  }
}

/** A page of a size that Word can hold; anything else becomes A4. */
function paperOf(page: WordPage): { readonly w: number; readonly h: number } {
  const fits = [page.width, page.height].every((v) => v >= 200 && v <= 1584);
  return fits ? { w: page.width, h: page.height } : page.width > page.height ? { w: 841.9, h: 595.3 } : { w: 595.3, h: 841.9 };
}

export function writeDocx(pages: readonly WordPage[], title: string, look: WordLook): Uint8Array {
  const pack = new OfficePackage('word');
  const links = new Links();
  links.add('styles', 'styles.xml');
  const targets = new Map<string, string>();
  let drawings = 0;
  const texts = pages.flatMap((p) => p.parts).flatMap((p) => (p.kind === 'paragraph' ? [p.paragraph] : p.kind === 'table' ? p.table.cells.flatMap((c) => c.paragraphs) : []));
  const anyRtl = texts.some((p) => p.rtl);

  const pictureRun = (p: WordPicture, room: { readonly w: number; readonly h: number }): string => {
    const file = pack.picture(p.picture);
    let id = targets.get(file);
    if (id === undefined) { id = links.add('image', `media/${file}`); targets.set(file, id); }
    const scale = Math.min(1, room.w / p.width, room.h / p.height);
    const [cx, cy] = [Math.max(1, Math.round(p.width * scale * EMU)), Math.max(1, Math.round(p.height * scale * EMU))];
    drawings += 1;
    const n = String(drawings);
    const name = `${anyRtl ? 'صورة' : 'Picture'} ${n}`;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${String(cx)}" cy="${String(cy)}"/><wp:docPr id="${n}" name="${name}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${String(cx)}" cy="${String(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };

  const textRun = (text: string, rtl: boolean, bold: boolean): string => {
    const props = `${bold ? '<w:b/><w:bCs/>' : ''}${rtl ? '<w:rtl/>' : ''}`;
    return `<w:r>${props === '' ? '' : `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
  };
  const paragraph = (inside: string, props: { readonly style?: string; readonly breaks?: boolean; readonly rtl?: boolean; readonly tight?: boolean; readonly side?: string; readonly section?: string; readonly list?: string } = {}): string =>
    `<w:p><w:pPr>${props.style ?? ''}${props.breaks === true ? '<w:pageBreakBefore/>' : ''}${props.list ?? ''}${props.rtl === true ? '<w:bidi/>' : ''}${props.tight === true ? '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>' : ''}${props.side ?? ''}${props.section ?? ''}</w:pPr>${inside}</w:p>`;
  /**
   * In a right-to-left paragraph Word takes "left" for the side where the line starts, which is the
   * right side of the page. A paragraph that starts where it always does needs nothing.
   */
  const sideFor = (side: 'left' | 'center' | 'right', rtl: boolean): string => {
    if (side === 'center') return '<w:jc w:val="center"/>';
    return (side === 'right') === rtl ? '' : '<w:jc w:val="right"/>';
  };

  const tableXml = (part: Extract<WordPart, { readonly kind: 'table' }>, room: { readonly w: number; readonly h: number }): string => {
    const t = part.table;
    const total = t.widths.reduce((a, b) => a + b, 0);
    const scale = Math.min(1, room.w / total);
    const widths = t.widths.map((w) => Math.max(12, w * scale));
    const border = (side: string, on: boolean): string => `<w:${side} w:val="${on ? 'single' : 'nil'}"${on ? ' w:sz="4" w:space="0" w:color="8C8C8C"' : ''}/>`;
    const [all, some] = [t.lines === 'all', t.lines !== 'none'];
    const at = new Map<string, OfficeTable['cells'][number]>();
    // Every place of the grid that a cell covers; a cell that goes down is started again in each row.
    for (const c of t.cells) for (let r = c.row; r < c.row + c.rowSpan; r += 1) for (let k = c.col; k < c.col + c.colSpan; k += 1) if (!at.has(`${String(r)}|${String(k)}`)) at.set(`${String(r)}|${String(k)}`, c);
    const rows: string[] = [];
    for (let r = 0; r < t.rows; r += 1) {
      const cells: string[] = [];
      for (let k = 0; k < widths.length;) {
        const c = at.get(`${String(r)}|${String(k)}`);
        let span = 1;
        while (k + span < widths.length && c !== undefined && at.get(`${String(r)}|${String(k + span)}`) === c) span += 1;
        const width = widths.slice(k, k + span).reduce((a, b) => a + b, 0);
        const goesDown = c !== undefined && c.rowSpan > 1 ? (r === c.row ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>') : '';
        const starts = c !== undefined && r === c.row;
        const side = t.sides[k] ?? 'left';
        const pictures = starts ? (part.pictures.get(`${String(c.row)}|${String(c.col)}`) ?? []) : [];
        const inside = [
          ...(pictures.length > 0 ? [paragraph(pictures.map((p) => pictureRun(p, { w: Math.max(12, width - 11), h: room.h })).join(''), { tight: true, rtl: t.rtl })] : []),
          ...(starts ? c.paragraphs.map((p) => paragraph(textRun(p.text, p.rtl, c.bold), { tight: true, rtl: p.rtl, side: c.colSpan > 1 && c.colSpan === widths.length ? sideFor('center', p.rtl) : sideFor(side, p.rtl) })) : []),
        ];
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${twips(width)}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${String(span)}"/>` : ''}${goesDown}</w:tcPr>${inside.length > 0 ? inside.join('') : paragraph('', { tight: true, rtl: t.rtl })}</w:tc>`);
        k += span;
      }
      const first = t.cells.filter((c) => c.row === 0 && c.paragraphs.length > 0);
      const heading = r === 0 && t.rows > 2 && first.length > 0 && first.every((c) => c.bold && c.rowSpan === 1);
      const tall = t.heights[r] ?? 0;
      rows.push(`<w:tr><w:trPr><w:cantSplit/>${tall > 22 ? `<w:trHeight w:val="${twips(Math.min(tall * 0.92, room.h * 0.9))}" w:hRule="atLeast"/>` : ''}${heading ? '<w:tblHeader/>' : ''}</w:trPr>${cells.join('')}</w:tr>`);
    }
    return `<w:tbl><w:tblPr>${t.rtl ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${twips(widths.reduce((a, b) => a + b, 0))}" w:type="dxa"/>${part.centered ? '<w:jc w:val="center"/>' : ''}<w:tblBorders>${border('top', some)}${border('left', all)}${border('bottom', some)}${border('right', all)}${border('insideH', some)}${border('insideV', all)}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${twips(w)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
  };

  const sectionOf = (page: WordPage): string => {
    const { w, h } = paperOf(page);
    return `<w:sectPr><w:pgSz w:w="${twips(w)}" w:h="${twips(h)}"${w > h ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/>${anyRtl ? '<w:bidi/>' : ''}</w:sectPr>`;
  };

  const lists = new WordLists();
  const body: string[] = [];
  pages.forEach((page, i) => {
    const paper = paperOf(page);
    const room = { w: paper.w - MARGIN * 2, h: (paper.h - MARGIN * 2) * 0.94 };
    const before = i > 0 ? pages[i - 1] : undefined;
    const last = before === undefined ? null : paperOf(before);
    // A page of another size starts a new section; otherwise a page break is enough.
    const newSection = last !== null && (Math.abs(last.w - paper.w) > 6 || Math.abs(last.h - paper.h) > 6);
    if (newSection && before !== undefined) body.push(paragraph('', { tight: true, section: sectionOf(before) }));
    let breaks = i > 0 && !newSection;
    const parts = page.parts.length > 0 ? page.parts : [null];
    parts.forEach((part, j) => {
      if (part === null) { body.push(paragraph('', { breaks })); breaks = false; return; }
      if (part.kind === 'table') {
        // A table cannot start a page or follow another table by itself.
        if (breaks || parts[j - 1]?.kind === 'table') body.push(paragraph('', { tight: true, breaks }));
        body.push(tableXml(part, room));
        const next = parts[j + 1];
        if (next === undefined || next === null || next.kind !== 'table') body.push(paragraph('', { tight: true }));
      } else if (part.kind === 'pictures') {
        const wide = part.pictures.reduce((n, p) => n + p.width, 0);
        const each = part.pictures.map((p) => ({ w: Math.max(12, (room.w * p.width) / Math.max(wide, room.w)), h: room.h }));
        body.push(paragraph(part.pictures.map((p, k) => pictureRun(p, each[k] ?? room)).join(''), { breaks, rtl: anyRtl, side: sideFor(part.side, anyRtl) }));
      } else {
        const p = part.paragraph;
        const style = p.heading === 1 ? '<w:pStyle w:val="Heading1"/>' : p.heading === 2 ? '<w:pStyle w:val="Heading2"/>' : '';
        const inside = (p.runs ?? [{ text: p.text, bold: false }]).map((run) => textRun(run.text, p.rtl, run.bold)).join('');
        body.push(paragraph(inside, { style, ...(p.list === undefined ? {} : { list: lists.point(p.list) }), breaks, rtl: p.rtl, side: p.centered === true ? '<w:jc w:val="center"/>' : p.justified === true ? '<w:jc w:val="both"/>' : '' }));
      }
      breaks = false;
    });
  });

  const lastPage = pages.at(-1) ?? { width: 595.3, height: 841.9, parts: [] };
  const lang = anyRtl ? 'ar-OM' : 'en-US';
  const half = (size: number): string => String(Math.round(size * 2));
  const heading = (id: number, size: number, above: number, below: number): string =>
    `<w:style w:type="paragraph" w:styleId="Heading${String(id)}"><w:name w:val="heading ${String(id)}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${String(above)}" w:after="${String(below)}"/><w:outlineLvl w:val="${String(id - 1)}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${half(size)}"/><w:szCs w:val="${half(size)}"/></w:rPr></w:style>`;
  pack.part('word/document.xml', 'wordprocessingml.document.main', `${XML_HEAD}<w:document ${NS}><w:body>${body.join('')}${sectionOf(lastPage)}</w:body></w:document>`);
  pack.part('word/styles.xml', 'wordprocessingml.styles', `${XML_HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${look.font}" w:hAnsi="${look.font}" w:cs="${look.font}" w:eastAsia="${look.font}"/><w:sz w:val="${half(look.size)}"/><w:szCs w:val="${half(look.size)}"/><w:lang w:val="${lang}" w:bidi="ar-OM"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${heading(1, look.size * 1.5, 240, 120)}${heading(2, look.size * 1.17, 200, 80)}</w:styles>`);
  if (!lists.isEmpty) {
    links.add('numbering', 'numbering.xml');
    pack.part('word/numbering.xml', 'wordprocessingml.numbering', `${XML_HEAD}${lists.xml()}`);
  }
  pack.links('word/document.xml', links);
  return pack.finish('word/document.xml', title, lang);
}
