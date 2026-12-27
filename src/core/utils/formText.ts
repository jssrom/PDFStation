import fontkit from '@pdf-lib/fontkit';
import type { PDFDropdown, PDFTextField} from 'pdf-lib';
import {
  PDFDict, PDFHexString, PDFName, TextAlignment, defaultTextFieldAppearanceProvider, type PDFDocument, type PDFFont, type PDFWidgetAnnotation,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../errors';
import { detectBaseDirection, encodeBiDiText, measureBiDiTextWidth } from './bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from './localArabicFontLoader';

/**
 * Writes text into the boxes of a form. The standard fonts of a PDF have no Arabic, and pdf-lib gives up
 * on such text, so it is drawn with the app's own font: joined, and from right to left. The value kept in
 * the form is always exactly what the person typed.
 */

const ARABIC_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** What Helvetica can write: the letters of Western Europe and a few signs. */
const PLAIN_RX = /^[\n\r\t\x20-\x7E\xA0-\xFF\u20AC\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u2122]*$/;

const drawnAlready = (field: PDFTextField | PDFDropdown): boolean => field.acroField.getWidgets().every((w) => w.getAppearances()?.normal !== undefined);

export class FormTextWriter {
  private font: PDFFont | null = null;
  constructor(private readonly doc: PDFDocument) {}

  /** Fills a text box. A box that already holds this text keeps the look it has. */
  async setText(field: PDFTextField, value: string): Promise<void> {
    if ((field.getText() ?? '') === value && drawnAlready(field)) return;
    field.setText(value.length === 0 ? undefined : value);
    if (PLAIN_RX.test(value)) return;
    // Arabic starts on the right, unless the form was made for something else.
    if (ARABIC_RX.test(value) && !field.isCombed() && field.getAlignment() === TextAlignment.Left && detectBaseDirection(value) === 'rtl') field.setAlignment(TextAlignment.Right);
    const drawn = field.isCombed() && ARABIC_RX.test(value) ? inCells(field, value) : field;
    field.updateAppearances(await this.ownFont(), (_, widget, font) => defaultTextFieldAppearanceProvider(drawn, widget, inReadingOrder(font)));
  }

  /** Chooses an entry of a list. */
  async select(field: PDFDropdown, value: string): Promise<void> {
    if (field.getSelected()[0] === value && drawnAlready(field)) return;
    field.select(value);
    if (PLAIN_RX.test(value)) return;
    const alignment = detectBaseDirection(value) === 'rtl' ? TextAlignment.Right : TextAlignment.Left;
    // Drawn like a text box with one line.
    const line = { acroField: field.acroField, getText: () => value, isMultiline: () => false, isCombed: () => false, getAlignment: () => alignment, getMaxLength: () => undefined } as unknown as PDFTextField;
    field.updateAppearances(await this.ownFont(), (_, widget: PDFWidgetAnnotation, font) => defaultTextFieldAppearanceProvider(line, widget, inReadingOrder(font)));
  }

  private async ownFont(): Promise<PDFFont> {
    if (this.font !== null) return this.font;
    const bytes = await resolveDefaultArabicFontBytes();
    if (bytes === null) throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'A font with Arabic letters is needed to fill in this form.');
    this.doc.registerFontkit(fontkit);
    const font = await this.doc.embedFont(new Uint8Array(bytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    this.font = font;
    // Whoever changes the text later finds the font under the name that the box gives it.
    const form = this.doc.getForm().acroForm.dict;
    const resources = form.lookup(PDFName.of('DR'));
    const known = resources instanceof PDFDict ? resources : this.doc.context.obj({});
    if (known !== resources) form.set(PDFName.of('DR'), known);
    const fonts = known.lookup(PDFName.of('Font'));
    const list = fonts instanceof PDFDict ? fonts : this.doc.context.obj({});
    if (list !== fonts) known.set(PDFName.of('Font'), list);
    list.set(PDFName.of(font.name), font.ref);
    return font;
  }
}

/** The same font, but mixed lines come out in the order they are read. */
function inReadingOrder(font: PDFFont): PDFFont {
  const same = Object.create(font) as PDFFont;
  same.encodeText = (text) => PDFHexString.of(encodeBiDiText(text, font));
  same.widthOfTextAtSize = (text, size) => measureBiDiTextWidth(text, font, size);
  return same;
}

/** One letter in each cell: Arabic begins in the last cell. */
function inCells(field: PDFTextField, value: string): PDFTextField {
  const cells = field.getMaxLength() ?? value.length;
  const turned = Array.from(value).slice(0, cells).reverse().join('').replace(/[0-9]+/g, (number) => Array.from(number).reverse().join(''));
  const same = Object.create(field) as PDFTextField;
  same.getText = () => turned.padStart(cells, ' ');
  return same;
}
