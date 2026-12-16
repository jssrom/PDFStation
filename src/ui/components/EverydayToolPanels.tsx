import type { ChangeEvent } from 'react';
import type {
  CornerPlacement,
  FillItemKind,
  FormFillOverlayItem,
  QuickStampKind,
  ReceiptEntryInput,
} from '@core/types.everyday';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { InteractivePageCanvas } from './InteractivePageCanvas';

export interface EverydayOptionsState {
  // 6. ID Card
  readonly idRealCardScale: boolean;
  readonly idDrawCutGuides: boolean;
  readonly idFrontName: string | null;
  readonly idBackName: string | null;
  // 7. Type & Fill
  readonly fillItems: readonly FormFillOverlayItem[];
  // 8. Quick Stamp
  readonly stampKind: QuickStampKind;
  readonly stampCustomLabel: string;
  readonly stampPlacement: CornerPlacement;
  readonly stampAllPages: boolean;
  readonly stampTargetPage: number;
  readonly stampScale: number;
  // 9. Receipts Binder
  readonly receiptsSummaryCover: boolean;
  // 10. Offline QR
  readonly qrPayload: string;
  readonly qrCaption: string;
  readonly qrPlacement: Exclude<CornerPlacement, 'center'>;
  readonly qrSizeMm: number;
  readonly qrPageNumber: number; // 0 = all
  // 12. Replace Single Page
  readonly replaceTargetPage: number;
  readonly replaceSourcePage: number;
  // 14. Grayscale
  readonly grayscaleDpi: 110 | 150 | 200;
  // 15. Booklet Maker
  readonly bookletRtlBinding: boolean;
}

export interface EverydayToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly everyday: EverydayOptionsState;
  readonly onChange: <K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => void;
  readonly onSelectIdFront: (file: File) => void;
  readonly onSelectIdBack: (file: File) => void;
  readonly receipts: readonly ReceiptEntryInput[];
  readonly onAddReceiptFiles: (files: readonly File[]) => void;
  readonly onUpdateReceiptMeta: (id: string, field: 'storeName' | 'purchaseDate' | 'amountText', value: string) => void;
  readonly onRemoveReceipt: (id: string) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly totalDocsCount: number;
  readonly activeDocKey: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
}

export function EverydayToolPanels({
  activeTool,
  everyday,
  onChange,
  onSelectIdFront,
  onSelectIdBack,
  receipts,
  onAddReceiptFiles,
  onUpdateReceiptMeta,
  onRemoveReceipt,
  arabicFontName,
  onSelectArabicFont,
  totalDocsCount,
  activeDocKey,
  loadActivePdfBuffer,
}: EverydayToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const handleFont = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    if (f !== undefined) onSelectArabicFont(f);
    e.target.value = '';
  };

  if (activeTool === 'id-card-merge') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'صورة الوجه الأمامي للبطاقة' : 'Front Side Photo'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined) onSelectIdFront(f);
              e.target.value = '';
            }} />
            {everyday.idFrontName !== null && <small className="text-safe">✓ {everyday.idFrontName}</small>}
          </label>

          <label className="field">
            <span>{isAr ? 'صورة الوجه الخلفي للبطاقة' : 'Back Side Photo'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined) onSelectIdBack(f);
              e.target.value = '';
            }} />
            {everyday.idBackName !== null && <small className="text-safe">✓ {everyday.idBackName}</small>}
          </label>
        </div>

        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.idRealCardScale} onChange={(e) => { onChange('idRealCardScale', e.target.checked); }} />
          <span>{isAr ? 'الحجم الحقيقي القياسي للبطاقة (85.6 × 54 ملم — ISO ID-1)' : 'Real physical ID card dimensions (85.6 × 54 mm ISO ID-1)'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.idDrawCutGuides} onChange={(e) => { onChange('idDrawCutGuides', e.target.checked); }} />
          <span>{isAr ? 'إضافة إطار قص متقطع خفيف حول البطاقة' : 'Draw subtle dashed cut guides'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'type-and-fill') {
    const addItem = (kind: FillItemKind): void => {
      onChange('fillItems', [
        ...everyday.fillItems,
        {
          id: `fill-${String(Date.now())}`,
          pageNumber: 1,
          kind,
          text: kind === 'text' ? (isAr ? 'النص هنا' : 'Your text here') : '',
          xRatio: 0.25,
          yRatio: 0.3,
          fontSize: 13,
        },
      ]);
    };

    return (
      <div className="tool-panel">
        <InteractivePageCanvas
          mode="point"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          fillItems={everyday.fillItems}
          onPickPoint={(pageNumber, xRatio, yRatio) => {
            onChange('fillItems', [
              ...everyday.fillItems,
              {
                id: `fill-${String(Date.now())}`,
                pageNumber,
                kind: 'text',
                text: isAr ? 'النص هنا' : 'Text here',
                xRatio: Number(xRatio.toFixed(3)),
                yRatio: Number(yRatio.toFixed(3)),
                fontSize: 13,
              },
            ]);
          }}
        />
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={() => { addItem('text'); }}>+ {isAr ? 'إضافة نص' : 'Add Text'}</button>
          <button type="button" className="btn btn--sm" onClick={() => { addItem('checkmark'); }}>+ {isAr ? 'علامة صح (✓)' : 'Checkmark (✓)'}</button>
          <button type="button" className="btn btn--sm" onClick={() => { addItem('circle'); }}>+ {isAr ? 'دائرة (○)' : 'Circle (○)'}</button>
          <label className="btn btn--sm">
            <span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} style={{ display: 'none' }} />
          </label>
          {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
        </div>

        <ul className="doc-list">
          {everyday.fillItems.map((item, idx) => (
            <li key={item.id} className="doc-item">
              <span className="badge-pill">{item.kind}</span>
              {item.kind === 'text' && (
                <input
                  type="text"
                  className="text-input"
                  value={item.text}
                  onChange={(e) => {
                    onChange('fillItems', everyday.fillItems.map((it, i) => (i === idx ? { ...it, text: e.target.value } : it)));
                  }}
                />
              )}
              <label className="field" style={{ inlineSize: '72px' }}>
                <span>{isAr ? 'صفحة' : 'Pg'}</span>
                <input type="number" min={1} className="text-input" value={item.pageNumber} onChange={(e) => {
                  onChange('fillItems', everyday.fillItems.map((it, i) => (i === idx ? { ...it, pageNumber: Math.max(1, Number(e.target.value) || 1) } : it)));
                }} />
              </label>
              <label className="field" style={{ inlineSize: '72px' }}>
                <span>X %</span>
                <input type="number" min={0} max={100} className="text-input" value={Math.round(item.xRatio * 100)} onChange={(e) => {
                  onChange('fillItems', everyday.fillItems.map((it, i) => (i === idx ? { ...it, xRatio: Math.min(1, Math.max(0, (Number(e.target.value) || 0) / 100)) } : it)));
                }} />
              </label>
              <label className="field" style={{ inlineSize: '72px' }}>
                <span>Y %</span>
                <input type="number" min={0} max={100} className="text-input" value={Math.round(item.yRatio * 100)} onChange={(e) => {
                  onChange('fillItems', everyday.fillItems.map((it, i) => (i === idx ? { ...it, yRatio: Math.min(1, Math.max(0, (Number(e.target.value) || 0) / 100)) } : it)));
                }} />
              </label>
              <button type="button" className="icon-btn" onClick={() => { onChange('fillItems', everyday.fillItems.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (activeTool === 'quick-stamp') {
    const stamps: readonly { readonly id: QuickStampKind; readonly ar: string; readonly en: string }[] = [
      { id: 'true-copy', ar: 'نسخة طبق الأصل', en: 'TRUE COPY' },
      { id: 'paid', ar: 'مدفوع', en: 'PAID' },
      { id: 'approved', ar: 'معتمد', en: 'APPROVED' },
      { id: 'draft', ar: 'مسودة', en: 'DRAFT' },
      { id: 'urgent', ar: 'عاجل', en: 'URGENT' },
    ];
    return (
      <div className="tool-panel">
        <InteractivePageCanvas
          mode="point"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          fillItems={everyday.fillItems}
          onPickPoint={(pageNumber, xRatio, yRatio) => {
            onChange('fillItems', [
              ...everyday.fillItems,
              {
                id: `fill-${String(Date.now())}`,
                pageNumber,
                kind: 'text',
                text: isAr ? 'النص هنا' : 'Text here',
                xRatio: Number(xRatio.toFixed(3)),
                yRatio: Number(yRatio.toFixed(3)),
                fontSize: 13,
              },
            ]);
          }}
        />
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {stamps.map((s) => (
            <button
              key={s.id}
              type="button"
              className={everyday.stampKind === s.id ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
              onClick={() => { onChange('stampKind', s.id); }}
            >
              {isAr ? s.ar : s.en}
            </button>
          ))}
        </div>

        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'نص مخصص للختم (اختياري)' : 'Custom Label (Optional)'}</span>
            <input type="text" className="text-input" value={everyday.stampCustomLabel} onChange={(e) => { onChange('stampCustomLabel', e.target.value); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'موضع الختم' : 'Position'}</span>
            <select className="select-input" value={everyday.stampPlacement} onChange={(e) => { onChange('stampPlacement', e.target.value as CornerPlacement); }}>
              <option value="top-right">{isAr ? 'أعلى اليمين' : 'Top Right'}</option>
              <option value="top-left">{isAr ? 'أعلى اليسار' : 'Top Left'}</option>
              <option value="bottom-right">{isAr ? 'أسفل اليمين' : 'Bottom Right'}</option>
              <option value="bottom-left">{isAr ? 'أسفل اليسار' : 'Bottom Left'}</option>
              <option value="center">{isAr ? 'منتصف الصفحة' : 'Center'}</option>
            </select>
          </label>
          <label className="field">
            <span>{isAr ? 'حجم الختم' : 'Scale'} ({Math.round(everyday.stampScale * 100)}%)</span>
            <input type="range" min={0.7} max={1.6} step={0.1} value={everyday.stampScale} onChange={(e) => { onChange('stampScale', Number(e.target.value)); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'خط عربي (للختم العربي)' : 'Local Arabic Font'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} />
            {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
          </label>
        </div>

        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.stampAllPages} onChange={(e) => { onChange('stampAllPages', e.target.checked); }} />
          <span>{isAr ? 'تطبيق الختم على جميع الصفحات' : 'Apply stamp to all pages'}</span>
        </label>
        {!everyday.stampAllPages && (
          <label className="field" style={{ maxInlineSize: '180px' }}>
            <span>{isAr ? 'رقم الصفحة' : 'Target Page'}</span>
            <input type="number" min={1} className="text-input" value={everyday.stampTargetPage} onChange={(e) => { onChange('stampTargetPage', Math.max(1, Number(e.target.value) || 1)); }} />
          </label>
        )}
      </div>
    );
  }

  if (activeTool === 'receipts-binder') {
    return (
      <div className="tool-panel">
        <label className="btn">
          <span>🧾 {isAr ? 'إضافة صور الفواتير والإيصالات' : 'Add Receipt Photos'}</span>
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={(e) => {
            if (e.target.files !== null && e.target.files.length > 0) onAddReceiptFiles(Array.from(e.target.files));
            e.target.value = '';
          }} />
        </label>

        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.receiptsSummaryCover} onChange={(e) => { onChange('receiptsSummaryCover', e.target.checked); }} />
          <span>{isAr ? 'إضافة صفحة فهرس وملخص للمصاريف في البداية' : 'Add an Expenses Summary cover page'}</span>
        </label>
        <label className="field" style={{ maxInlineSize: '280px' }}>
          <span>{isAr ? 'خط عربي لأسماء المتاجر العربية (اختياري)' : 'Local Arabic Font for Arabic Stores (Optional)'}</span>
          <input type="file" accept=".ttf,.otf" onChange={handleFont} />
          {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
        </label>

        <ul className="doc-list">
          {receipts.map((r) => (
            <li key={r.id} className="doc-item">
              <div className="form-grid" style={{ flex: 1 }}>
                <input type="text" className="text-input" placeholder={isAr ? 'اسم المتجر' : 'Store Name'} value={r.storeName} onChange={(e) => { onUpdateReceiptMeta(r.id, 'storeName', e.target.value); }} />
                <input type="text" className="text-input" placeholder="YYYY-MM-DD" value={r.purchaseDate} onChange={(e) => { onUpdateReceiptMeta(r.id, 'purchaseDate', e.target.value); }} />
                <input type="text" className="text-input" placeholder={isAr ? 'المبلغ (مثال: 14.5 OMR)' : 'Amount (e.g. $24.50)'} value={r.amountText} onChange={(e) => { onUpdateReceiptMeta(r.id, 'amountText', e.target.value); }} />
              </div>
              <button type="button" className="icon-btn" onClick={() => { onRemoveReceipt(r.id); }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (activeTool === 'qr-stamper') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'محتوى رمز QR (رابط، هاتف، موقع)' : 'QR Payload (URL, Phone, Location)'}</span>
          <input type="text" dir="ltr" className="text-input" value={everyday.qrPayload} onChange={(e) => { onChange('qrPayload', e.target.value); }} placeholder="https://example.com" />
        </label>
        <label className="field">
          <span>{isAr ? 'وصف قصير أسفل الرمز (إنجليزي)' : 'Short Caption Under QR'}</span>
          <input type="text" className="text-input" value={everyday.qrCaption} onChange={(e) => { onChange('qrCaption', e.target.value); }} placeholder="Scan to verify" />
        </label>
        <label className="field">
          <span>{isAr ? 'الزاوية' : 'Corner'}</span>
          <select className="select-input" value={everyday.qrPlacement} onChange={(e) => { onChange('qrPlacement', e.target.value as Exclude<CornerPlacement, 'center'>); }}>
            <option value="bottom-right">{isAr ? 'أسفل اليمين' : 'Bottom Right'}</option>
            <option value="bottom-left">{isAr ? 'أسفل اليسار' : 'Bottom Left'}</option>
            <option value="top-right">{isAr ? 'أعلى اليمين' : 'Top Right'}</option>
            <option value="top-left">{isAr ? 'أعلى اليسار' : 'Top Left'}</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'الحجم (ملم)' : 'Size (mm)'}</span>
          <input type="number" min={18} max={65} className="text-input" value={everyday.qrSizeMm} onChange={(e) => { onChange('qrSizeMm', Math.max(18, Number(e.target.value) || 28)); }} />
        </label>
        <label className="field">
          <span>{isAr ? 'رقم الصفحة (0 = كل الصفحات)' : 'Page Number (0 = All)'}</span>
          <input type="number" min={0} className="text-input" value={everyday.qrPageNumber} onChange={(e) => { onChange('qrPageNumber', Math.max(0, Number(e.target.value) || 0)); }} />
        </label>
      </div>
    );
  }

  if (activeTool === 'replace-page') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {totalDocsCount < 2
            ? (isAr ? 'ارفع الملف الأساسي أولاً ثم الملف البديل ثانياً لاستبدال صفحة واحدة منه.' : 'Upload the main PDF first, then the replacement PDF second.')
            : (isAr ? '✓ تم تحميل الملفين — حدد رقم الصفحة المراد استبدالها:' : '✓ Both PDFs loaded — choose which page to replace:')}
        </p>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'رقم الصفحة التي ستُستبدل (في الملف 1)' : 'Page to Replace (in PDF #1)'}</span>
            <input type="number" min={1} className="text-input" value={everyday.replaceTargetPage} onChange={(e) => { onChange('replaceTargetPage', Math.max(1, Number(e.target.value) || 1)); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'رقم الصفحة البديلة (من الملف 2)' : 'Source Page (from PDF #2)'}</span>
            <input type="number" min={1} className="text-input" value={everyday.replaceSourcePage} onChange={(e) => { onChange('replaceSourcePage', Math.max(1, Number(e.target.value) || 1)); }} />
          </label>
        </div>
      </div>
    );
  }

  if (activeTool === 'reverse-pages') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يعكس ترتيب جميع صفحات الملف من الأخيرة إلى الأولى بضغطة واحدة (مثالي لرزم الأوراق الممسوحة بالمقلوب).'
            : 'Reverses all pages from last to first in one click — ideal for upside-down scanner batches.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'grayscale-pdf') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'دقة التحويل للأبيض والأسود (DPI)' : 'Grayscale Resolution (DPI)'}</span>
          <select className="select-input" value={everyday.grayscaleDpi} onChange={(e) => { onChange('grayscaleDpi', Number(e.target.value) as 110 | 150 | 200); }}>
            <option value={110}>110 DPI (Smallest)</option>
            <option value={150}>150 DPI (Recommended)</option>
            <option value={200}>200 DPI (High Quality)</option>
          </select>
        </label>
      </div>
    );
  }

  if (activeTool === 'booklet-maker') {
    return (
      <div className="tool-panel">
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.bookletRtlBinding} onChange={(e) => { onChange('bookletRtlBinding', e.target.checked); }} />
          <span>{isAr ? 'تجليد عربي من اليمين إلى اليسار (RTL Booklet)' : 'Arabic Right-to-Left Fold Binding (RTL)'}</span>
        </label>
        <p className="field-hint">
          {isAr
            ? 'يرتّب الصفحات تلقائياً على أوراق A4 أفقية للطباعة على الوجهين (Flip on Short Edge) ثم الطيّ من المنتصف ككتيّب.'
            : 'Imposes pages onto landscape A4 sheets for double-sided printing (flip on short edge) and center folding.'}
        </p>
      </div>
    );
  }

  // strip-hyperlinks
  return (
    <div className="tool-panel">
      <p className="field-hint">
        {isAr
          ? 'يحذف جميع الروابط القابلة للنقر وروابط التتبع (/Link /URI) من كافة الصفحات مع بقاء النص سليماً.'
          : 'Strips all clickable /Link annotations and tracking URLs while keeping text untouched.'}
      </p>
    </div>
  );
}
