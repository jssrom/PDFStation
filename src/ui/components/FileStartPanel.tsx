import { lazy, Suspense } from 'react';
import type { PdfInspectionReport } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { getToolEntry } from '@core/registry/toolRegistry';
import { formatBytes } from '@core/utils/formatBytes';
import { useI18n } from '@i18n/I18nProvider';
import { Icon } from './Icon';

const ArabicInFile = lazy(() => import('./ArabicInFile').then((m) => ({ default: m.ArabicInFile })));

/**
 * Design 1 (v5.9): start from the file.
 *
 * When files are added from the home screen, the app used to jump straight into Merge. It now
 * shows what it found in the file (pages, size, scanned or not, password, signature, forms) and
 * the six tools that fit it best, each with the reason it is suggested.
 */

export interface FileSuggestion {
  readonly tool: ActiveWorkspaceTool;
  readonly reasonAr: string;
  readonly reasonEn: string;
}

const PORTAL_LIMIT_BYTES = 2_000_000;

/** The tools that fit these files, most useful first (at most six), without the one that was just used. */
export function suggestToolsForFiles(reports: readonly PdfInspectionReport[], done: ActiveWorkspaceTool | null = null): readonly FileSuggestion[] {
  const out: FileSuggestion[] = [];
  const add = (tool: ActiveWorkspaceTool, reasonAr: string, reasonEn: string): void => {
    if (tool !== done && !out.some((s) => s.tool === tool)) out.push({ tool, reasonAr, reasonEn });
  };
  const totalBytes = reports.reduce((n, r) => n + r.fileSizeBytes, 0);
  const anyScanned = reports.some((r) => r.estimatedHasTextLayer === false);
  const anyEncrypted = reports.some((r) => r.isEncrypted);
  const anySigned = reports.some((r) => r.hasDigitalSignature);
  const namedAsRedacted = reports.some((r) => /redact|censor|طمس|مطموس|محجوب|حجب/i.test(r.fileName));
  const anyForms = reports.some((r) => r.hasFormFields);
  const anyMixedSizes = reports.some((r) => r.firstPageGeometryMm?.mixedSizes === true);

  if (reports.length >= 2) add('merge', `لديك ${String(reports.length)} ملفات: اجمعها في ملف واحد`, `You added ${String(reports.length)} files: combine them into one`);
  if (anyEncrypted) add('unlock', 'الملف محمي بكلمة مرور', 'The file is password-protected');
  // One file gets its own line about the Arabic in it (ArabicInFile). For several, the tool is on the list.
  if (reports.length >= 2 && reports.some((r) => r.hasArabicText === true)) add('fix-arabic-direction', 'فيها نص عربي: افحص اتجاهه وخطوطه وهمزاته', 'There is Arabic in them: check its direction, fonts and hamza');
  if (anyScanned) add('fix-scan', 'ملف ممسوح: عدّل ميله وبيّض ورقه بضغطة', 'It is a scan: straighten it and whiten the paper in one tap');
  if (anyScanned) add('offline-ocr', 'الملف صور ممسوحة: اجعل نصه قابلاً للبحث والنسخ', 'It is a scan: make its text searchable and copyable');
  if (anySigned) add('verify-signature', 'الملف موقَّع رقمياً: تحقق من التوقيع', 'It is digitally signed: check the signature');
  if (namedAsRedacted) add('check-redaction', 'يبدو أنه ملف مطموس: تأكد أن النص حُذف فعلاً', 'It looks like a redacted file: make sure the text is really gone');
  if (anyForms) add('type-and-fill', 'فيه حقول نموذج للتعبئة', 'It has form fields to fill in');
  if (totalBytes > PORTAL_LIMIT_BYTES) add('compress', 'أكبر من 2 ميجابايت، وهو حد كثير من البوابات', 'Bigger than 2 MB, the limit of many portals');
  if (anyMixedSizes) add('normalize-pages', 'صفحاته بمقاسات مختلفة', 'Its pages have different sizes');
  if (!anyScanned) add('pdf-to-word', 'حوّله إلى Word لتعديل النص', 'Turn it into Word to edit the text');
  add('sign-handwritten', 'وقّعه بخط يدك', 'Sign it by hand');
  add('mark-pdf', 'ظلّل الكلمات واكتب ملاحظات', 'Highlight words and write notes');
  add('organize', 'رتّب الصفحات أو دوّرها أو احذف بعضها', 'Reorder, rotate or delete pages');
  add('split', 'خذ صفحات معيّنة منه', 'Take some pages out of it');
  add('compress', 'صغّر حجمه للإرسال', 'Make it smaller to send');
  add('encrypt', 'احمه بكلمة مرور قبل الإرسال', 'Protect it with a password before sending');
  return out.slice(0, 6);
}

/** What people do with a photo they open. */
const PICTURE_CHOICES: readonly (FileSuggestion & { readonly tool: PictureTool })[] = [
  { tool: 'images-to-pdf', reasonAr: 'اجعل الصورة ملف PDF', reasonEn: 'Make the picture a PDF' },
  { tool: 'rescue-phone-photo', reasonAr: 'ورقة مصوّرة من زاوية: اجعلها مستقيمة', reasonEn: 'A sheet photographed at an angle: make it straight' },
  { tool: 'photo-to-text', reasonAr: 'انسخ الكلام المكتوب في الصورة', reasonEn: 'Copy the words that are in the picture' },
  { tool: 'passport-photo-sheet', reasonAr: 'اطبع صورتك الشخصية عدة مرات على ورقة', reasonEn: 'Print your portrait several times on one sheet' },
];
export type PictureTool = 'images-to-pdf' | 'rescue-phone-photo' | 'photo-to-text' | 'passport-photo-sheet';

/** "What do you want to do with this picture?", for a photo opened from the start page. */
export function PictureStartPanel({ fileName, onPickTool }: { readonly fileName: string; readonly onPickTool: (tool: PictureTool) => void }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  return (
    <section className="file-start" aria-labelledby="picture-start-title" data-testid="picture-start">
      <h2 id="picture-start-title" className="file-start__title">{isAr ? 'ماذا تريد أن تفعل بهذه الصورة؟' : 'What do you want to do with this picture?'}</h2>
      <ul className="file-start__files">
        <li className="file-start__file"><Icon name="photo" size={22} /><strong className="file-start__name"><bdi>{fileName}</bdi></strong></li>
      </ul>
      <div className="file-start__grid file-start__grid--first">
        {PICTURE_CHOICES.map((s, i) => {
          const entry = getToolEntry(s.tool);
          return (
            <button key={s.tool} type="button" className={i === 0 ? 'file-start__tool file-start__tool--first' : 'file-start__tool'} onClick={() => { onPickTool(s.tool); }}>
              <strong>{isAr ? entry.nameAr : entry.nameEn}</strong>
              <span>{isAr ? s.reasonAr : s.reasonEn}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const pagesInArabic = (n: number): string => (n === 1 ? 'صفحة واحدة' : n === 2 ? 'صفحتان' : `${String(n)} ${n % 100 >= 3 && n % 100 <= 10 ? 'صفحات' : 'صفحة'}`);

interface FileStartPanelProps {
  readonly reports: readonly PdfInspectionReport[];
  /** The tool this file just came out of, when the person goes on with a result. */
  readonly done?: ActiveWorkspaceTool | null;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly onPickTool: (tool: ActiveWorkspaceTool) => void;
  readonly onShowAllTools: () => void;
}

export function FileStartPanel({ reports, done = null, loadPdfBuffer, onPickTool, onShowAllTools }: FileStartPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const suggestions = suggestToolsForFiles(reports, done);
  const [only] = reports;

  return (
    <section className="file-start" aria-labelledby="file-start-title" data-testid="file-start">
      <h2 id="file-start-title" className="file-start__title">
        {done !== null
          ? isAr ? 'ماذا تريد أن تفعل بالنتيجة؟' : 'What do you want to do with the result?'
          : reports.length > 1
          ? isAr ? `ماذا تريد أن تفعل بهذه الملفات (${String(reports.length)})؟` : `What do you want to do with these ${String(reports.length)} files?`
          : isAr ? 'ماذا تريد أن تفعل بهذا الملف؟' : 'What do you want to do with this file?'}
      </h2>

      <ul className="file-start__files">
        {reports.map((r) => {
          const facts: { readonly key: string; readonly text: string; readonly tone?: 'warn' | 'info' }[] = [
            { key: 'pages', text: isAr ? pagesInArabic(r.pageCount) : `${String(r.pageCount)} page${r.pageCount === 1 ? '' : 's'}` },
            { key: 'size', text: formatBytes(r.fileSizeBytes), ...(r.fileSizeBytes > PORTAL_LIMIT_BYTES ? { tone: 'warn' as const } : {}) },
            r.estimatedHasTextLayer === false
              ? { key: 'scan', text: isAr ? 'ممسوح ضوئياً (صور بلا نص)' : 'Scanned (images, no text)', tone: 'warn' as const }
              : { key: 'text', text: isAr ? 'نصه قابل للبحث' : 'Searchable text' },
          ];
          if (r.isEncrypted) facts.push({ key: 'lock', text: isAr ? 'محمي بكلمة مرور' : 'Password-protected', tone: 'warn' });
          if (r.hasDigitalSignature) facts.push({ key: 'sig', text: isAr ? 'موقَّع رقمياً' : 'Digitally signed', tone: 'info' });
          if (r.hasFormFields) facts.push({ key: 'form', text: isAr ? 'فيه حقول نموذج' : 'Has form fields', tone: 'info' });
          if ((r.attachmentCount ?? 0) > 0) facts.push({ key: 'att', text: isAr ? `${String(r.attachmentCount ?? 0)} مرفق` : `${String(r.attachmentCount ?? 0)} attachment(s)` });
          return (
            <li key={r.documentId} className="file-start__file">
              <Icon name="file" size={22} />
              <div>
                <strong className="file-start__name"><bdi>{r.fileName}</bdi></strong>
                <ul className="file-start__facts" aria-label={isAr ? 'معلومات الملف' : 'About this file'}>
                  {facts.map((f) => (
                    <li key={f.key} className={f.tone !== undefined ? `file-fact file-fact--${f.tone}` : 'file-fact'}>{f.text}</li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>

      {reports.length === 1 && only !== undefined && only.hasArabicText === true && done !== 'fix-arabic-direction' && (
        <Suspense fallback={<div className="file-start__arabic" aria-hidden="true" />}>
          <ArabicInFile key={only.documentId} docKey={only.documentId} pageCount={only.pageCount} fileSizeBytes={only.fileSizeBytes} loadPdfBuffer={loadPdfBuffer} onOpen={() => { onPickTool('fix-arabic-direction'); }} />
        </Suspense>
      )}

      <h3 className="file-start__subtitle">
        {reports.length > 1 ? (isAr ? 'أدوات تناسب ملفاتك' : 'Tools that fit your files') : isAr ? 'أدوات تناسب ملفك' : 'Tools that fit your file'}
      </h3>
      <div className="file-start__grid">
        {suggestions.map((s, i) => {
          const entry = getToolEntry(s.tool);
          return (
            <button
              key={s.tool}
              type="button"
              className={i === 0 ? 'file-start__tool file-start__tool--first' : 'file-start__tool'}
              onClick={() => { onPickTool(s.tool); }}
            >
              <strong>{isAr ? entry.nameAr : entry.nameEn}</strong>
              <span>{isAr ? s.reasonAr : s.reasonEn}</span>
            </button>
          );
        })}
      </div>
      <button type="button" className="btn file-start__all" onClick={onShowAllTools}>
        <Icon name="layout-grid" size={18} /> {isAr ? 'كل الأدوات' : 'All tools'}
      </button>
    </section>
  );
}
