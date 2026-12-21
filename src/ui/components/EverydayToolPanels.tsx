import { useEffect, useState, type ChangeEvent } from 'react';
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
import { asDocumentId, type DocumentId } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { AcroFormFillerPanel } from './AcroFormFillerPanel';
import { computeBeforeYouPrintSummary } from '@core/utils/uxPolishBatch2Utils';
import { DateQuickPicker } from './DateQuickPicker';
import { LiveLayoutDiagram } from './LiveLayoutDiagram';
import { PhonePhotoRescuePanel } from './PhonePhotoRescuePanel';
import { TapToPlaceGrid } from './TapToPlaceGrid';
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
import {
  analyzeAndSortReceiptDates,
  type DraftGroupDiffSummary,
  type FormRenewalComparison,
} from '@core/utils/everydayAndClassroomUtils';
import { computeReceiptExpenseVatSummary, formatMoneyByCurrency, type ReceiptVatMode } from '@core/utils/top10UpgradesUtils';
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
  readonly receiptsVatPercent: number;
  readonly receiptsVatMode: ReceiptVatMode;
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
  readonly grayscaleTrueKOnly: boolean;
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
  readonly loadDocBufferById?: (docId: DocumentId) => Promise<ArrayBuffer>;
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
  loadDocBufferById,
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
  // Fix a Typo: text size found under each new box, applied to the patch once it is known.
  const [typoSizeHints, setTypoSizeHints] = useState<Readonly<Record<string, number>>>({});
  const [typoMatchedSizes, setTypoMatchedSizes] = useState<Readonly<Record<string, number>>>({});
  useEffect(() => {
    const ids = Object.keys(typoSizeHints);
    if (ids.length === 0) return;
    const patches = everyday.typoPatches;
    if (patches.some((p) => typoSizeHints[p.id] !== undefined)) {
      onChange(
        'typoPatches',
        patches.map((p) => {
          const hint = typoSizeHints[p.id];
          return hint !== undefined ? { ...p, fontSize: hint } : p;
        }),
      );
      setTypoMatchedSizes((prev) => ({ ...prev, ...typoSizeHints }));
    }
    setTypoSizeHints({});
  }, [typoSizeHints, everyday.typoPatches, onChange]);
  const [layoutNameInput, setLayoutNameInput] = useState('');
  const [savedPacketTemplates, setSavedPacketTemplates] = useState<readonly SavedPacketTemplate[]>(loadSavedPacketTemplates);
  const [packetTemplateName, setPacketTemplateName] = useState('');
  const [renewalBaselineSlots, setRenewalBaselineSlots] = useState<readonly PacketChecklistSlot[] | null>(null);
  const [familyMembers, setFamilyMembers] = useState<readonly FamilyMemberPacketSpec[]>([
    { memberId: 'fam-1', memberName: 'Member 1', nationalOrCivilId: '', docIds: [] },
    { memberId: 'fam-2', memberName: 'Member 2', nationalOrCivilId: '', docIds: [] },
  ]);
  const [familyAudit, setFamilyAudit] = useState<FamilyPacketAuditResult | null>(null);
  const [familyExportBusy, setFamilyExportBusy] = useState(false);
  const [familyExportMsg, setFamilyExportMsg] = useState<string | null>(null);
  const [photoOcrDims, setPhotoOcrDims] = useState<{ readonly width: number; readonly height: number } | null>(null);
  // Stage 3 Roadmap (#01–#04) local panel state
  const [formRenewalComp, setFormRenewalComp] = useState<FormRenewalComparison | null>(null);
  const [formRenewalMsg, setFormRenewalMsg] = useState<string | null>(null);
  const [walletPageNum, setWalletPageNum] = useState(1);
  const [walletQuietMm, setWalletQuietMm] = useState(8);
  const [walletTitle, setWalletTitle] = useState('');
  const [walletMsg, setWalletMsg] = useState<string | null>(null);
  const [receiptDateOrder, setReceiptDateOrder] = useState<'dmy' | 'mdy'>('dmy');
  const [resolvedReceiptDates, setResolvedReceiptDates] = useState<Readonly<Record<string, string>>>({});
  const [signedDraftGroups, setSignedDraftGroups] = useState<readonly DraftGroupDiffSummary[] | null>(null);
  const [signedDraftBusy, setSignedDraftBusy] = useState(false);

  const handleFont = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    if (f !== undefined) onSelectArabicFont(f);
    e.target.value = '';
  };

  if (activeTool === 'id-card-merge') {
    return (
      <div className="tool-panel">
        <LiveLayoutDiagram kind="id-card" cutGuides={everyday.idDrawCutGuides} />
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
        <LiveLayoutDiagram
          kind="stamp"
          stampXRatio={everyday.stampCustomXRatio ?? 0.82}
          stampYRatio={everyday.stampCustomYRatio ?? 0.84}
          stampLabel={everyday.stampCustomLabel.trim() || everyday.stampKind.toUpperCase()}
        />
        <TapToPlaceGrid
          xRatio={everyday.stampCustomXRatio ?? 0.82}
          yRatio={everyday.stampCustomYRatio ?? 0.84}
          onChangePoint={(nx, ny) => {
            onChange('stampCustomXRatio', nx);
            onChange('stampCustomYRatio', ny);
          }}
        />
        <DateQuickPicker
          onPickDateText={(dt) => {
            const base = everyday.stampCustomLabel.trim();
            onChange('stampCustomLabel', base.length > 0 ? `${base} ${dt}` : dt);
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
          <span>{isAr ? 'تصدير جدول المصاريف مع حساب الضريبة VAT إلى Excel (CSV) بجانب ملف PDF' : 'Also export Excel-ready expenses + VAT summary (CSV) alongside the PDF'}</span>
        </label>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'نسبة ضريبة القيمة المضافة VAT (%)' : 'VAT Rate (%)'}</span>
            <input type="number" min={0} max={50} step={0.5} className="text-input" value={everyday.receiptsVatPercent} onChange={(e) => { onChange('receiptsVatPercent', Math.min(50, Math.max(0, Number(e.target.value) || 0))); }} />
          </label>
          <SegmentedControl
            label={isAr ? 'طريقة احتساب الضريبة' : 'VAT Calculation Mode'}
            value={everyday.receiptsVatMode}
            onChange={(val) => { onChange('receiptsVatMode', val); }}
            options={[
              { value: 'inclusive' as const, label: isAr ? 'المبلغ شامل الضريبة' : 'VAT Included' },
              { value: 'exclusive' as const, label: isAr ? 'إضافة الضريبة فوق المبلغ' : 'Add VAT on Top' },
            ]}
          />
        </div>
        {receipts.length > 0 && (() => {
          const vatSum = computeReceiptExpenseVatSummary(receipts, everyday.receiptsVatPercent, everyday.receiptsVatMode);
          if (vatSum.rows.length === 0) return null;
          return (
            <div className="alert-banner alert-banner--safe" role="status">
              <span>
                💰 {vatSum.rows.map((row) => (
                  isAr
                    ? `${row.currency}: الصافي ${formatMoneyByCurrency(row.subtotal, row.currency)} + ضريبة (${String(vatSum.vatRatePercent)}%) ${formatMoneyByCurrency(row.vatAmount, row.currency)} = الإجمالي ${formatMoneyByCurrency(row.grandTotal, row.currency)}`
                    : `${row.currency}: Subtotal ${formatMoneyByCurrency(row.subtotal, row.currency)} + VAT (${String(vatSum.vatRatePercent)}%) ${formatMoneyByCurrency(row.vatAmount, row.currency)} = Total ${formatMoneyByCurrency(row.grandTotal, row.currency)}`
                )).join(' | ')}
              </span>
            </div>
          );
        })()}
        <label className="field" style={{ maxInlineSize: '280px' }}>
          <span>{isAr ? 'خط عربي لأسماء المتاجر العربية (اختياري)' : 'Local Arabic Font for Arabic Stores (Optional)'}</span>
          <input type="file" accept=".ttf,.otf" onChange={handleFont} />
          {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
        </label>

        {receipts.length > 0 && (() => {
          const dateAudit = analyzeAndSortReceiptDates(
            receipts.map((r) => ({ id: r.id, label: r.storeName || r.fileName, rawDate: r.purchaseDate })),
            receiptDateOrder,
            resolvedReceiptDates,
          );
          return (
            <details className="result-more-menu" data-drawer-id="drawer-receipt-dates">
              <summary>
                {isAr
                  ? `📅 فرز تواريخ الإيصالات وفحص التواريخ الملتبسة (${String(dateAudit.ambiguousCount)} ملتبس)`
                  : `📅 Sort Receipt Dates & Flag Ambiguous Dates (${String(dateAudit.ambiguousCount)} ambiguous)`}
              </summary>
              <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                <SegmentedControl
                  label={isAr ? 'الترتيب الافتراضي للتواريخ الرقمية (مثل 04/05)' : 'Default numeric date order (e.g. 04/05)'}
                  value={receiptDateOrder}
                  onChange={(v) => { setReceiptDateOrder(v); }}
                  options={[
                    { value: 'dmy' as const, label: isAr ? 'يوم / شهر / سنة (DD/MM)' : 'Day / Month (DD/MM)' },
                    { value: 'mdy' as const, label: isAr ? 'شهر / يوم / سنة (MM/DD)' : 'Month / Day (MM/DD)' },
                  ]}
                />
                <ul className="doc-list">
                  {dateAudit.items.map((item) => (
                    <li key={`dt-${item.id}`} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                      <span>
                        <strong>{item.label}</strong> · {item.rawDate || '—'} → <code>{item.proposedIsoDate ?? '?'}</code>
                      </span>
                      {item.ambiguous && item.alternativeIsoDate !== null && (
                        <div className="actions-row" style={{ marginBlockStart: 0 }}>
                          <span className="badge-pill send-badge--over">{isAr ? 'تاريخ ملتبس' : 'Ambiguous'}</span>
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => {
                              const chosen = item.proposedIsoDate ?? '';
                              if (chosen.length > 0) {
                                setResolvedReceiptDates({ ...resolvedReceiptDates, [item.id]: chosen });
                                onUpdateReceiptMeta(item.id, 'purchaseDate', chosen);
                              }
                            }}
                          >
                            ✓ {item.proposedIsoDate}
                          </button>
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => {
                              const alt = item.alternativeIsoDate ?? '';
                              if (alt.length > 0) {
                                setResolvedReceiptDates({ ...resolvedReceiptDates, [item.id]: alt });
                                onUpdateReceiptMeta(item.id, 'purchaseDate', alt);
                              }
                            }}
                          >
                            {item.alternativeIsoDate}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          );
        })()}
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
        <details className="result-more-menu" data-drawer-id="drawer-wallet-copy" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '🎫 إنشاء نسخة بطاقة هاتف للتذكرة (Wallet Copy + منطقة هادئة للرمز + إشارة للأصل)' : '🎫 Make a Phone Wallet Copy (Ticket Card + Code Quiet Zone + Original Reference)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'عنوان البطاقة' : 'Wallet card title'}</span><input type="text" className="text-input" value={walletTitle} onChange={(e) => { setWalletTitle(e.target.value); }} placeholder="Boarding Pass / Event Ticket" /></label>
              <label className="field"><span>{isAr ? 'رقم صفحة التذكرة' : 'Ticket page #'}</span><input type="number" min={1} className="text-input" value={walletPageNum} onChange={(e) => { setWalletPageNum(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'هامش المنطقة الهادئة (مم)' : 'Quiet zone (mm)'}</span><input type="number" min={4} max={14} className="text-input" value={walletQuietMm} onChange={(e) => { setWalletQuietMm(Math.min(14, Math.max(4, Number(e.target.value) || 8))); }} /></label>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={activeDocKey === null}
              onClick={() => {
                setWalletMsg(null);
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { executeWalletCardCopy } = await import('@core/engines/everyday/formRenewalAndCopiesEngine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    const origName = loadedDocsMeta.find((d) => d.id === activeDocKey)?.fileName ?? 'ticket.pdf';
                    const out = await executeWalletCardCopy(buf, {
                      pageNumber1: walletPageNum,
                      quietZoneMm: walletQuietMm,
                      cardTitle: walletTitle || origName.replace(/\.pdf$/i, ''),
                      originalFileName: origName,
                    });
                    triggerArtifactDownload(out.artifact);
                    setWalletMsg(
                      isAr
                        ? `✓ تم تصدير بطاقة الهاتف (${String(out.cardWidthMm)}×${String(out.cardHeightMm)} مم) مع الحفاظ على الملف الأصلي دون تعديل.`
                        : `✓ Exported phone wallet card (${String(out.cardWidthMm)}×${String(out.cardHeightMm)} mm) with reference to unmodified original.`,
                    );
                  })
                  .catch((err: unknown) => {
                    setWalletMsg(err instanceof Error ? err.message : (isAr ? 'تعذر إنشاء نسخة البطاقة.' : 'Failed to create wallet copy.'));
                  });
              }}
            >
              ⬇ {isAr ? 'تصدير نسخة بطاقة الهاتف (PDF)' : 'Export Phone Wallet Copy (PDF)'}
            </button>
            {walletMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{walletMsg}</p>}
          </div>
        </details>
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
      <div className="tool-panel">
        <label className="field" style={{ maxInlineSize: '280px' }}>
          <span>{isAr ? 'دقة التحويل للأبيض والأسود (DPI)' : 'Grayscale Resolution (DPI)'}</span>
          <select className="select-input" value={everyday.grayscaleDpi} onChange={(e) => { onChange('grayscaleDpi', Number(e.target.value) as 110 | 150 | 200); }}>
            <option value={110}>{isAr ? '110 DPI (أصغر حجم)' : '110 DPI (Smallest)'}</option>
            <option value={150}>{isAr ? '150 DPI (موصى به)' : '150 DPI (Recommended)'}</option>
            <option value={200}>{isAr ? '200 DPI (دقة عالية)' : '200 DPI (High Quality)'}</option>
          </select>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={everyday.grayscaleTrueKOnly} onChange={(e) => { onChange('grayscaleTrueKOnly', e.target.checked); }} />
          <span>{isAr ? 'قناة أسود صافية للطباعة (True K-Only / DeviceGray — دون خلط أحبار CMY)' : 'True K-Channel Black-Only (DeviceGray — crisp monochrome press output, 0% CMY)'}</span>
        </label>
        {(() => {
          const printImpact = computeBeforeYouPrintSummary({ totalPages: Math.max(2, totalDocsCount * 4), pagesPerSide: 1, monochromeOnly: true });
          return (
            <div className="alert-banner alert-banner--safe" role="status">
              <span>🖨 {isAr ? printImpact.labelAr : printImpact.labelEn}</span>
            </div>
          );
        })()}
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
        {(() => {
          const printImpact = computeBeforeYouPrintSummary({ totalPages: 12, pagesPerSide: 2, monochromeOnly: everyday.bookletLowInkProof });
          return (
            <div className="alert-banner alert-banner--safe" role="status">
              <span>📄 {isAr ? printImpact.labelAr : printImpact.labelEn}</span>
            </div>
          );
        })()}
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
            // Match the size of the text under the box (a heading is not 12 pt).
            void (async () => {
              const buf = await loadActivePdfBuffer();
              if (buf === null) return;
              const { detectTextSizeUnderBox } = await import('@core/utils/typoFontSize');
              const size = await detectTextSizeUnderBox(buf, box);
              if (size === null) return;
              const fitted = Math.min(36, Math.max(7, size));
              setTypoSizeHints((prev) => ({ ...prev, [nextPatch.id]: fitted }));
            })().catch(() => undefined);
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
                {typoMatchedSizes[patch.id] === patch.fontSize && (
                  <small className="field-hint">{isAr ? 'نفس حجم النص الأصلي' : 'Same size as the original text'}</small>
                )}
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
              if (f !== undefined && onSelectPhotoForOcr !== undefined) {
                onSelectPhotoForOcr(f);
                setPhotoOcrDims(null);
                void createImageBitmap(f)
                  .then((bmp) => {
                    setPhotoOcrDims({ width: bmp.width, height: bmp.height });
                    bmp.close();
                  })
                  .catch(() => { setPhotoOcrDims(null); });
              }
              e.target.value = '';
            }}
          />
          {everyday.photoOcrFileName !== null && <small className="text-safe">✓ <bdi>{everyday.photoOcrFileName}</bdi></small>}
        </label>
        {photoOcrDims !== null && (photoOcrDims.width < 600 || photoOcrDims.height < 600) && (
          <div className="alert-banner alert-banner--warn" role="status">
            <span>
              ⚠ {isAr
                ? `دقة الصورة منخفضة (${String(photoOcrDims.width)} × ${String(photoOcrDims.height)} بكسل) — قد تتراجع دقة قراءة النص العربي. يُنصح بصورة أوضح (600+ بكسل أو 210 DPI).`
                : `Low-resolution photo detected (${String(photoOcrDims.width)} × ${String(photoOcrDims.height)} px) — Arabic OCR accuracy may drop. Use a sharper image (600+ px / ~210 DPI) for best results.`}
            </span>
          </div>
        )}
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
                className="btn btn--sm"
                onClick={() => { void auditFamilyPacketsForDuplicates(familyMembers).then(setFamilyAudit); }}
              >
                🔍 {isAr ? 'فحص تكرار الهويات والملفات' : 'Audit Duplicate IDs'}
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadDocBufferById === undefined || familyExportBusy || !familyMembers.some((m) => m.docIds.length > 0)}
                onClick={() => {
                  if (loadDocBufferById === undefined) return;
                  setFamilyExportBusy(true);
                  setFamilyExportMsg(null);
                  void (async () => {
                    try {
                      const docIds = Array.from(new Set(familyMembers.flatMap((m) => m.docIds)));
                      const buffers = {} as Record<DocumentId, ArrayBuffer>;
                      for (const id of docIds) {
                        buffers[id] = await loadDocBufferById(id);
                      }
                      const { executeFamilyPacketsBundle } = await import('@core/engines/everyday/familyPacketsAndQuickShareEngine');
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      const res = await executeFamilyPacketsBundle(familyMembers, buffers, 'family-packets.zip', () => {});
                      setFamilyAudit(res.audit);
                      const zipArt = res.artifacts[0];
                      if (zipArt !== undefined) {
                        triggerArtifactDownload(zipArt);
                        setFamilyExportMsg(
                          isAr
                            ? `✓ تم تصدير حزم العائلة (${String(familyMembers.filter((m) => m.docIds.length > 0).length)} أفراد) داخل ZIP مع تقرير الفحص.`
                            : `✓ Exported family packets ZIP (${String(familyMembers.filter((m) => m.docIds.length > 0).length)} member(s)) with audit report.`,
                        );
                      }
                    } catch (err) {
                      setFamilyExportMsg(err instanceof Error ? err.message : (isAr ? 'تعذر تصدير حزم العائلة.' : 'Failed to export family packets.'));
                    } finally {
                      setFamilyExportBusy(false);
                    }
                  })();
                }}
              >
                ⬇ {familyExportBusy ? (isAr ? 'جارٍ التجميع...' : 'Bundling...') : (isAr ? 'تصدير حزم العائلة (ZIP)' : 'Export Family Packets (ZIP)')}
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
            {familyExportMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{familyExportMsg}</p>}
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
        <details className="result-more-menu" data-drawer-id="drawer-find-signed-copy">
          <summary>{isAr ? '🖋 العثور على النسخة الموقّعة بين المسودات المتشابهة (بدون ادعاء أصالة بصرية)' : '🖋 Find the Signed Copy Among Near-Identical Drafts (Ink & Form Diff)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadDocBufferById === undefined || loadedDocsMeta.length < 2 || signedDraftBusy}
              onClick={() => {
                if (loadDocBufferById === undefined) return;
                setSignedDraftBusy(true);
                void (async () => {
                  try {
                    const loaded = await Promise.all(
                      loadedDocsMeta.map(async (d) => ({
                        id: d.id,
                        fileName: d.fileName,
                        buffer: await loadDocBufferById(asDocumentId(d.id)),
                      })),
                    );
                    const { scanPdfDraftsForSignedCopy } = await import('@core/engines/everyday/formRenewalAndCopiesEngine');
                    setSignedDraftGroups(await scanPdfDraftsForSignedCopy(loaded));
                  } catch {
                    setSignedDraftGroups([]);
                  } finally {
                    setSignedDraftBusy(false);
                  }
                })();
              }}
            >
              🔍 {signedDraftBusy ? (isAr ? 'جارٍ المقارنة...' : 'Comparing...') : (isAr ? `مقارنة ${String(loadedDocsMeta.length)} مسودات محمّلة` : `Compare ${String(loadedDocsMeta.length)} Loaded Drafts`)}
            </button>
            {signedDraftGroups !== null && signedDraftGroups.length === 0 && (
              <p className="field-hint" style={{ margin: 0 }}>{isAr ? 'ارفع مسودتين متقاربتين بنفس عدد الصفحات للمقارنة.' : 'Load at least 2 drafts with the same page count to compare.'}</p>
            )}
            {signedDraftGroups !== null && signedDraftGroups.map((grp) => (
              <div key={grp.groupKey} className="storage-explain-box" role="status">
                <strong>{grp.groupKey}</strong>
                <p style={{ margin: '0.25rem 0' }}>
                  {isAr
                    ? `النسخة الأكثر احتواءً على علامات/حقول: ${grp.candidateWithMostMarks} · الصفحات المختلفة: ${grp.differingPages1.join('، ') || 'لا يوجد'}`
                    : `Draft with most marks/fields: ${grp.candidateWithMostMarks} · Differing pages: ${grp.differingPages1.join(', ') || 'none'}`}
                </p>
                <small className="text-warn">{isAr ? grp.authenticityDisclaimerAr : grp.authenticityDisclaimerEn}</small>
              </div>
            ))}
          </div>
        </details>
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
      <div className="tool-panel">
        <AcroFormFillerPanel
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          values={everyday.acroFormValues}
          exportMode={everyday.acroFormExportMode}
          onChangeValues={(vals) => { onChange('acroFormValues', vals); }}
          onChangeExportMode={(mode) => { onChange('acroFormExportMode', mode); }}
        />
        <details className="result-more-menu" data-drawer-id="drawer-safe-form-renewal">
          <summary>{isAr ? '♻ تجديد نموذج بأمان (نسخ الحقول المطابقة فقط وترك التوقيعات فارغة لموافقة جديدة)' : '♻ Renew a Form Safely (Copy Unchanged Fields Only, Keep Signatures Empty)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <p className="field-hint" style={{ margin: 0 }}>
              {isAr
                ? 'ارفع النسخة الجديدة من النموذج هنا لمقارنتها بالملف النشط السابق ونسخ الحقول غير المتغيرة فقط مع إبقاء حقول التوقيع والإقرار فارغة.'
                : 'Select the newer form edition below to compare field labels against the loaded previous form, copying only unchanged fields while leaving signatures empty for fresh consent.'}
            </p>
            <label className="btn btn--sm btn--primary">
              <span>⬆ {isAr ? 'اختيار النسخة الجديدة وتجديد الحقول الآمنة' : 'Select New Form Edition & Copy Safe Fields'}</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const newFile = e.target.files?.[0];
                  if (newFile !== undefined) {
                    setFormRenewalMsg(null);
                    void Promise.all([loadActivePdfBuffer(), newFile.arrayBuffer()])
                      .then(async ([oldBuf, newBuf]) => {
                        if (oldBuf === null) {
                          setFormRenewalMsg(isAr ? 'ارفع النموذج القديم أولاً في مساحة العمل.' : 'Load the previous filled form in the workspace first.');
                          return;
                        }
                        const { executeSafeFormRenewal } = await import('@core/engines/everyday/formRenewalAndCopiesEngine');
                        const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                        const res = await executeSafeFormRenewal(oldBuf, newBuf, `renewed-${newFile.name}`);
                        setFormRenewalComp(res.comparison);
                        triggerArtifactDownload(res.artifact);
                        setFormRenewalMsg(
                          isAr
                            ? `✓ تم نسخ ${String(res.copiedFieldsCount)} حقل مطابق وترك ${String(res.comparison.signatureClearedCount)} حقل توقيع/إقرار فارغاً لموافقة جديدة.`
                            : `✓ Copied ${String(res.copiedFieldsCount)} unchanged field(s) and kept ${String(res.comparison.signatureClearedCount)} signature/consent field(s) empty.`,
                        );
                      })
                      .catch((err: unknown) => {
                        setFormRenewalMsg(err instanceof Error ? err.message : (isAr ? 'تعذر مقارنة نسختي النموذج.' : 'Failed to compare form editions.'));
                      });
                  }
                  e.target.value = '';
                }}
              />
            </label>
            {formRenewalMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{formRenewalMsg}</p>}
            {formRenewalComp !== null && (
              <p className="field-hint" style={{ margin: 0 }}>
                {isAr
                  ? `مطابق للنسخ: ${String(formRenewalComp.copyableCount)} · توقيعات فارغة: ${String(formRenewalComp.signatureClearedCount)} · جديد/متغيّر للمراجعة: ${String(formRenewalComp.changedOrNewCount)} · محذوف: ${String(formRenewalComp.removedCount)}`
                  : `Copyable: ${String(formRenewalComp.copyableCount)} · Signatures left empty: ${String(formRenewalComp.signatureClearedCount)} · Changed/New: ${String(formRenewalComp.changedOrNewCount)} · Removed: ${String(formRenewalComp.removedCount)}`}
              </p>
            )}
          </div>
        </details>
      </div>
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
