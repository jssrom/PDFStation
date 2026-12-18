import { useState, type ChangeEvent } from 'react';
import type {
  CornerPlacement,
  FillItemKind,
  FormFillOverlayItem,
  QuickStampKind,
  ReceiptEntryInput,
  AcroFormFieldValue,
  ApprovedSignaturePlacement,
  AttachmentUploadItem,
  PacketChecklistSlot,
  ErrandPresetKind,
  OfficialLetterKind,
  PassportPhotoSizeKind,
  TypoFontFamily,
  TypoPatchItem,
} from '@core/types.everyday';
import { addSavedFormLayout, deleteSavedFormLayout, loadSavedFormLayouts, type SavedFormLayout } from '@core/utils/formLayoutStore';
import type { DocumentId } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { AcroFormFillerPanel } from './AcroFormFillerPanel';
import { PhonePhotoRescuePanel } from './PhonePhotoRescuePanel';
import { auditFamilyPacketsForDuplicates, type FamilyMemberPacketSpec, type FamilyPacketAuditResult } from '@core/utils/familyPacketAudit';
import {
  buildEmptyPacketTemplate,
  computePacketRenewalDiff,
  deletePacketTemplate,
  instantiateTemplateAsEmptySlots,
  loadSavedPacketTemplates,
  savePacketTemplate,
  type SavedPacketTemplate,
} from '@core/utils/packetTemplateStore';
import { useI18n } from '@i18n/I18nProvider';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { PrintSheetDiagram } from './PrintSheetDiagram';
import { SegmentedControl } from './SegmentedControl';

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
  readonly stampSealStyle: 'classic-box' | 'gulf-round-seal';
  readonly stampCustomXRatio: number | null;
  readonly stampCustomYRatio: number | null;
  // 9. Receipts Binder
  readonly receiptsSummaryCover: boolean;
  readonly receiptsExportCsv: boolean;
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
  // Normal User Stage 5 options
  readonly splitMaxSizeMb: number;
  readonly typoPatches: readonly TypoPatchItem[];
  readonly typoDefaultFontFamily: TypoFontFamily;
  readonly typoDefaultFontSize: number;
  // 15. Booklet Maker
  readonly bookletRtlBinding: boolean;
  readonly bookletCreepMm: number;
  readonly bookletLowInkProof: boolean;
  // Stage 5 Normal User Errands Suite
  readonly officeFileName: string | null;
  readonly errandPreset: ErrandPresetKind;
  readonly passportPhotoSize: PassportPhotoSizeKind;
  readonly passportCopiesCount: number;
  readonly passportCutGuides: boolean;
  readonly passportPhotoName: string | null;
  readonly letterKind: OfficialLetterKind;
  readonly letterLanguage: 'ar' | 'en';
  readonly letterRecipient: string;
  readonly letterOrganization: string;
  readonly letterSenderName: string;
  readonly letterSenderId: string;
  readonly letterSenderTitle: string;
  readonly letterDetails: string;
  readonly letterIncludeStamp: boolean;
  readonly photoOcrLanguage: 'ara+eng' | 'ara' | 'eng';
  readonly photoOcrAllowDownload: boolean;
  readonly photoOcrFileName: string | null;
  readonly attachmentsMode: 'extract' | 'attach';
  // v5 Stage 3 Everyday Users Pro Suite
  readonly packetTitle: string;
  readonly packetSlots: readonly PacketChecklistSlot[];
  readonly packetAddBookmarks: boolean;
  readonly dupMode: 'report-only' | 'remove-duplicates';
  readonly dupThreshold: number;
  readonly bookmarksIncludeFrontMatter: boolean;
  readonly acroFormValues: readonly AcroFormFieldValue[];
  readonly acroFormExportMode: 'editable' | 'flattened' | 'both-zip';
  readonly smartSigMode: 'detect-only' | 'stamp-approved';
  readonly smartSigPlacements: readonly ApprovedSignaturePlacement[];
  readonly smartSigIncludeDate: boolean;
  readonly smartSigWidthPt: number;
}

export interface EverydayToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly everyday: EverydayOptionsState;
  readonly onChange: <K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => void;
  readonly onSelectIdFront: (file: File) => void;
  readonly onSelectIdBack: (file: File) => void;
  readonly receipts: readonly ReceiptEntryInput[];
  readonly onAddReceiptFiles: (files: readonly File[]) => void;
  readonly onUpdateReceiptMeta: (id: string, field: 'storeName' | 'purchaseDate' | 'amountText' | 'taxText', value: string) => void;
  readonly onRemoveReceipt: (id: string) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly totalDocsCount: number;
  readonly activeDocKey: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly onSelectOfficeFile?: (file: File) => void;
  readonly onSelectPassportPhoto?: (file: File) => void;
  readonly onSelectPhotoForOcr?: (file: File) => void;
  readonly attachmentUploads?: readonly AttachmentUploadItem[];
  readonly onAddAttachments?: (files: readonly File[]) => void;
  readonly onRemoveAttachment?: (fileName: string) => void;
  readonly hasSavedSignature?: boolean;
  readonly loadedDocsMeta?: readonly { readonly id: string; readonly fileName: string }[];
  readonly hasRescuedPhoto?: boolean;
  readonly onRectifiedPhotoReady?: (buf: ArrayBuffer, fileName: string) => void;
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
  onSelectOfficeFile,
  onSelectPassportPhoto,
  onSelectPhotoForOcr,
  attachmentUploads = [],
  onAddAttachments,
  onRemoveAttachment,
  hasSavedSignature = false,
  loadedDocsMeta = [],
  hasRescuedPhoto = false,
  onRectifiedPhotoReady,
}: EverydayToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [savedLayouts, setSavedLayouts] = useState<readonly SavedFormLayout[]>(loadSavedFormLayouts);
  const [layoutNameInput, setLayoutNameInput] = useState('');
  const [savedPacketTemplates, setSavedPacketTemplates] = useState<readonly SavedPacketTemplate[]>(loadSavedPacketTemplates);
  const [packetTemplateName, setPacketTemplateName] = useState('');
  const [renewalBaselineSlots, setRenewalBaselineSlots] = useState<readonly PacketChecklistSlot[] | null>(null);
  const [familyMembers, setFamilyMembers] = useState<readonly FamilyMemberPacketSpec[]>([
    { memberId: 'fam-1', memberName: 'Member 1', nationalOrCivilId: '', docIds: [] },
    { memberId: 'fam-2', memberName: 'Member 2', nationalOrCivilId: '', docIds: [] },
  ]);
  const [familyAudit, setFamilyAudit] = useState<FamilyPacketAuditResult | null>(null);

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
              <span className="badge-pill">{item.kind === 'text' ? (isAr ? 'نص' : 'Text') : item.kind === 'checkmark' ? (isAr ? 'صح ✓' : 'Check ✓') : (isAr ? 'دائرة ○' : 'Circle ○')}</span>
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

        <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
          <input
            type="text"
            className="text-input"
            style={{ maxInlineSize: '230px' }}
            value={layoutNameInput}
            onChange={(e) => { setLayoutNameInput(e.target.value); }}
            placeholder={isAr ? 'اسم القالب (مثال: نموذج إجازة شهري)' : 'Layout name (e.g. Monthly Form)'}
          />
          <button
            type="button"
            className="btn btn--sm"
            disabled={layoutNameInput.trim().length === 0 || everyday.fillItems.length === 0}
            onClick={() => {
              const next = addSavedFormLayout(savedLayouts, layoutNameInput, everyday.fillItems);
              setSavedLayouts(next);
              setLayoutNameInput('');
            }}
          >
            💾 {isAr ? 'حفظ المواضع كقالب متكرر' : 'Save Positions as Layout'}
          </button>
        </div>

        {savedLayouts.length > 0 && (
          <div className="chips-scroll-row" style={{ marginBlockStart: '0.45rem' }}>
            <span className="meta-chip">{isAr ? 'قوالب محفوظة:' : 'Saved layouts:'}</span>
            {savedLayouts.map((lay) => (
              <span key={lay.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                <button
                  type="button"
                  className="chip-pill"
                  onClick={() => {
                    onChange('fillItems', lay.items.map((it, idx) => ({ ...it, id: `loaded-${String(Date.now())}-${String(idx)}` })));
                  }}
                >
                  📋 {lay.name} ({String(lay.items.length)})
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Delete saved layout"
                  onClick={() => { setSavedLayouts(deleteSavedFormLayout(savedLayouts, lay.id)); }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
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
    const stampPreviewPin: readonly FormFillOverlayItem[] =
      everyday.stampCustomXRatio !== null && everyday.stampCustomYRatio !== null
        ? [
            {
              id: 'stamp-pin',
              pageNumber: everyday.stampTargetPage,
              kind: 'text',
              text: everyday.stampCustomLabel.trim() || everyday.stampKind.toUpperCase(),
              xRatio: everyday.stampCustomXRatio,
              yRatio: everyday.stampCustomYRatio,
              fontSize: 12,
            },
          ]
        : [];
    return (
      <div className="tool-panel">
        <InteractivePageCanvas
          mode="point"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          fillItems={stampPreviewPin}
          onPickPoint={(pageNumber, xRatio, yRatio) => {
            onChange('stampTargetPage', pageNumber);
            onChange('stampCustomXRatio', Number(xRatio.toFixed(3)));
            onChange('stampCustomYRatio', Number(yRatio.toFixed(3)));
          }}
        />
        {everyday.stampCustomXRatio !== null && everyday.stampCustomYRatio !== null && (
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className="field-hint">
              {isAr
                ? `موضع مخصص للختم: (${String(Math.round(everyday.stampCustomXRatio * 100))}%, ${String(Math.round(everyday.stampCustomYRatio * 100))}%)`
                : `Custom stamp position: (${String(Math.round(everyday.stampCustomXRatio * 100))}%, ${String(Math.round(everyday.stampCustomYRatio * 100))}%)`}
            </span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                onChange('stampCustomXRatio', null);
                onChange('stampCustomYRatio', null);
              }}
            >
              {isAr ? 'إعادة للزاوية الافتراضية' : 'Reset to Corner Preset'}
            </button>
          </div>
        )}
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
            <span>{isAr ? 'شكل الختم' : 'Seal Style'}</span>
            <select className="select-input" value={everyday.stampSealStyle} onChange={(e) => { onChange('stampSealStyle', e.target.value as 'classic-box' | 'gulf-round-seal'); }}>
              <option value="gulf-round-seal">{isAr ? 'ختم دائري رسمي بالتاريخ' : 'Official Round Seal + Date'}</option>
              <option value="classic-box">{isAr ? 'ختم مستطيل مائل' : 'Classic Tilted Box'}</option>
            </select>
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
          <span>{isAr ? 'إضافة صفحة فهرس وملخص للمصاريف وحساب المجموع لكل عملة' : 'Add Expenses Summary cover with totals per currency'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.receiptsExportCsv} onChange={(e) => { onChange('receiptsExportCsv', e.target.checked); }} />
          <span>{isAr ? 'تصدير جدول المصاريف إلى Excel (CSV) بجانب ملف PDF' : 'Also export expenses spreadsheet (CSV) alongside the PDF'}</span>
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
            <option value={110}>{isAr ? '110 DPI (أصغر حجم)' : '110 DPI (Smallest)'}</option>
            <option value={150}>{isAr ? '150 DPI (موصى به)' : '150 DPI (Recommended)'}</option>
            <option value={200}>{isAr ? '200 DPI (دقة عالية)' : '200 DPI (High Quality)'}</option>
          </select>
        </label>
      </div>
    );
  }

  if (activeTool === 'booklet-maker') {
    return (
      <div className="tool-panel">
        <PrintSheetDiagram
          widthMm={297}
          heightMm={210}
          marginMm={6}
          bindingEdge={everyday.bookletRtlBinding ? 'right' : 'left'}
          label={isAr ? 'كتيّب A4 أفقي (مطبوع على الوجهين)' : 'Landscape A4 Saddle-Stitch Sheet'}
        />
        <div className="alert-banner alert-banner--info" role="note">
          <span>
            🖨 {isAr
              ? 'إعدادات الطباعة الصحيحة للكتيّب: اختر طباعة على الوجهين (Two-Sided) مع قلب الورقة على الحافة القصيرة (Flip on Short Edge) ثم اطوِ الأوراق من المنتصف.'
              : 'Exact Print Settings: Select Two-Sided printing + Flip on Short Edge, then fold the stack down the center guide.'}
          </span>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.bookletRtlBinding} onChange={(e) => { onChange('bookletRtlBinding', e.target.checked); }} />
          <span>{isAr ? 'تجليد عربي من اليمين إلى اليسار (RTL Booklet)' : 'Arabic Right-to-Left Fold Binding (RTL)'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.bookletLowInkProof} onChange={(e) => { onChange('bookletLowInkProof', e.target.checked); }} />
          <span>{isAr ? 'تصدير بروفة فرض مرقّمة منخفضة الحبر لاختبار الطيّ قبل الطباعة' : 'Export numbered low-ink imposition proof to test folding before press'}</span>
        </label>
        <label className="field" style={{ maxInlineSize: '360px' }}>
          <span>
            {isAr
              ? `تعويض زحف الورق — Creep (${String(everyday.bookletCreepMm)} مم/ورقة)`
              : `Booklet creep compensation (${String(everyday.bookletCreepMm)} mm/sheet)`}
          </span>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.1}
            value={everyday.bookletCreepMm}
            onChange={(e) => { onChange('bookletCreepMm', Number(e.target.value) || 0); }}
          />
          <small className="field-hint" style={{ margin: 0 }}>
            {isAr
              ? 'يزيح الصفحات الداخلية قليلاً نحو الكعب للحفاظ على تساوي الهوامش بعد طيّ وقصّ الكتيّبات السميكة.'
              : 'Shifts inner folded sheets slightly toward the spine so outer margins stay even after trimming thick booklets.'}
          </small>
        </label>
        <p className="field-hint">
          {isAr
            ? 'يرتّب الصفحات تلقائياً على أوراق A4 أفقية للطباعة على الوجهين (Flip on Short Edge) ثم الطيّ من المنتصف ككتيّب.'
            : 'Imposes pages onto landscape A4 sheets for double-sided printing (flip on short edge) and center folding.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'split-by-size') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'الحد الأقصى لكل جزء (ميجابايت)' : 'Max Size per Part (MB)'}</span>
            <input
              type="number"
              min={0.5}
              max={100}
              step={0.5}
              className="text-input"
              value={everyday.splitMaxSizeMb}
              onChange={(e) => { onChange('splitMaxSizeMb', Math.max(0.5, Number(e.target.value) || 10)); }}
            />
          </label>
        </div>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {[2, 5, 10, 20].map((mb) => (
            <button
              key={mb}
              type="button"
              className={everyday.splitMaxSizeMb === mb ? 'chip-pill chip-pill--active' : 'chip-pill'}
              onClick={() => { onChange('splitMaxSizeMb', mb); }}
            >
              {String(mb)} MB
            </button>
          ))}
        </div>
        <p className="field-hint">
          {isAr
            ? 'سيحمل كل ملف ناتج نطاق صفحاته في اسمه (مثال: file_pages_1-8.pdf).'
            : 'Each exported part keeps its exact page range in its filename (e.g. file_pages_1-8.pdf).'}
        </p>
      </div>
    );
  }

  if (activeTool === 'repair-pdf') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يعيد بناء جدول الفهرس (Cross-Reference Table) وتنظيف الكائنات التالفة في ملفات PDF التي لا تفتح في القارئات العادية.'
            : 'Rebuilds damaged cross-reference (xref) tables and cleans broken PDF object streams locally via MuPDF.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'auto-straighten') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يفحص اتجاه النص في كل صفحة ويدوّر الصفحات الجانبية (90°/270°) أو المقلوبة (180°) وحدها تلقائياً مع الحفاظ على بقية الصفحات كما هي.'
            : 'Detects text baseline orientation on every page and automatically rotates only sideways (90°/270°) or upside-down (180°) pages upright.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'fix-typo') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          ℹ {isAr
            ? 'ملاحظة صريحة: هذه الأداة تغطي الكلمة القديمة بصرياً بمربع أبيض وتكتب النص الجديد فوقه، لكن النص القديم يبقى موجوداً في طبقة البحث. لإزالة النص السري نهائياً استخدم أداة الطمس الحقيقي.'
            : 'Honest limit: This covers the old typo visually with a white patch; the underlying text remains searchable. Use True Redaction to permanently remove sensitive text.'}
        </p>
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'نوع الخط المطابق' : 'Matching Font Style'}
            value={everyday.typoDefaultFontFamily}
            onChange={(val) => { onChange('typoDefaultFontFamily', val); }}
            options={[
              { value: 'sans', label: isAr ? 'حديث (Sans)' : 'Sans-Serif' },
              { value: 'serif', label: isAr ? 'تقليدي (Serif)' : 'Serif' },
              { value: 'mono', label: isAr ? 'ثابت (Mono)' : 'Monospace' },
            ]}
          />
          <label className="field">
            <span>{isAr ? 'حجم الخط الافتراضي (pt)' : 'Default Font Size (pt)'}</span>
            <input
              type="number"
              min={7}
              max={36}
              className="text-input"
              value={everyday.typoDefaultFontSize}
              onChange={(e) => { onChange('typoDefaultFontSize', Math.min(36, Math.max(7, Number(e.target.value) || 12))); }}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'خط عربي للتصحيح العربي (اختياري)' : 'Arabic Font for Arabic Typos (Optional)'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} />
            {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
          </label>
        </div>

        <InteractivePageCanvas
          mode="box"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          boxes={everyday.typoPatches.map((p) => ({
            pageIndex: p.pageNumber - 1,
            xRatio: p.xRatio,
            yRatio: p.yRatio,
            widthRatio: p.widthRatio,
            heightRatio: p.heightRatio,
          }))}
          onAddBox={(box) => {
            const nextPatch: TypoPatchItem = {
              id: `typo-${String(Date.now())}`,
              pageNumber: box.pageIndex + 1,
              xRatio: box.xRatio,
              yRatio: box.yRatio,
              widthRatio: box.widthRatio,
              heightRatio: box.heightRatio,
              replacementText: '',
              fontSize: everyday.typoDefaultFontSize,
              fontFamily: everyday.typoDefaultFontFamily,
            };
            onChange('typoPatches', [...everyday.typoPatches, nextPatch]);
          }}
        />

        {everyday.typoPatches.length > 0 && (
          <ul className="doc-list">
            {everyday.typoPatches.map((patch, idx) => (
              <li key={patch.id} className="doc-item" style={{ flexWrap: 'wrap' }}>
                <span className="badge-pill">{isAr ? `صفحة ${String(patch.pageNumber)}` : `Page ${String(patch.pageNumber)}`}</span>
                <input
                  type="text"
                  className="text-input"
                  style={{ flex: 1, minInlineSize: '180px' }}
                  value={patch.replacementText}
                  placeholder={isAr ? 'اكتب النص الصحيح البديل...' : 'Type replacement text...'}
                  onChange={(e) => {
                    onChange('typoPatches', everyday.typoPatches.map((p, i) => (i === idx ? { ...p, replacementText: e.target.value } : p)));
                  }}
                />
                <input
                  type="number"
                  min={7}
                  max={36}
                  className="text-input"
                  style={{ inlineSize: '72px' }}
                  value={patch.fontSize}
                  onChange={(e) => {
                    onChange('typoPatches', everyday.typoPatches.map((p, i) => (i === idx ? { ...p, fontSize: Math.min(36, Math.max(7, Number(e.target.value) || 12)) } : p)));
                  }}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Remove typo patch"
                  onClick={() => { onChange('typoPatches', everyday.typoPatches.filter((_, i) => i !== idx)); }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (activeTool === 'office-to-pdf') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'اختر ملف Word (.docx) أو Excel (.xlsx) أو PowerPoint (.pptx)' : 'Select Word (.docx), Excel (.xlsx), or PowerPoint (.pptx)'}</span>
          <input
            type="file"
            accept=".docx,.xlsx,.pptx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined && onSelectOfficeFile !== undefined) onSelectOfficeFile(f);
              e.target.value = '';
            }}
          />
          {everyday.officeFileName !== null && <small className="text-safe">✓ <bdi>{everyday.officeFileName}</bdi></small>}
        </label>
        <label className="field">
          <span>{isAr ? 'خط عربي للملفات العربية (اختياري)' : 'Arabic TTF/OTF Font for Arabic Office files (Optional)'}</span>
          <input type="file" accept=".ttf,.otf" onChange={handleFont} />
          {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
        </label>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يعمل محلياً 100% دون رفع ملفك — يحوّل النصوص والجداول والشرائح مباشرة داخل متصفحك.'
            : 'Runs 100% locally with zero uploads — extracts paragraphs, spreadsheet rows, and slides directly in your browser.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'errand-presets') {
    return (
      <div className="tool-panel">
        <SegmentedControl
          label={isAr ? 'اختر نوع المعاملة الجاهزة' : 'Choose your errand preset'}
          value={everyday.errandPreset}
          onChange={(val) => { onChange('errandPreset', val); }}
          options={[
            { value: 'visa-application', label: isAr ? 'طلب تأشيرة (A4 ≤ 2MB)' : 'Visa application (A4 ≤ 2MB)' },
            { value: 'ministry-portal', label: isAr ? 'بوابة وزارة (A4 + B&W ≤ 2MB)' : 'Ministry portal (A4 + B&W ≤ 2MB)' },
            { value: 'university-admission', label: isAr ? 'قبول جامعي (A4 ≤ 5MB)' : 'University admission (A4 ≤ 5MB)' },
          ]}
        />
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ينفّذ تلقائياً توحيد مقاس A4، تحويل للأبيض والأسود (للوزارات)، الضغط تحت الحد المطلوب، ومسح البيانات الوصفية بضغطة واحدة.'
            : 'Automatically runs A4 normalization, optional grayscale, target-size compression, and metadata wipe in one tap.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'passport-photo-sheet') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'اختر صورتك الشخصية (JPG / PNG / WebP)' : 'Select portrait photo (JPG / PNG / WebP)'}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined && onSelectPassportPhoto !== undefined) onSelectPassportPhoto(f);
              e.target.value = '';
            }}
          />
          {everyday.passportPhotoName !== null && <small className="text-safe">✓ <bdi>{everyday.passportPhotoName}</bdi></small>}
        </label>
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'مقاس صورة الجواز' : 'Passport photo size'}
            value={everyday.passportPhotoSize}
            onChange={(val) => { onChange('passportPhotoSize', val); }}
            options={[
              { value: '40x60mm', label: '4×6 cm (GCC)' },
              { value: '35x45mm', label: '3.5×4.5 cm (ICAO)' },
              { value: '51x51mm', label: '2×2 in (US)' },
            ]}
          />
          <label className="field">
            <span>{isAr ? 'عدد الصور (0 = ملء الورقة A4)' : 'Copies (0 = fill full A4 sheet)'}</span>
            <input type="number" min={0} max={24} className="text-input" value={everyday.passportCopiesCount} onChange={(e) => { onChange('passportCopiesCount', Math.max(0, Math.min(24, Number(e.target.value) || 0))); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.passportCutGuides} onChange={(e) => { onChange('passportCutGuides', e.target.checked); }} />
          <span>{isAr ? 'رسم خطوط قص متقطعة حول كل صورة' : 'Draw dashed cut guides around each photo'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'letter-templates') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'نوع الخطاب الرسمي' : 'Letter template'}
            value={everyday.letterKind}
            onChange={(val) => { onChange('letterKind', val); }}
            options={[
              { value: 'salary-certificate', label: isAr ? 'طلب شهادة راتب' : 'Salary certificate' },
              { value: 'leave-request', label: isAr ? 'طلب إجازة' : 'Leave request' },
              { value: 'no-objection', label: isAr ? 'عدم ممانعة (NOC)' : 'No-objection (NOC)' },
            ]}
          />
          <SegmentedControl
            label={isAr ? 'لغة الخطاب' : 'Letter language'}
            value={everyday.letterLanguage}
            onChange={(val) => { onChange('letterLanguage', val); }}
            options={[
              { value: 'ar' as const, label: 'العربية (RTL)' },
              { value: 'en' as const, label: 'English (LTR)' },
            ]}
          />
        </div>
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'الجهة / المؤسسة' : 'Organization'}</span><input type="text" className="text-input" value={everyday.letterOrganization} onChange={(e) => { onChange('letterOrganization', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'المستلم (مثال: مدير الموارد البشرية)' : 'Recipient (e.g. HR Manager)'}</span><input type="text" className="text-input" value={everyday.letterRecipient} onChange={(e) => { onChange('letterRecipient', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'اسم مقدم الطلب' : 'Your full name'}</span><input type="text" className="text-input" value={everyday.letterSenderName} onChange={(e) => { onChange('letterSenderName', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'الرقم الوظيفي / المدني' : 'Employee / Civil ID'}</span><input type="text" className="text-input" value={everyday.letterSenderId} onChange={(e) => { onChange('letterSenderId', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'المسمى الوظيفي' : 'Job title'}</span><input type="text" className="text-input" value={everyday.letterSenderTitle} onChange={(e) => { onChange('letterSenderTitle', e.target.value); }} /></label>
          <label className="field">
            <span>{isAr ? 'خط عربي للخطابات العربية (.ttf)' : 'Arabic font (.ttf / .otf)'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} />
            {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
          </label>
        </div>
        <label className="field">
          <span>{isAr ? 'تفاصيل إضافية (تواريخ الإجازة أو اسم الجهة المقدّم لها)' : 'Additional details (dates, bank/embassy name, notes)'}</span>
          <textarea className="text-input" rows={3} value={everyday.letterDetails} onChange={(e) => { onChange('letterDetails', e.target.value); }} />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.letterIncludeStamp} onChange={(e) => { onChange('letterIncludeStamp', e.target.checked); }} />
          <span>{isAr ? 'إضافة ختم رسمي دائري مع التاريخ' : 'Add round official stamp with date'}</span>
        </label>
        {hasSavedSignature && (
          <p className="field-hint text-safe" style={{ margin: 0 }}>
            ✓ {isAr ? 'سيتم إدراج توقيعك المحفوظ تلقائياً في أسفل الخطاب.' : 'Your saved handwritten signature will be stamped automatically.'}
          </p>
        )}
      </div>
    );
  }

  if (activeTool === 'photo-to-text') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'اختر صورة لاستخراج النص منها (JPG / PNG / WebP)' : 'Select photo to extract text from (JPG / PNG / WebP)'}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined && onSelectPhotoForOcr !== undefined) onSelectPhotoForOcr(f);
              e.target.value = '';
            }}
          />
          {everyday.photoOcrFileName !== null && <small className="text-safe">✓ <bdi>{everyday.photoOcrFileName}</bdi></small>}
        </label>
        <SegmentedControl
          label={isAr ? 'لغة النص داخل الصورة' : 'Text language in photo'}
          value={everyday.photoOcrLanguage}
          onChange={(val) => { onChange('photoOcrLanguage', val); }}
          options={[
            { value: 'ara+eng' as const, label: 'العربية + EN' },
            { value: 'ara' as const, label: 'العربية' },
            { value: 'eng' as const, label: 'English' },
          ]}
        />
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.photoOcrAllowDownload} onChange={(e) => { onChange('photoOcrAllowDownload', e.target.checked); }} />
          <span>
            {isAr
              ? 'السماح بتحميل حزمة اللغة محلياً لمرة واحدة لقراءة الصورة (تُحفظ للعمل دون اتصال بعدها)'
              : 'Allow one-time language pack download for local photo OCR (cached offline afterward)'}
          </span>
        </label>
      </div>
    );
  }

  if (activeTool === 'pdf-attachments') {
    return (
      <div className="tool-panel">
        <SegmentedControl
          label={isAr ? 'إجراء المرفقات' : 'Attachment action'}
          value={everyday.attachmentsMode}
          onChange={(val) => { onChange('attachmentsMode', val); }}
          options={[
            { value: 'extract' as const, label: isAr ? 'عرض واستخراج المرفقات (ZIP)' : 'List & extract attachments (ZIP)' },
            { value: 'attach' as const, label: isAr ? 'إرفاق ملفات داخل PDF' : 'Embed files inside PDF' },
          ]}
        />
        {everyday.attachmentsMode === 'attach' && (
          <>
            <label className="field">
              <span>{isAr ? 'اختر ملفات لإرفاقها (Excel، CSV، صور، نصوص...)' : 'Choose files to attach inside your PDF (Excel, CSV, images...)'}</span>
              <input
                type="file"
                multiple
                onChange={(e) => {
                  const files = e.target.files;
                  if (files !== null && files.length > 0 && onAddAttachments !== undefined) {
                    onAddAttachments(Array.from(files));
                  }
                  e.target.value = '';
                }}
              />
            </label>
            {attachmentUploads.length > 0 && (
              <ul className="doc-list">
                {attachmentUploads.map((att) => (
                  <li key={att.fileName} className="doc-item">
                    <span>📎 <bdi><strong>{att.fileName}</strong></bdi> ({String(Math.max(1, Math.round(att.buffer.byteLength / 1024)))} KB)</span>
                    {onRemoveAttachment !== undefined && (
                      <button type="button" className="icon-btn" aria-label="Remove attachment" onClick={() => { onRemoveAttachment(att.fileName); }}>×</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    );
  }

  if (activeTool === 'application-packet') {
    const missingReq = everyday.packetSlots.filter((s) => s.required && s.assignedDocId === null);
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان حزمة التقديم' : 'Packet title'}</span><input type="text" className="text-input" value={everyday.packetTitle} onChange={(e) => { onChange('packetTitle', e.target.value); }} placeholder="Job / Visa Application Packet" /></label>
          <label className="checkbox-label" style={{ alignSelf: 'end' }}>
            <input type="checkbox" checked={everyday.packetAddBookmarks} onChange={(e) => { onChange('packetAddBookmarks', e.target.checked); }} />
            <span>{isAr ? 'إضافة فهرس إشارات مرجعية لكل مستند' : 'Add clickable bookmark for each slot'}</span>
          </label>
        </div>
        {missingReq.length > 0 && (
          <div className="alert-banner alert-banner--warn" role="status">
            <span>⚠ {isAr ? `مستندات مطلوبة ناقصة: ${missingReq.map((m) => m.label).join('، ')}` : `Missing required slots: ${missingReq.map((m) => m.label).join(', ')}`}</span>
          </div>
        )}
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={() => {
            onChange('packetSlots', [...everyday.packetSlots, { id: `slot-${String(Date.now())}`, label: isAr ? 'مستند إضافي' : 'Supporting Document', required: false, assignedDocId: null }]);
          }}>+ {isAr ? 'إضافة خانة لقائمة التحقق' : 'Add checklist slot'}</button>
        </div>
        <ul className="doc-list">
          {everyday.packetSlots.map((slot, idx) => (
            <li key={slot.id} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '140px' }} value={slot.label} onChange={(e) => { onChange('packetSlots', everyday.packetSlots.map((s, i) => (i === idx ? { ...s, label: e.target.value } : s))); }} />
              <select
                className="select-input"
                style={{ flex: 1, minInlineSize: '160px' }}
                value={slot.assignedDocId ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  onChange('packetSlots', everyday.packetSlots.map((s, i) => (i === idx ? { ...s, assignedDocId: val === '' ? null : (val as DocumentId) } : s)));
                }}
              >
                <option value="">{isAr ? '— لم يُسند ملف بعد —' : '— Select uploaded PDF —'}</option>
                {loadedDocsMeta.map((d) => <option key={d.id} value={d.id}>{d.fileName}</option>)}
              </select>
              <label className="checkbox-label">
                <input type="checkbox" checked={slot.required} onChange={(e) => { onChange('packetSlots', everyday.packetSlots.map((s, i) => (i === idx ? { ...s, required: e.target.checked } : s))); }} />
                <span>{isAr ? 'إلزامي' : 'Required'}</span>
              </label>
              <button type="button" className="icon-btn" onClick={() => { onChange('packetSlots', everyday.packetSlots.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          ))}
        </ul>

        <details className="result-more-menu">
          <summary>{isAr ? '📋 قالب المعاملة الفارغ ومعاينة تحديث ورقة واحدة' : '📋 Reusable Empty Packet Template & Single-Document Renewal Diff'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input type="text" className="text-input" style={{ flex: 1 }} value={packetTemplateName} onChange={(e) => { setPacketTemplateName(e.target.value); }} placeholder={isAr ? 'اسم القالب (مثال: تجديد إقامة)' : 'Template name (e.g. Visa Renewal)'} />
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const tpl = buildEmptyPacketTemplate(packetTemplateName || everyday.packetTitle, everyday.packetSlots);
                  setSavedPacketTemplates(savePacketTemplate(savedPacketTemplates, tpl));
                  setPacketTemplateName('');
                }}
              >
                💾 {isAr ? 'حفظ الترتيب كقالب فارغ' : 'Save Empty Template'}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => { setRenewalBaselineSlots(everyday.packetSlots.map((s) => ({ ...s }))); }}
              >
                📌 {isAr ? 'حفظ لقطة للمقارنة عند التجديد' : 'Snapshot for Renewal Diff'}
              </button>
            </div>
            {savedPacketTemplates.length > 0 && (
              <div className="chips-scroll-row">
                {savedPacketTemplates.map((tpl) => (
                  <span key={tpl.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                    <button type="button" className="chip-pill" onClick={() => { onChange('packetSlots', instantiateTemplateAsEmptySlots(tpl)); }}>
                      {tpl.name} ({String(tpl.slots.length)})
                    </button>
                    <button type="button" className="icon-btn" aria-label="Delete template" onClick={() => { setSavedPacketTemplates(deletePacketTemplate(savedPacketTemplates, tpl.id)); }}>×</button>
                  </span>
                ))}
              </div>
            )}
            {renewalBaselineSlots !== null && (() => {
              const metaMap = Object.fromEntries(loadedDocsMeta.map((d) => [d.id, { fileName: d.fileName, pageCount: 1, fileSizeBytes: 0 }])) as Record<DocumentId, { readonly fileName: string; readonly pageCount: number; readonly fileSizeBytes: number }>;
              const diffSummary = computePacketRenewalDiff(renewalBaselineSlots, everyday.packetSlots, metaMap);
              return (
                <div className="cost-preview-banner" role="status">
                  <strong>{isAr ? `معاينة التحديث: ${String(diffSummary.changedCount)} خانة متغيّرة` : `Renewal diff: ${String(diffSummary.changedCount)} changed slot(s)`}</strong>
                  <ul className="doc-list" style={{ marginBlockStart: '0.35rem' }}>
                    {diffSummary.items.filter((it) => it.status !== 'still-empty').map((it) => (
                      <li key={it.slotId} className="doc-item">
                        <span><strong>{it.slotLabel}</strong>: {it.status === 'replaced' ? `${it.previousFileName ?? '—'} → ${it.newFileName ?? '—'}` : it.newFileName ?? it.previousFileName ?? it.status}</span>
                        <span className={it.status === 'unchanged' ? 'badge-pill' : 'badge-pill send-badge--ok'}>{it.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}
          </div>
        </details>

        <details className="result-more-menu">
          <summary>{isAr ? '👨‍👩‍👧‍👦 تجميع معاملات العائلة وفحص تكرار الهويات' : '👨‍👩‍👧‍👦 Family Document Packets & Duplicate-ID Audit'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setFamilyMembers([...familyMembers, { memberId: `fam-${String(Date.now())}`, memberName: isAr ? `فرد ${String(familyMembers.length + 1)}` : `Member ${String(familyMembers.length + 1)}`, nationalOrCivilId: '', docIds: [] }]);
                }}
              >
                + {isAr ? 'إضافة فرد عائلة' : 'Add family member'}
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={() => { void auditFamilyPacketsForDuplicates(familyMembers).then(setFamilyAudit); }}
              >
                🔍 {isAr ? 'فحص تكرار الهويات والملفات' : 'Audit Duplicate IDs'}
              </button>
            </div>
            <ul className="doc-list">
              {familyMembers.map((fm, idx) => (
                <li key={fm.memberId} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={fm.memberName} onChange={(e) => { setFamilyMembers(familyMembers.map((m, i) => (i === idx ? { ...m, memberName: e.target.value } : m))); }} placeholder={isAr ? 'الاسم' : 'Name'} />
                  <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={fm.nationalOrCivilId} onChange={(e) => { setFamilyMembers(familyMembers.map((m, i) => (i === idx ? { ...m, nationalOrCivilId: e.target.value } : m))); }} placeholder={isAr ? 'رقم الهوية / الجواز' : 'Civil ID / Passport'} />
                  <select
                    className="select-input"
                    style={{ flex: 1, minInlineSize: '150px' }}
                    value={fm.docIds[0] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFamilyMembers(familyMembers.map((m, i) => (i === idx ? { ...m, docIds: val === '' ? [] : [val as DocumentId] } : m)));
                    }}
                  >
                    <option value="">{isAr ? '— اختر مستند الفرد —' : '— Select member PDF —'}</option>
                    {loadedDocsMeta.map((d) => <option key={d.id} value={d.id}>{d.fileName}</option>)}
                  </select>
                </li>
              ))}
            </ul>
            {familyAudit !== null && (
              <div className={familyAudit.hasDuplicates ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--safe'} role="status">
                {familyAudit.hasDuplicates ? (
                  <div>
                    <strong>⚠ {isAr ? `تم رصد ${String(familyAudit.duplicates.length)} تكرار يحتاج مراجعة يدوية:` : `Detected ${String(familyAudit.duplicates.length)} duplicate(s) for manual review:`}</strong>
                    <ul style={{ margin: '0.3rem 0 0', paddingInlineStart: '1.1rem' }}>
                      {familyAudit.duplicates.map((d, di) => (
                        <li key={`fdup-${String(di)}`}>{isAr ? d.detailAr : d.detailEn}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <span>✓ {isAr ? 'لا توجد أرقام هوية أو ملفات مكررة بين حزم العائلة.' : 'No duplicate IDs or shared files detected across family packets.'}</span>
                )}
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'find-duplicate-pages') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'الإجراء عند اكتشاف التكرار' : 'Action on repeated pages'}
            value={everyday.dupMode}
            onChange={(val) => { onChange('dupMode', val); }}
            options={[
              { value: 'report-only', label: isAr ? 'تقرير المقارنة فقط' : 'Report duplicates only' },
              { value: 'remove-duplicates', label: isAr ? 'حذف المكررات وتصدير PDF نظيف' : 'Export deduplicated PDF' },
            ]}
          />
          <label className="field">
            <span>{isAr ? `حد التشابه (${String(Math.round(everyday.dupThreshold * 100))}%)` : `Similarity threshold (${String(Math.round(everyday.dupThreshold * 100))}%)`}</span>
            <input type="range" min={0.75} max={0.98} step={0.01} value={everyday.dupThreshold} onChange={(e) => { onChange('dupThreshold', Number(e.target.value) || 0.9); }} />
          </label>
        </div>
      </div>
    );
  }

  if (activeTool === 'rescue-phone-photo') {
    return (
      <PhonePhotoRescuePanel
        hasRectifiedReady={hasRescuedPhoto}
        onRectifiedBuffer={(buf, name) => { onRectifiedPhotoReady?.(buf, name); }}
      />
    );
  }

  if (activeTool === 'split-by-bookmarks') {
    return (
      <div className="tool-panel">
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.bookmarksIncludeFrontMatter} onChange={(e) => { onChange('bookmarksIncludeFrontMatter', e.target.checked); }} />
          <span>{isAr ? 'تضمين صفحات المقدمة (قبل أول فصل) كملف مستقل 00_Front_Matter.pdf' : 'Export front-matter pages before the first bookmark as 00_Front_Matter.pdf'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'fill-acroform') {
    return (
      <AcroFormFillerPanel
        docKey={activeDocKey}
        loadPdfBuffer={loadActivePdfBuffer}
        values={everyday.acroFormValues}
        exportMode={everyday.acroFormExportMode}
        onChangeValues={(vals) => { onChange('acroFormValues', vals); }}
        onChangeExportMode={(mode) => { onChange('acroFormExportMode', mode); }}
      />
    );
  }

  if (activeTool === 'smart-signature-lines') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'الخطوة' : 'Workflow step'}
            value={everyday.smartSigMode}
            onChange={(val) => { onChange('smartSigMode', val); }}
            options={[
              { value: 'detect-only', label: isAr ? '١. اكتشاف سطور التوقيع' : '1. Detect signature lines' },
              { value: 'stamp-approved', label: isAr ? '٢. ختم المواضع المعتمدة' : '2. Stamp approved lines' },
            ]}
          />
          <label className="field">
            <span>{isAr ? 'عرض التوقيع (pt)' : 'Signature width (pt)'}</span>
            <input type="number" min={60} max={200} className="text-input" value={everyday.smartSigWidthPt} onChange={(e) => { onChange('smartSigWidthPt', Math.min(200, Math.max(60, Number(e.target.value) || 120))); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.smartSigIncludeDate} onChange={(e) => { onChange('smartSigIncludeDate', e.target.checked); }} />
          <span>{isAr ? 'طباعة تاريخ اليوم أسفل كل توقيع (التوقيع يُحفظ للجلسة الحالية فقط)' : 'Include today’s date under each signature (signature stays session-only)'}</span>
        </label>
        {!hasSavedSignature && (
          <p className="field-hint text-warn" style={{ margin: 0 }}>
            {isAr ? 'ارسم توقيعك في تبويب "توقيع صفحة محددة" أولاً قبل الختم.' : 'Draw your session-only signature in the "Single Page Sign" tab before stamping.'}
          </p>
        )}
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
