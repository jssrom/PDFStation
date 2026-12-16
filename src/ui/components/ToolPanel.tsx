import type { ChangeEvent } from 'react';
import type { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import type {
  CompressionPreset,
  PageOrientation,
  PageReference,
  PaperSize,
  SplitMode,
} from '@core/types';
import type {
  DesktopBatchProgress,
  PageNumberFormat,
  PdfPermissions,
  WatermarkPosition,
} from '@core/types.v2';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { isTauriDesktopRuntime } from '@core/desktop/tauriBatchBridge';
import { useI18n } from '@i18n/I18nProvider';
import { VirtualizedThumbnailGrid } from './VirtualizedThumbnailGrid';

export interface ToolOptionsState {
  readonly preserveOutline: boolean;
  readonly splitKind: SplitMode['kind'];
  readonly splitRangeExpr: string;
  readonly splitInterval: number;
  readonly splitAsZip: boolean;
  readonly compressionPreset: CompressionPreset;
  readonly flattenForms: boolean;
  readonly flattenAnnotations: boolean;
  readonly removeScripts: boolean;
  readonly metaTitle: string;
  readonly metaAuthor: string;
  readonly metaSubject: string;
  readonly metaKeywords: string;
  readonly paperSize: PaperSize;
  readonly orientation: PageOrientation;
  readonly marginMm: number;
  readonly exportImageFormat: 'image/png' | 'image/jpeg';
  readonly exportImageDpi: 72 | 150 | 300;
  readonly exportImagesAsZip: boolean;
  readonly userPassword: string;
  readonly ownerPassword: string;
  readonly unlockPassword: string;
  readonly permissions: PdfPermissions;
  readonly watermarkText: string;
  readonly watermarkPosition: WatermarkPosition;
  readonly watermarkOpacity: number;
  readonly watermarkFontSize: number;
  readonly enablePageNumbers: boolean;
  readonly pageNumberFormat: PageNumberFormat;
  readonly pageNumberTemplate: string;
  readonly arabicFontName: string | null;
  readonly batchInputDir: string;
  readonly batchOutputDir: string;
  readonly batchRecursive: boolean;
  readonly batchOperationKind: 'compress' | 'flatten' | 'wipe-metadata';
}

export interface ToolPanelProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly options: ToolOptionsState;
  readonly onChange: <K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => void;
  readonly onSelectArabicFont: (file: File) => void;
  readonly onWipeMetadata: () => void;
  readonly onRunDesktopBatch: () => void;
  readonly desktopBatchProgress: DesktopBatchProgress | null;
  readonly pages: readonly PageReference[];
  readonly thumbnailCache: ThumbnailLruCache;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onReorderPages: (from: number, to: number) => void;
  readonly onRotatePage: (index: number) => void;
  readonly onDeletePage: (index: number) => void;
  readonly busy: boolean;
  readonly hasDocs: boolean;
}

export function ToolPanel({
  activeTool,
  options,
  onChange,
  onSelectArabicFont,
  onWipeMetadata,
  onRunDesktopBatch,
  desktopBatchProgress,
  pages,
  thumbnailCache,
  renderThumbnail,
  onReorderPages,
  onRotatePage,
  onDeletePage,
  busy,
  hasDocs,
}: ToolPanelProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const isDesktop = isTauriDesktopRuntime();

  const handleFontFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) onSelectArabicFont(file);
    e.target.value = '';
  };

  if (activeTool === 'merge' || activeTool === 'organize') {
    return (
      <div className="tool-panel">
        {activeTool === 'merge' && (
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={options.preserveOutline}
              onChange={(e) => {
                onChange('preserveOutline', e.target.checked);
              }}
            />
            <span>
              {isAr
                ? 'بناء فهرس تنقل (Bookmarks/Outlines) تلقائياً لكل ملف مدمج'
                : 'Generate bookmark outline for each merged file'}
            </span>
          </label>
        )}

        {pages.length > 0 && (
          <div className="grid-section">
            <p className="field-hint">
              {isAr
                ? 'اسحب الصفحات لإعادة ترتيبها (أو Alt + الأسهم)، واستخدم ↻ للتدوير و× للحذف.'
                : 'Drag pages to reorder (or Alt + Arrow keys). Use ↻ to rotate and × to remove.'}
            </p>
            <VirtualizedThumbnailGrid
              pages={pages}
              cache={thumbnailCache}
              renderThumbnail={renderThumbnail}
              onReorderPages={onReorderPages}
              onRotatePage={onRotatePage}
              onDeletePage={onDeletePage}
            />
          </div>
        )}
      </div>
    );
  }

  if (activeTool === 'split') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'نمط التقسيم' : 'Split Mode'}</span>
            <select
              className="select-input"
              value={options.splitKind}
              onChange={(e) => {
                onChange('splitKind', e.target.value as SplitMode['kind']);
              }}
            >
              <option value="ranges">{isAr ? 'نطاقات مخصصة (1-3, 7, 10-end)' : 'Custom Ranges'}</option>
              <option value="every-n">{isAr ? 'تقسيم دوري كل N صفحة' : 'Every N Pages'}</option>
              <option value="extract-all">{isAr ? 'فصل كل صفحة في ملف مستقل' : 'Extract All Pages'}</option>
            </select>
          </label>

          {options.splitKind === 'ranges' && (
            <label className="field">
              <span>{isAr ? 'النطاقات' : 'Range Expression'}</span>
              <input
                type="text"
                className="text-input"
                dir="ltr"
                value={options.splitRangeExpr}
                onChange={(e) => {
                  onChange('splitRangeExpr', e.target.value);
                }}
                placeholder="1-3, 7, 10-end"
              />
            </label>
          )}

          {options.splitKind === 'every-n' && (
            <label className="field">
              <span>{isAr ? 'عدد الصفحات في كل جزء' : 'Pages per Chunk'}</span>
              <input
                type="number"
                min={1}
                className="text-input"
                value={options.splitInterval}
                onChange={(e) => {
                  onChange('splitInterval', Math.max(1, Number(e.target.value) || 1));
                }}
              />
            </label>
          )}
        </div>

        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.splitAsZip}
            onChange={(e) => {
              onChange('splitAsZip', e.target.checked);
            }}
          />
          <span>
            {isAr ? 'تجميع الملفات الناتجة في أرشيف ZIP عبر fflate' : 'Bundle multiple outputs as ZIP'}
          </span>
        </label>
      </div>
    );
  }

  if (activeTool === 'compress') {
    const presets: readonly { readonly id: CompressionPreset; readonly label: string }[] = [
      { id: 'web', label: dict.compression.webPreset },
      { id: 'balanced', label: dict.compression.balancedPreset },
      { id: 'print', label: dict.compression.printPreset },
    ];
    return (
      <div className="tool-panel">
        <div className="preset-cards" role="radiogroup" aria-label="Compression level">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={options.compressionPreset === p.id}
              className={
                options.compressionPreset === p.id
                  ? 'preset-card preset-card--selected'
                  : 'preset-card'
              }
              onClick={() => {
                onChange('compressionPreset', p.id);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <p className="field-hint">
          {isAr
            ? 'يعيد ضغط الصور النقطية عالية الدقة مع إبقاء النصوص المتجهة قابلة للبحث، ويحتفظ بالأصل تلقائياً إذا لم يتحقق توفير حقيقي.'
            : 'Downsamples high-res raster images while preserving searchable vector text, keeping the original if no real gain is achieved.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'flatten') {
    return (
      <div className="tool-panel">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.flattenForms}
            onChange={(e) => {
              onChange('flattenForms', e.target.checked);
            }}
          />
          <span>{isAr ? 'تسطيح حقول النماذج التفاعلية (AcroForm)' : 'Flatten interactive form fields'}</span>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.flattenAnnotations}
            onChange={(e) => {
              onChange('flattenAnnotations', e.target.checked);
            }}
          />
          <span>{isAr ? 'دمج التعليقات والتظليلات داخل الصفحة' : 'Bake annotations into page content'}</span>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.removeScripts}
            onChange={(e) => {
              onChange('removeScripts', e.target.checked);
            }}
          />
          <span>
            {isAr
              ? 'تعقيم أمني: حذف جميع السكريبتات المضمّنة (/JS, /JavaScript, /OpenAction, /AA)'
              : 'Security Sanitize: strip embedded scripts (/JS, /JavaScript, /OpenAction, /AA)'}
          </span>
        </label>
      </div>
    );
  }

  if (activeTool === 'metadata') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'العنوان (Title)' : 'Title'}</span>
            <input
              type="text"
              className="text-input"
              value={options.metaTitle}
              onChange={(e) => {
                onChange('metaTitle', e.target.value);
              }}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'المؤلف (Author)' : 'Author'}</span>
            <input
              type="text"
              className="text-input"
              value={options.metaAuthor}
              onChange={(e) => {
                onChange('metaAuthor', e.target.value);
              }}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'الموضوع (Subject)' : 'Subject'}</span>
            <input
              type="text"
              className="text-input"
              value={options.metaSubject}
              onChange={(e) => {
                onChange('metaSubject', e.target.value);
              }}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'الكلمات المفتاحية (مفصولة بفاصلة)' : 'Keywords (comma-separated)'}</span>
            <input
              type="text"
              className="text-input"
              value={options.metaKeywords}
              onChange={(e) => {
                onChange('metaKeywords', e.target.value);
              }}
            />
          </label>
        </div>

        <button
          type="button"
          className="btn btn--danger-outline"
          disabled={!hasDocs || busy}
          onClick={onWipeMetadata}
        >
          🧹 {dict.actions.wipeMetadataForPrivacy}
        </button>
      </div>
    );
  }

  if (activeTool === 'images-to-pdf') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'حجم الورق' : 'Paper Size'}</span>
          <select
            className="select-input"
            value={options.paperSize}
            onChange={(e) => {
              onChange('paperSize', e.target.value as PaperSize);
            }}
          >
            <option value="A4">A4 (210 × 297 mm)</option>
            <option value="LETTER">Letter (8.5 × 11 in)</option>
            <option value="FIT">{isAr ? 'مطابق لأبعاد الصورة' : 'Fit to Image'}</option>
          </select>
        </label>

        <label className="field">
          <span>{isAr ? 'الاتجاه' : 'Orientation'}</span>
          <select
            className="select-input"
            value={options.orientation}
            onChange={(e) => {
              onChange('orientation', e.target.value as PageOrientation);
            }}
          >
            <option value="auto">{isAr ? 'تلقائي حسب الصورة' : 'Auto'}</option>
            <option value="portrait">{isAr ? 'عمودي (Portrait)' : 'Portrait'}</option>
            <option value="landscape">{isAr ? 'أفقي (Landscape)' : 'Landscape'}</option>
          </select>
        </label>

        <label className="field">
          <span>{isAr ? 'الهامش (ملم)' : 'Margin (mm)'}</span>
          <input
            type="number"
            min={0}
            max={40}
            className="text-input"
            value={options.marginMm}
            onChange={(e) => {
              onChange('marginMm', Math.max(0, Number(e.target.value) || 0));
            }}
          />
        </label>
      </div>
    );
  }

  if (activeTool === 'pdf-to-images') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'صيغة الصورة' : 'Image Format'}</span>
            <select
              className="select-input"
              value={options.exportImageFormat}
              onChange={(e) => {
                onChange('exportImageFormat', e.target.value as 'image/png' | 'image/jpeg');
              }}
            >
              <option value="image/png">PNG (Lossless)</option>
              <option value="image/jpeg">JPEG (Compact)</option>
            </select>
          </label>
          <label className="field">
            <span>{isAr ? 'الدقة (DPI)' : 'Resolution (DPI)'}</span>
            <select
              className="select-input"
              value={options.exportImageDpi}
              onChange={(e) => {
                onChange('exportImageDpi', Number(e.target.value) as 72 | 150 | 300);
              }}
            >
              <option value={72}>72 DPI (Preview)</option>
              <option value={150}>150 DPI (Standard)</option>
              <option value={300}>300 DPI (Print)</option>
            </select>
          </label>
        </div>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.exportImagesAsZip}
            onChange={(e) => {
              onChange('exportImagesAsZip', e.target.checked);
            }}
          />
          <span>{isAr ? 'تصدير الصور كملف ZIP واحد' : 'Export pages as a single ZIP archive'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'encrypt') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'كلمة مرور فتح الملف (AES-256)' : 'User Open Password (AES-256)'}</span>
            <input
              type="password"
              className="text-input"
              autoComplete="new-password"
              value={options.userPassword}
              onChange={(e) => {
                onChange('userPassword', e.target.value);
              }}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'كلمة مرور المالك (اختياري)' : 'Owner Password (Optional)'}</span>
            <input
              type="password"
              className="text-input"
              autoComplete="new-password"
              value={options.ownerPassword}
              onChange={(e) => {
                onChange('ownerPassword', e.target.value);
              }}
            />
          </label>
        </div>

        <fieldset className="permissions-fieldset">
          <legend>{isAr ? 'صلاحيات المستند المشفّر' : 'Document Permissions'}</legend>
          {(
            [
              ['allowPrinting', isAr ? 'السماح بالطباعة' : 'Allow Printing'],
              ['allowCopying', isAr ? 'السماح بنسخ النص' : 'Allow Copying'],
              ['allowModifying', isAr ? 'السماح بالتعديل' : 'Allow Modifying'],
              ['allowAnnotations', isAr ? 'السماح بالتعليقات' : 'Allow Annotations'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="checkbox-label">
              <input
                type="checkbox"
                checked={options.permissions[key]}
                onChange={(e) => {
                  onChange('permissions', {
                    ...options.permissions,
                    [key]: e.target.checked,
                  });
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>
    );
  }

  if (activeTool === 'unlock') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'كلمة مرور الملف الحالية لفك القفل' : 'Current Password to Unlock'}</span>
          <input
            type="password"
            className="text-input"
            autoComplete="current-password"
            value={options.unlockPassword}
            onChange={(e) => {
              onChange('unlockPassword', e.target.value);
            }}
          />
        </label>
      </div>
    );
  }

  if (activeTool === 'watermark-and-number') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'نص العلامة المائية (يدعم العربي المشكّل)' : 'Watermark Text (Arabic/English)'}</span>
            <input
              type="text"
              className="text-input"
              value={options.watermarkText}
              onChange={(e) => {
                onChange('watermarkText', e.target.value);
              }}
              placeholder={isAr ? 'مثال: سِرّيٌّ لِلْغَايَة — نُسْخَةُ مُرَاجَعَة' : 'CONFIDENTIAL'}
            />
          </label>

          <label className="field">
            <span>{isAr ? 'موضع العلامة' : 'Position'}</span>
            <select
              className="select-input"
              value={options.watermarkPosition}
              onChange={(e) => {
                onChange('watermarkPosition', e.target.value as WatermarkPosition);
              }}
            >
              <option value="diagonal">{isAr ? 'قطري (45°)' : 'Diagonal (45°)'}</option>
              <option value="center">{isAr ? 'منتصف الصفحة' : 'Center'}</option>
              <option value="top-start">{isAr ? 'أعلى البداية' : 'Top Start'}</option>
              <option value="bottom-end">{isAr ? 'أسفل النهاية' : 'Bottom End'}</option>
            </select>
          </label>

          <label className="field">
            <span>{isAr ? 'الشفافية' : 'Opacity'} ({Math.round(options.watermarkOpacity * 100)}%)</span>
            <input
              type="range"
              min={0.05}
              max={0.8}
              step={0.05}
              value={options.watermarkOpacity}
              onChange={(e) => {
                onChange('watermarkOpacity', Number(e.target.value));
              }}
            />
          </label>

          <label className="field">
            <span>{isAr ? 'ملف الخط العربي المحلي (.ttf / .otf)' : 'Local Arabic Font (.ttf / .otf)'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFontFile} />
            {options.arabicFontName !== null && (
              <small className="text-safe">✓ {options.arabicFontName}</small>
            )}
          </label>
        </div>

        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={options.enablePageNumbers}
            onChange={(e) => {
              onChange('enablePageNumbers', e.target.checked);
            }}
          />
          <span>{isAr ? 'إضافة ترقيم تلقائي للصفحات' : 'Add automatic page numbering'}</span>
        </label>

        {options.enablePageNumbers && (
          <div className="form-grid">
            <label className="field">
              <span>{isAr ? 'نظام الأرقام' : 'Digit Style'}</span>
              <select
                className="select-input"
                value={options.pageNumberFormat}
                onChange={(e) => {
                  onChange('pageNumberFormat', e.target.value as PageNumberFormat);
                }}
              >
                <option value="arabic-indic">١، ٢، ٣ (أرقام عربية هندية)</option>
                <option value="western">1, 2, 3 (Western Digits)</option>
              </select>
            </label>
            <label className="field">
              <span>{isAr ? 'قالب الترقيم' : 'Template'}</span>
              <input
                type="text"
                className="text-input"
                value={options.pageNumberTemplate}
                onChange={(e) => {
                  onChange('pageNumberTemplate', e.target.value);
                }}
              />
            </label>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tool-panel">
      {!isDesktop ? (
        <div className="alert-banner alert-banner--info">
          <div className="alert-content">
            <strong>{isAr ? 'وضع سطح المكتب (Tauri 2 Desktop Pro)' : 'Tauri 2 Desktop Pro Mode'}</strong>
            <p className="alert-body">
              {isAr
                ? 'أنت تعمل الآن داخل المتصفح. لتشغيل المعالجة الدفعية لمئات الملفات داخل مجلدات القرص الصلب، شغّل نفس المستودع عبر Tauri 2 (`cargo tauri dev`).'
                : 'You are running in standard web mode. Launch this repository via Tauri 2 (`cargo tauri dev`) to enable native parallel folder batch processing.'}
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="form-grid">
            <label className="field">
              <span>{isAr ? 'مسار مجلد الإدخال' : 'Input Directory Path'}</span>
              <input
                type="text"
                dir="ltr"
                className="text-input"
                value={options.batchInputDir}
                onChange={(e) => {
                  onChange('batchInputDir', e.target.value);
                }}
                placeholder="/Users/you/Documents/pdfs"
              />
            </label>
            <label className="field">
              <span>{isAr ? 'مسار مجلد الإخراج' : 'Output Directory Path'}</span>
              <input
                type="text"
                dir="ltr"
                className="text-input"
                value={options.batchOutputDir}
                onChange={(e) => {
                  onChange('batchOutputDir', e.target.value);
                }}
                placeholder="/Users/you/Documents/pdfs-out"
              />
            </label>
            <label className="field">
              <span>{isAr ? 'العملية الدفعية' : 'Batch Action'}</span>
              <select
                className="select-input"
                value={options.batchOperationKind}
                onChange={(e) => {
                  onChange(
                    'batchOperationKind',
                    e.target.value as 'compress' | 'flatten' | 'wipe-metadata',
                  );
                }}
              >
                <option value="compress">{isAr ? 'ضغط متوازن (150 DPI)' : 'Balanced Compress'}</option>
                <option value="flatten">{isAr ? 'تسطيح وتعقيم السكريبتات' : 'Flatten & Sanitize'}</option>
                <option value="wipe-metadata">{isAr ? 'مسح البيانات الوصفية' : 'Wipe Metadata'}</option>
              </select>
            </label>
          </div>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={options.batchRecursive}
              onChange={(e) => {
                onChange('batchRecursive', e.target.checked);
              }}
            />
            <span>{isAr ? 'تضمين المجلدات الفرعية' : 'Include subdirectories recursively'}</span>
          </label>

          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || options.batchInputDir.trim() === '' || options.batchOutputDir.trim() === ''}
            onClick={onRunDesktopBatch}
          >
            {isAr ? 'بدء المعالجة الدفعية للمجلد' : 'Start Folder Batch Processing'}
          </button>

          {desktopBatchProgress !== null && (
            <p className="field-hint">
              {desktopBatchProgress.processedFiles} / {desktopBatchProgress.totalFiles}{' '}
              {isAr ? 'ملف — أخطاء:' : 'files — failed:'} {desktopBatchProgress.failedFiles.length}
            </p>
          )}
        </>
      )}
    </div>
  );
}
