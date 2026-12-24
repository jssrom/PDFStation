/**
 * Turns the workspace settings for the active tool into the job the PDF worker runs.
 *
 * Moved unchanged out of App.tsx's executeTool. Each case reads one tool's settings, loads the PDFs
 * it needs through `loadNeeded`, and sets `operation`. A bare `return;` means "stop here": an error
 * message was shown or a required input is missing, and the caller does nothing more.
 */
import { COMPRESSION_PRESETS } from '@core/engines/wasm/compressionProfiles';
import { cloneBufferForTransfer } from '@core/memory/transferables';
import type {
  DocumentId,
  ImageInputItem,
  PageReference,
  PdfInspectionReport,
  SupportedImageMime,
} from '@core/types';
import type { ScannerImageFrame } from '@core/types.campus';
import type { PortfolioImageItem } from '@core/types.designer';
import type { AttachmentUploadItem, ReceiptEntryInput } from '@core/types.everyday';
import type { ActiveWorkspaceTool, PanelOnlyTool, UnifiedToolOperation } from '@core/types.unified';
import { computeFeedbackApprovalKey } from '@core/utils/feedbackMapping';
import { buildCleanOutputName, getLocalIsoDate, sanitizeFileName } from '@core/utils/securityUtils';
import type { CampusOptionsState } from '@ui/components/CampusToolPanels';
import type { DesignerOptionsState } from '@ui/components/DesignerToolPanels';
import type { EverydayOptionsState } from '@ui/components/EverydayToolPanels';
import type { Stage5OptionsState } from '@ui/components/StudentToolPanels';
import type { Stage6OptionsState } from '@ui/components/TeacherToolPanels';
import type { ToolOptionsState } from '@ui/components/ToolPanel';

/** A PDF loaded into the workspace. */
export interface LoadedDocument {
  readonly id: DocumentId;
  readonly report: PdfInspectionReport;
  readonly storage: 'memory' | 'opfs';
  readonly memoryBuffer?: ArrayBuffer;
}

type ImageUpload = { readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null;

/** Everything from the workspace that a tool's settings can depend on. */
export interface ToolOperationContext {
  /** executeTool handles these three itself before building an operation. */
  readonly activeTool: Exclude<ActiveWorkspaceTool, PanelOnlyTool>;
  readonly wipeMetadata: boolean;
  readonly isAr: boolean;
  readonly docs: readonly LoadedDocument[];
  readonly primaryDoc: LoadedDocument | null;
  readonly firstDoc: LoadedDocument | undefined;
  readonly secondDoc: LoadedDocument | undefined;
  readonly baseName: string;
  readonly workspacePages: readonly PageReference[];
  readonly loadNeeded: (ids: readonly DocumentId[]) => Promise<void>;
  readonly setErrorMsg: (message: string | null) => void;
  readonly options: ToolOptionsState;
  readonly campus: CampusOptionsState;
  readonly everyday: EverydayOptionsState;
  readonly stage5: Stage5OptionsState;
  readonly stage6: Stage6OptionsState;
  readonly designer: DesignerOptionsState;
  readonly arabicFontBuffer: ArrayBuffer | null;
  readonly signaturePng: ArrayBuffer | null;
  readonly coverLogo: {
    readonly buffer: ArrayBuffer;
    readonly mimeType: 'image/png' | 'image/jpeg';
  } | null;
  readonly images: readonly ImageInputItem[];
  readonly scannerFrames: readonly ScannerImageFrame[];
  readonly receipts: readonly ReceiptEntryInput[];
  readonly idFront: ImageUpload;
  readonly idBack: ImageUpload;
  readonly officeFile: { readonly fileName: string; readonly buffer: ArrayBuffer } | null;
  readonly passportPhoto: ImageUpload;
  readonly photoForOcr: ImageUpload;
  readonly attachmentUploads: readonly AttachmentUploadItem[];
  readonly portfolioImages: readonly PortfolioImageItem[];
  readonly rescuedPhoto: { readonly buffer: ArrayBuffer; readonly fileName: string } | null;
}

export interface ToolOperationBuild {
  readonly operation: UnifiedToolOperation;
  /** The document to compare the result against (Before/After), if any. */
  readonly compareCandidateId: DocumentId | null;
}

export async function buildToolOperation(
  ctx: ToolOperationContext,
): Promise<ToolOperationBuild | undefined> {
  const {
    activeTool,
    wipeMetadata,
    isAr,
    docs,
    primaryDoc,
    firstDoc,
    secondDoc,
    baseName,
    workspacePages,
    loadNeeded,
    setErrorMsg,
    options,
    campus,
    everyday,
    stage5,
    stage6,
    designer,
    arabicFontBuffer,
    signaturePng,
    coverLogo,
    images,
    scannerFrames,
    receipts,
    idFront,
    idBack,
    officeFile,
    passportPhoto,
    photoForOcr,
    attachmentUploads,
    portfolioImages,
    rescuedPhoto,
  } = ctx;
  let operation: UnifiedToolOperation;
  let compareCandidateId: DocumentId | null = null;

  switch (activeTool) {
    case 'id-card-merge':
      if (idFront === null || idBack === null) {
        setErrorMsg(
          isAr
            ? 'اختر صورتي الوجه الأمامي والخلفي للبطاقة.'
            : 'Select both front and back ID card photos.',
        );
        return;
      }
      operation = {
        tool: 'id-card-merge',
        frontImage: { mimeType: idFront.mimeType, buffer: cloneBufferForTransfer(idFront.buffer) },
        backImage: { mimeType: idBack.mimeType, buffer: cloneBufferForTransfer(idBack.buffer) },
        realCardScale: everyday.idRealCardScale,
        drawCutGuides: everyday.idDrawCutGuides,
        outputFileName: 'id-card-a4.pdf',
      };
      break;
    case 'type-and-fill':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'type-and-fill',
        documentId: primaryDoc.id,
        items: everyday.fillItems,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'filled'),
      };
      break;
    case 'quick-stamp':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'quick-stamp',
        documentId: primaryDoc.id,
        stampKind: everyday.stampKind,
        ...(everyday.stampCustomLabel.trim().length > 0
          ? { customLabel: everyday.stampCustomLabel }
          : {}),
        placement: everyday.stampPlacement,
        ...(everyday.stampCustomXRatio !== null && everyday.stampCustomYRatio !== null
          ? { customXRatio: everyday.stampCustomXRatio, customYRatio: everyday.stampCustomYRatio }
          : {}),
        applyToAllPages: everyday.stampAllPages,
        targetPageNumber: everyday.stampTargetPage,
        scale: everyday.stampScale,
        sealStyle: everyday.stampSealStyle,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'stamped'),
      };
      break;
    case 'receipts-binder':
      if (receipts.length === 0) return;
      operation = {
        tool: 'receipts-binder',
        receipts: receipts.map((r) => ({ ...r, buffer: cloneBufferForTransfer(r.buffer) })),
        includeSummaryCover: everyday.receiptsSummaryCover,
        exportSummaryCsv: everyday.receiptsExportCsv,
        vatRatePercent: everyday.receiptsVatPercent,
        vatMode: everyday.receiptsVatMode,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'receipts-binder.pdf',
      };
      break;
    case 'qr-stamper':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'qr-stamper',
        documentId: primaryDoc.id,
        payload: everyday.qrPayload,
        caption: everyday.qrCaption,
        placement: everyday.qrPlacement,
        sizeMm: everyday.qrSizeMm,
        pageNumber: everyday.qrPageNumber,
        outputFileName: `qr-${primaryDoc.report.fileName}`,
      };
      break;
    case 'replace-page':
      if (firstDoc === undefined || secondDoc === undefined) {
        setErrorMsg(
          isAr
            ? 'ارفع الملف الأساسي ثم الملف البديل لاستبدال الصفحة.'
            : 'Load both main PDF and replacement PDF.',
        );
        return;
      }
      await loadNeeded([firstDoc.id, secondDoc.id]);
      compareCandidateId = firstDoc.id;
      operation = {
        tool: 'replace-page',
        baseDocumentId: firstDoc.id,
        replacementDocumentId: secondDoc.id,
        targetPageNumber: everyday.replaceTargetPage,
        replacementSourcePage: everyday.replaceSourcePage,
        outputFileName: `replaced-${firstDoc.report.fileName}`,
      };
      break;
    case 'reverse-pages':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'reverse-pages',
        documentId: primaryDoc.id,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'reversed'),
      };
      break;
    case 'grayscale-pdf':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'grayscale-pdf',
        documentId: primaryDoc.id,
        dpi: everyday.grayscaleDpi,
        trueKBlackOnly: everyday.grayscaleTrueKOnly,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'grayscale'),
      };
      break;
    case 'booklet-maker':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'booklet-maker',
        documentId: primaryDoc.id,
        rtlBinding: everyday.bookletRtlBinding,
        creepMmPerSheet: everyday.bookletCreepMm,
        lowInkProof: everyday.bookletLowInkProof,
        outputFileName: `booklet-${primaryDoc.report.fileName}`,
      };
      break;
    case 'split-by-size':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'split-by-size',
        documentId: primaryDoc.id,
        maxPartSizeMb: everyday.splitMaxSizeMb,
        outputBaseName: baseName,
      };
      break;
    case 'repair-pdf':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'repair-pdf',
        documentId: primaryDoc.id,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'repaired'),
      };
      break;
    case 'auto-straighten':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'auto-straighten',
        documentId: primaryDoc.id,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'straightened'),
      };
      break;
    case 'office-to-pdf':
      if (officeFile === null) return;
      operation = {
        tool: 'office-to-pdf',
        fileName: officeFile.fileName,
        fileBuffer: cloneBufferForTransfer(officeFile.buffer),
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `${officeFile.fileName.replace(/\.[^.]+$/, '')}.pdf`,
      };
      break;
    case 'errand-presets':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'errand-presets',
        documentId: primaryDoc.id,
        preset: everyday.errandPreset,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, everyday.errandPreset),
      };
      break;
    case 'passport-photo-sheet':
      if (passportPhoto === null) return;
      operation = {
        tool: 'passport-photo-sheet',
        photoMimeType: passportPhoto.mimeType,
        photoBuffer: cloneBufferForTransfer(passportPhoto.buffer),
        photoSize: everyday.passportPhotoSize,
        copiesCount: everyday.passportCopiesCount,
        drawCutGuides: everyday.passportCutGuides,
        outputFileName: `passport-photos-${everyday.passportPhotoSize}-a4.pdf`,
      };
      break;
    case 'letter-templates':
      operation = {
        tool: 'letter-templates',
        templateKind: everyday.letterKind,
        language: everyday.letterLanguage,
        recipientName: everyday.letterRecipient,
        organizationName: everyday.letterOrganization,
        senderName: everyday.letterSenderName,
        senderIdNumber: everyday.letterSenderId,
        senderJobTitle: everyday.letterSenderTitle,
        detailsText: everyday.letterDetails,
        dateText: getLocalIsoDate(),
        includeOfficialStamp: everyday.letterIncludeStamp,
        ...(signaturePng !== null
          ? { signaturePngBytes: cloneBufferForTransfer(signaturePng) }
          : {}),
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `${everyday.letterKind}-${everyday.letterLanguage}.pdf`,
      };
      break;
    case 'photo-to-text':
      if (photoForOcr === null) return;
      operation = {
        tool: 'photo-to-text',
        photoMimeType: photoForOcr.mimeType,
        photoBuffer: cloneBufferForTransfer(photoForOcr.buffer),
        language: everyday.photoOcrLanguage,
        allowRemoteModelDownload: everyday.photoOcrAllowDownload,
        outputFileName: 'photo-text.txt',
      };
      break;
    case 'application-packet': {
      const slotDocIds = everyday.packetSlots
        .map((s) => s.assignedDocId)
        .filter((id): id is DocumentId => id !== null);
      if (slotDocIds.length === 0) return;
      await loadNeeded(slotDocIds);
      operation = {
        tool: 'application-packet',
        packetTitle: everyday.packetTitle,
        slots: everyday.packetSlots,
        addBookmarks: everyday.packetAddBookmarks,
        outputFileName: sanitizeFileName(everyday.packetTitle || 'application-packet', '.pdf'),
      };
      break;
    }
    case 'find-duplicate-pages': {
      if (docs.length === 0) return;
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      const names = {} as Record<DocumentId, string>;
      for (const d of docs) names[d.id] = d.report.fileName;
      operation = {
        tool: 'find-duplicate-pages',
        documentIds: ids,
        fileNamesById: names,
        mode: everyday.dupMode,
        similarityThreshold: everyday.dupThreshold,
        outputFileName: 'deduplicated.pdf',
      };
      break;
    }
    case 'rescue-phone-photo':
      if (rescuedPhoto === null) return;
      operation = {
        tool: 'rescue-phone-photo',
        rectifiedImageBuffer: cloneBufferForTransfer(rescuedPhoto.buffer),
        mimeType: 'image/jpeg',
        enhanceContrast: true,
        outputFileName: rescuedPhoto.fileName,
      };
      break;
    case 'split-by-bookmarks':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'split-by-bookmarks',
        documentId: primaryDoc.id,
        includeFrontMatter: everyday.bookmarksIncludeFrontMatter,
        outputZipName: `${baseName}-chapters.zip`,
      };
      break;
    case 'fill-acroform':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'fill-acroform',
        documentId: primaryDoc.id,
        values: everyday.acroFormValues,
        exportMode: everyday.acroFormExportMode,
        outputBaseName: baseName,
      };
      break;
    case 'smart-signature-lines':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'smart-signature-lines',
        documentId: primaryDoc.id,
        mode: everyday.smartSigMode,
        placements: everyday.smartSigPlacements,
        ...(signaturePng !== null
          ? { signaturePngBytes: cloneBufferForTransfer(signaturePng) }
          : {}),
        includeDateStamp: everyday.smartSigIncludeDate,
        widthPt: everyday.smartSigWidthPt,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'signed-lines'),
      };
      break;
    case 'pdf-attachments':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'pdf-attachments',
        documentId: primaryDoc.id,
        mode: everyday.attachmentsMode,
        ...(everyday.attachmentsMode === 'attach'
          ? {
              attachmentsToAdd: attachmentUploads.map((a) => ({
                ...a,
                buffer: cloneBufferForTransfer(a.buffer),
              })),
            }
          : {}),
        outputFileName:
          everyday.attachmentsMode === 'attach'
            ? buildCleanOutputName(primaryDoc.report.fileName, 'with-attachments')
            : `${baseName}-attachments.zip`,
      };
      break;
    case 'fix-typo':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'fix-typo',
        documentId: primaryDoc.id,
        patches: everyday.typoPatches,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'fixed'),
      };
      break;
    case 'strip-hyperlinks':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'strip-hyperlinks',
        documentId: primaryDoc.id,
        outputFileName: `no-links-${primaryDoc.report.fileName}`,
      };
      break;
    case 'images-to-pdf':
      if (images.length === 0) return;
      operation = {
        tool: 'images-to-pdf',
        images: images.map((img) => ({ ...img, buffer: cloneBufferForTransfer(img.buffer) })),
        paperSize: options.paperSize,
        orientation: options.orientation,
        marginMm: options.marginMm,
        outputFileName: 'images-converted.pdf',
      };
      break;
    case 'camera-scanner':
      if (scannerFrames.length === 0) return;
      operation = {
        tool: 'camera-scanner',
        frames: scannerFrames.map((f) => ({ ...f, buffer: cloneBufferForTransfer(f.buffer) })),
        paperSize: campus.scannerPaperSize,
        outputFileName: 'scanned-notes.pdf',
      };
      break;
    case 'markdown-to-pdf':
      operation = {
        tool: 'markdown-to-pdf',
        markdown: campus.markdownText,
        direction: campus.markdownDirection,
        paperSize: campus.markdownPaperSize,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'study-notes.pdf',
      };
      break;
    case 'academic-cover':
      if (primaryDoc !== null) {
        await loadNeeded([primaryDoc.id]);
        compareCandidateId = primaryDoc.id;
      }
      operation = {
        tool: 'academic-cover',
        ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
        direction: campus.coverDirection,
        university: campus.coverUniversity,
        department: campus.coverDepartment,
        course: campus.coverCourse,
        title: campus.coverTitle,
        studentName: campus.coverStudentName,
        studentId: campus.coverStudentId,
        instructor: campus.coverInstructor,
        dateText: campus.coverDate,
        template: campus.coverTemplate,
        accentColorHex: campus.coverAccentColor,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        ...(coverLogo !== null
          ? {
              logoBytes: cloneBufferForTransfer(coverLogo.buffer),
              logoMimeType: coverLogo.mimeType,
            }
          : {}),
        outputFileName:
          primaryDoc !== null ? `covered-${primaryDoc.report.fileName}` : 'academic-cover.pdf',
      };
      break;
    case 'merge': {
      if (workspacePages.length === 0) return;
      await loadNeeded(workspacePages.map((p) => p.documentId));
      const titles = {} as Record<DocumentId, string>;
      for (const d of docs) titles[d.id] = d.report.fileName;
      compareCandidateId = docs[0]?.id ?? null;
      operation = {
        tool: 'merge',
        pages: workspacePages,
        preserveOutline: options.preserveOutline,
        documentTitles: titles,
        outputFileName: 'merged.pdf',
      };
      break;
    }
    case 'organize': {
      if (primaryDoc === null) return;
      const docOnlyPages = workspacePages.filter((p) => p.documentId === primaryDoc.id);
      if (docOnlyPages.length === 0) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'organize',
        documentId: primaryDoc.id,
        pages: docOnlyPages,
        outputFileName: `organized-${primaryDoc.report.fileName}`,
      };
      break;
    }
    case 'split': {
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      const mode =
        options.splitKind === 'ranges'
          ? ({ kind: 'ranges', expression: options.splitRangeExpr } as const)
          : options.splitKind === 'every-n'
            ? ({ kind: 'every-n', interval: options.splitInterval } as const)
            : ({ kind: 'extract-all' } as const);
      operation = {
        tool: 'split',
        documentId: primaryDoc.id,
        mode,
        outputAsZip: options.splitAsZip,
        outputBaseName: baseName,
      };
      break;
    }
    case 'compress':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'compress',
        documentId: primaryDoc.id,
        profile: COMPRESSION_PRESETS[options.compressionPreset],
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'compressed'),
      };
      break;
    case 'flatten':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'flatten',
        documentId: primaryDoc.id,
        flattenForms: options.flattenForms,
        flattenAnnotations: options.flattenAnnotations,
        removeScripts: options.removeScripts,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'locked'),
      };
      break;
    case 'metadata':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = wipeMetadata
        ? {
            tool: 'metadata',
            documentId: primaryDoc.id,
            mode: 'wipe-all',
            outputFileName: `privacy-clean-${primaryDoc.report.fileName}`,
          }
        : {
            tool: 'metadata',
            documentId: primaryDoc.id,
            mode: 'update',
            metadata: {
              title: options.metaTitle,
              author: options.metaAuthor,
              subject: options.metaSubject,
              keywords: options.metaKeywords
                .split(',')
                .map((k) => k.trim())
                .filter((k) => k.length > 0),
            },
            outputFileName: `metadata-${primaryDoc.report.fileName}`,
          };
      break;
    case 'pdf-to-images':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'pdf-to-images',
        documentId: primaryDoc.id,
        format: options.exportImageFormat,
        quality: 0.9,
        dpi: options.exportImageDpi,
        outputAsZip: options.exportImagesAsZip,
        outputBaseName: baseName,
      };
      break;
    case 'encrypt':
      if (primaryDoc === null) return;
      if (
        options.userPassword.trim() === '' ||
        options.userPassword !== options.confirmUserPassword
      ) {
        setErrorMsg(
          isAr
            ? 'أدخل كلمة مرور الفتح وطابقها في حقل التأكيد.'
            : 'Enter an open password and confirm it identically.',
        );
        return;
      }
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'encrypt',
        documentId: primaryDoc.id,
        userPassword: options.userPassword,
        ownerPassword: options.ownerPassword,
        permissions: options.permissions,
        outputFileName: `encrypted-${primaryDoc.report.fileName}`,
      };
      break;
    case 'unlock':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'unlock',
        documentId: primaryDoc.id,
        password: options.unlockPassword,
        outputFileName: `unlocked-${primaryDoc.report.fileName}`,
      };
      break;
    case 'watermark-and-number':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'watermark-and-number',
        documentId: primaryDoc.id,
        arabicFontBytes:
          arabicFontBuffer !== null ? cloneBufferForTransfer(arabicFontBuffer) : new ArrayBuffer(0),
        ...(options.watermarkText.trim().length > 0
          ? {
              watermark: {
                text: options.watermarkText,
                fontSize: options.watermarkFontSize,
                opacity: options.watermarkOpacity,
                position: options.watermarkPosition,
                colorRgb: [0.35, 0.35, 0.45] as const,
              },
            }
          : {}),
        ...(options.enablePageNumbers
          ? {
              pageNumbers: {
                startAt: 1,
                format: options.pageNumberFormat,
                template: options.pageNumberTemplate,
                fontSize: 11,
                marginBottomPt: 22,
              },
            }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'watermarked'),
      };
      break;
    case 'nup-handout':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'nup-handout',
        documentId: primaryDoc.id,
        slidesPerPage: campus.nupSlidesPerPage,
        includeNotesLines: campus.nupIncludeNotes,
        orientation: campus.nupOrientation,
        rtlOrder: campus.nupRtlOrder,
        includeSlideNumbers: campus.nupIncludeSlideNumbers,
        trimHeaderPercent: campus.nupTrimHeaderPercent,
        deduplicateRevealSlides: campus.nupDeduplicateReveals,
        outputFileName: `handout-${String(campus.nupSlidesPerPage)}up-${primaryDoc.report.fileName}`,
      };
      break;
    case 'invert-dark-slides':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'invert-dark-slides',
        documentId: primaryDoc.id,
        autoDetectOnlyDark: campus.invertOnlyDark,
        dpi: campus.invertDpi,
        outputFileName: `print-light-${primaryDoc.report.fileName}`,
      };
      break;
    case 'auto-crop':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'auto-crop',
        documentId: primaryDoc.id,
        paddingPt: campus.cropPaddingPt,
        whiteThreshold: campus.cropWhiteThreshold,
        uniformCropAllPages: campus.cropUniformAllPages,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cropped'),
      };
      break;
    case 'insert-note-pages':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'insert-note-pages',
        documentId: primaryDoc.id,
        pattern: campus.notePattern,
        mode: campus.noteInsertMode,
        interval: campus.noteInterval,
        outputFileName: `notes-${primaryDoc.report.fileName}`,
      };
      break;
    case 'extract-annotated':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'extract-annotated',
        documentId: primaryDoc.id,
        outputFileName: `highlighted-${primaryDoc.report.fileName}`,
      };
      break;
    case 'normalize-pages':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'normalize-pages',
        documentId: primaryDoc.id,
        targetSize: campus.normalizeTargetSize,
        orientation: campus.normalizeOrientation,
        marginMm: campus.normalizeMarginMm,
        outputFileName: `normalized-${campus.normalizeTargetSize}-${primaryDoc.report.fileName}`,
      };
      break;
    case 'compress-target-size':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'compress-target-size',
        documentId: primaryDoc.id,
        targetMaxBytes: Math.round(campus.targetSizeMb * 1_000_000),
        stripMetadata: campus.targetStripMetadata,
        includeArchiveCopy: campus.targetIncludeArchiveCopy,
        autoSplitOnCapMiss: campus.targetAutoSplitIfOver,
        outputFileName: `under-${String(campus.targetSizeMb)}mb-${primaryDoc.report.fileName}`,
      };
      break;
    case 'edit-bookmarks':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'edit-bookmarks',
        documentId: primaryDoc.id,
        bookmarks: campus.bookmarks,
        outputFileName: `bookmarked-${primaryDoc.report.fileName}`,
      };
      break;
    case 'mixed-numbering':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'mixed-numbering',
        documentId: primaryDoc.id,
        skipFirstPages: campus.mixedSkipFirst,
        frontMatterEndPage: campus.mixedFrontMatterEnd,
        frontMatterStyle: campus.mixedFrontStyle,
        mainDigitStyle: campus.mixedMainDigits,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `numbered-${primaryDoc.report.fileName}`,
      };
      break;
    case 'sign-handwritten':
      if (primaryDoc === null) return;
      if (signaturePng === null) {
        setErrorMsg(isAr ? 'ارسم توقيعك أو ارفع PNG أولاً.' : 'Draw or upload a signature first.');
        return;
      }
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'sign-handwritten',
        documentId: primaryDoc.id,
        signaturePngBytes: cloneBufferForTransfer(signaturePng),
        pageNumber: campus.sigPageNumber,
        placement: campus.sigPlacement,
        widthPt: campus.sigWidthPt,
        includeDateStamp: campus.sigIncludeDate,
        isRtl: isAr,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'signed'),
      };
      break;
    case 'arabic-text-fixer':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'arabic-text-fixer',
        documentId: primaryDoc.id,
        reverseVisualRtlRuns: campus.arabicReverseVisual,
        outputFormat: campus.arabicOutputFormat,
        outputFileName: `${baseName}-fixed.${campus.arabicOutputFormat}`,
      };
      break;
    case 'offline-ocr':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'offline-ocr',
        documentId: primaryDoc.id,
        language: campus.ocrLanguage,
        dpi: campus.ocrDpi,
        allowRemoteModelDownload: campus.ocrAllowDownload,
        ...(campus.ocrHighAccuracy ? { modelQuality: 'best' as const } : {}),
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `searchable-${primaryDoc.report.fileName}`,
      };
      break;
    case 'remove-blank-pages':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'remove-blank-pages',
        documentId: primaryDoc.id,
        whiteRatioThreshold: campus.blankWhiteRatio,
        outputFileName: `no-blanks-${primaryDoc.report.fileName}`,
      };
      break;
    case 'extract-images':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'extract-images', documentId: primaryDoc.id, outputBaseName: baseName };
      break;
    case 'pdf-to-word':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'pdf-to-word', documentId: primaryDoc.id, outputFileName: `${baseName}.docx` };
      break;
    case 'extract-tables-csv':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'extract-tables-csv',
        documentId: primaryDoc.id,
        format: campus.tablesFormat,
        outputFileName: `${baseName}-tables.${campus.tablesFormat}`,
      };
      break;
    case 'pdf-to-powerpoint':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'pdf-to-powerpoint', documentId: primaryDoc.id, outputFileName: `${baseName}.pptx` };
      break;
    case 'visual-diff':
      if (firstDoc === undefined || secondDoc === undefined) {
        setErrorMsg(isAr ? 'ارفع ملفي PDF للمقارنة.' : 'Load two PDF files to compare.');
        return;
      }
      await loadNeeded([firstDoc.id, secondDoc.id]);
      operation = {
        tool: 'visual-diff',
        documentAId: firstDoc.id,
        documentBId: secondDoc.id,
        outputFileName: `visual-diff-${baseName}.pdf`,
      };
      break;
    case 'true-redaction':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'true-redaction',
        documentId: primaryDoc.id,
        boxes: campus.redactionBoxes,
        dpi: campus.redactionDpi,
        keepText: campus.redactionKeepText,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'redacted'),
      };
      break;
    case 'print-preflight':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'print-preflight', documentId: primaryDoc.id };
      break;
    case 'strip-header-footer':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'strip-header-footer',
        documentId: primaryDoc.id,
        topMm: campus.stripTopMm,
        bottomMm: campus.stripBottomMm,
        leftMm: campus.stripLeftMm,
        rightMm: campus.stripRightMm,
        whiteoutInsteadOfCrop: campus.stripWhiteout,
        outputFileName: `trimmed-${primaryDoc.report.fileName}`,
      };
      break;
    case 'share-safe-preset':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'share-safe-preset',
        documentId: primaryDoc.id,
        watermarkText: campus.shareWatermarkText,
        ownerPassword: campus.shareOwnerPassword,
        stripAttachments: campus.shareStripAttachments,
        removeHidden: campus.shareRemoveHidden,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `share-safe-${primaryDoc.report.fileName}`,
      };
      break;
    case 'browser-batch': {
      if (docs.length === 0) return;
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      const names = {} as Record<DocumentId, string>;
      for (const d of docs) names[d.id] = d.report.fileName;
      operation = {
        tool: 'browser-batch',
        documentIds: ids,
        fileNamesById: names,
        action: stage5.batchAction,
        namePattern: stage5.batchNamePattern,
        outputZipName: `batch-${stage5.batchAction}.zip`,
      };
      break;
    }
    case 'collate-duplex':
      if (firstDoc === undefined || secondDoc === undefined) {
        setErrorMsg(
          isAr ? 'ارفع ملفي الأمام والخلف أولاً.' : 'Load both Fronts and Backs PDFs first.',
        );
        return;
      }
      await loadNeeded([firstDoc.id, secondDoc.id]);
      operation = {
        tool: 'collate-duplex',
        frontsDocumentId: firstDoc.id,
        backsDocumentId: secondDoc.id,
        reverseBacks: stage5.collateReverseBacks,
        outputFileName: buildCleanOutputName(firstDoc.report.fileName, 'collated'),
      };
      break;
    case 'group-project-merge':
      if (docs.length === 0) return;
      await loadNeeded(docs.map((d) => d.id));
      operation = {
        tool: 'group-project-merge',
        members: docs.map((d, idx) => {
          const customName = stage5.groupMemberNames[d.id]?.trim() ?? '';
          const fallbackName = d.report.fileName.replace(/\.pdf$/i, '');
          return {
            documentId: d.id,
            memberName: customName.length > 0 ? customName : fallbackName,
            sectionTitle:
              customName.length > 0 ? customName : `Part ${String(idx + 1)} — ${fallbackName}`,
          };
        }),
        projectTitle: stage5.groupProjectTitle,
        addContinuousNumbers: stage5.groupContinuousNumbers,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'group-project-merged.pdf',
      };
      break;
    case 'highlights-to-notes':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'highlights-to-notes',
        documentId: primaryDoc.id,
        outputBaseName: baseName,
      };
      break;
    case 'lms-submission-check':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'lms-submission-check',
        documentId: primaryDoc.id,
        fileName: primaryDoc.report.fileName,
        maxSizeMb: stage5.lmsMaxSizeMb,
        requireA4: stage5.lmsRequireA4,
      };
      break;
    case 'thesis-wizard':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'thesis-wizard',
        documentId: primaryDoc.id,
        direction: stage5.thesisDirection,
        template: stage5.thesisTemplate,
        accentColorHex: stage5.thesisAccentColor,
        university: stage5.thesisUniversity,
        department: stage5.thesisDepartment,
        title: stage5.thesisTitle,
        studentName: stage5.thesisStudentName,
        studentId: stage5.thesisStudentId,
        supervisor: stage5.thesisSupervisor,
        dateText: stage5.thesisDate,
        includeDeclarationPage: stage5.thesisIncludeDeclaration,
        declarationText: stage5.thesisDeclarationText,
        includeBilingualAbstract: stage5.thesisIncludeBilingualAbstract,
        abstractArabic: stage5.thesisAbstractArabic,
        abstractEnglish: stage5.thesisAbstractEnglish,
        includeTocPage: stage5.thesisIncludeToc,
        chapters: stage5.thesisChapters,
        frontMatterStyle: stage5.thesisFrontStyle,
        mainDigitStyle: stage5.thesisMainDigits,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'thesis-ready'),
      };
      break;
    case 'exam-builder': {
      if (docs.length === 0) return;
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      operation = {
        tool: 'exam-builder',
        documentIds: ids,
        examTitle: stage6.examTitle,
        courseCode: stage6.examCourseCode,
        includeVersionB: stage6.examIncludeVersionB,
        addStudentHeaderBox: stage6.examStudentHeaderBox,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputBaseName: stage6.examTitle.trim() || baseName,
      };
      break;
    }
    case 'class-list-personalize':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'class-list-personalize',
        documentId: primaryDoc.id,
        csvText: stage6.classRosterCsv,
        includeQrCode: stage6.classIncludeQr,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputZipName: `${baseName}-class-copies.zip`,
      };
      break;
    case 'tap-to-grade':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'tap-to-grade',
        documentId: primaryDoc.id,
        marks: stage6.gradeMarks,
        addSummaryPage: stage6.gradeAddSummaryPage,
        studentLabel: stage6.gradeStudentLabel,
        studentIdForRoster: stage6.gradeStudentIdForRoster,
        rosterCsvText: stage6.gradeRosterCsv,
        rosterColumnName: stage6.gradeRosterColumn,
        rubricRows: stage6.gradeRubricRows,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'graded'),
      };
      break;
    case 'bubble-answer-sheet':
      operation = {
        tool: 'bubble-answer-sheet',
        examTitle: stage6.bubbleExamTitle,
        questionCount: stage6.bubbleQuestionCount,
        choicesPerQuestion: stage6.bubbleChoices,
        qrPayload: stage6.bubbleQrPayload,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'omr-bubble-sheet.pdf',
      };
      break;
    case 'accessible-handout':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'accessible-handout',
        documentId: primaryDoc.id,
        mode: stage6.accessibleMode,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'large-print'),
      };
      break;
    case 'redact-by-search':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'redact-by-search',
        documentId: primaryDoc.id,
        patternsText: stage6.redactSearchPatterns,
        caseSensitive: stage6.redactCaseSensitive,
        ...(stage6.redactExcludedIndices.length > 0
          ? { excludedMatchIndices: stage6.redactExcludedIndices }
          : {}),
        dpi: stage6.redactSearchDpi,
        keepText: stage6.redactSearchKeepText,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'redacted'),
      };
      break;
    case 'per-page-qr':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'per-page-qr',
        documentId: primaryDoc.id,
        linksText: stage6.perPageQrLinks,
        placement: stage6.perPageQrPlacement,
        sizeMm: stage6.perPageQrSizeMm,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'qr-handout'),
      };
      break;
    case 'signin-sheet-generator':
      operation = {
        tool: 'signin-sheet-generator',
        title: stage6.signInTitle,
        dateText: stage6.signInDate,
        direction: stage6.signInDirection,
        rosterText: stage6.signInRoster,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'attendance-signin-sheet.pdf',
      };
      break;
    case 'split-submissions':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'split-submissions',
        documentId: primaryDoc.id,
        dropSeparatorSheets: stage6.splitDropSeparators,
        outputBaseName: baseName,
      };
      break;
    case 'bibtex-references':
      if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'bibtex-references',
        ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
        bibOrRisText: stage5.bibText,
        style: stage5.bibStyle,
        language: stage5.bibLanguage,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName:
          primaryDoc !== null
            ? buildCleanOutputName(primaryDoc.report.fileName, 'with-references')
            : `references-${stage5.bibStyle}.pdf`,
      };
      break;
    case 'chapter-word-count':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'chapter-word-count',
        documentId: primaryDoc.id,
        wordLimitPerChapter: stage5.wcLimitPerChapter,
        excludeCoverPages: stage5.wcExcludeCover,
        excludeLastPages: stage5.wcExcludeLast,
        outputBaseName: baseName,
      };
      break;
    case 'highlights-to-quiz':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'highlights-to-quiz',
        documentId: primaryDoc.id,
        title: stage5.quizTitle,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'quiz'),
      };
      break;
    case 'anonymous-marking': {
      if (docs.length === 0) return;
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      const names = {} as Record<DocumentId, string>;
      for (const d of docs) names[d.id] = d.report.fileName;
      operation = {
        tool: 'anonymous-marking',
        documentIds: ids,
        fileNamesById: names,
        codePrefix: stage6.anonCodePrefix,
        maskTopRatio: stage6.anonMaskTopRatio,
        maskHeightRatio: stage6.anonMaskHeightRatio,
        rotatedPageStrategy: stage6.anonRotatedStrategy,
        outputZipName: 'anonymous-marking-pack.zip',
      };
      break;
    }
    case 'practice-paper':
      operation = {
        tool: 'practice-paper',
        kind: stage6.practiceKind,
        paperSize: stage6.practicePaperSize,
        pageCount: stage6.practicePageCount,
        title: stage6.practiceTitle,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `${stage6.practiceKind}-${stage6.practicePaperSize.toLowerCase()}.pdf`,
      };
      break;
    case 'source-linked-citations':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'source-linked-citations',
        documentId: primaryDoc.id,
        contextChars: stage5.citationContextChars,
        outputBaseName: baseName,
      };
      break;
    case 'image-occlusion-cards':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'image-occlusion-cards',
        documentId: primaryDoc.id,
        masks: stage5.occlusionMasks,
        deckTitle: stage5.occlusionDeckTitle,
        exportAnkiZip: stage5.occlusionExportAnkiZip,
        outputBaseName: baseName,
      };
      break;
    case 'thesis-consistency-check':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'thesis-consistency-check',
        documentId: primaryDoc.id,
        outputBaseName: baseName,
      };
      break;
    case 'arabic-tech-glossary':
      if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'arabic-tech-glossary',
        ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
        title: stage5.glossaryTitle,
        entries: stage5.glossaryEntries,
        autoExtractFromPdf: stage5.glossaryAutoExtract,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputBaseName: 'technical-glossary',
      };
      break;
    case 'reading-queue-builder':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'reading-queue-builder',
        documentId: primaryDoc.id,
        wordsPerMinute: stage5.readingWpm,
        targetMinutes: stage5.readingTargetMinutes,
        startPage1: stage5.readingStartPage,
        excludeLastRefPages: stage5.readingExcludeRefPages,
        outputBaseName: baseName,
      };
      break;
    case 'submission-receipt':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'submission-receipt',
        documentId: primaryDoc.id,
        fileName: primaryDoc.report.fileName,
        courseName: stage5.receiptCourseName,
        maxSizeMb: stage5.lmsMaxSizeMb,
        requireA4: stage5.lmsRequireA4,
        outputBaseName: baseName,
      };
      break;
    case 'citation-crosscheck':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'citation-crosscheck',
        documentId: primaryDoc.id,
        outputBaseName: baseName,
      };
      break;
    case 'thesis-format-check':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'thesis-format-check',
        documentId: primaryDoc.id,
        rules: stage5.formatRules,
        outputBaseName: baseName,
      };
      break;
    case 'cheat-sheet-builder':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'cheat-sheet-builder',
        documentId: primaryDoc.id,
        boxes: stage5.cheatSheetBoxes,
        columns: stage5.cheatSheetColumns,
        title: stage5.cheatSheetTitle,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cheat-sheet'),
      };
      break;
    case 'course-pack-builder': {
      if (docs.length === 0) return;
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      const names = {} as Record<DocumentId, string>;
      for (const d of docs) names[d.id] = d.report.fileName;
      operation = {
        tool: 'course-pack-builder',
        documentIds: ids,
        fileNamesById: names,
        courseTitle: stage5.coursePackTitle,
        semesterLabel: stage5.coursePackSemester,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'course-pack.pdf',
      };
      break;
    }
    case 'clean-notebook-scans':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'clean-notebook-scans',
        documentId: primaryDoc.id,
        removeColoredGrid: stage5.notebookRemoveGrid,
        darkenInkStrength: stage5.notebookDarkenStrength,
        dpi: stage5.notebookDpi,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cleaned-notes'),
      };
      break;
    case 'past-paper-selftest':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'past-paper-selftest',
        documentId: primaryDoc.id,
        answerBoxes: stage5.pastPaperBoxes,
        bundleAnswerKeyZip: stage5.pastPaperBundleKeyZip,
        outputBaseName: baseName,
      };
      break;
    case 'question-bank-exam':
      operation = {
        tool: 'question-bank-exam',
        questions: stage6.qbSelectedQuestions,
        examTitle: stage6.qbExamTitle,
        courseCode: stage6.qbCourseCode,
        direction: stage6.qbDirection,
        includeVersionB: stage6.qbIncludeVersionB,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputBaseName: stage6.qbCourseCode.trim() || 'exam',
      };
      break;
    case 'grade-report-pdf':
      operation = {
        tool: 'grade-report-pdf',
        marksCsvText: stage6.gradeReportCsv,
        courseTitle: stage6.gradeReportCourse,
        passThresholdPercent: stage6.gradeReportPassPct,
        maxScore: stage6.gradeReportMaxScore,
        ...(stage6.gradeReportScoreCol !== null
          ? { scoreColumnIndex: stage6.gradeReportScoreCol }
          : {}),
        missingPolicy: stage6.gradeReportMissingPolicy,
        outputFileName: 'department-grade-report.pdf',
      };
      break;
    case 'attendance-from-scan':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'attendance-from-scan',
        documentId: primaryDoc.id,
        rosterCsvText: stage6.attendScanRoster,
        rowsPerPage: stage6.attendScanRowsPerPage,
        direction: stage6.attendScanDirection,
        outputBaseName: baseName,
      };
      break;
    case 'report-card-merge':
      operation = {
        tool: 'report-card-merge',
        studentsCsvText: stage6.reportCardCsv,
        schoolName: stage6.reportCardSchool,
        termLabel: stage6.reportCardTerm,
        language: stage6.reportCardLang,
        introTemplate: stage6.reportCardIntro,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputZipName: 'student-report-cards.zip',
      };
      break;
    case 'omr-bubble-reader':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'omr-bubble-reader',
        documentId: primaryDoc.id,
        questionCount: stage6.omrReadQuestionCount,
        choicesPerQuestion: stage6.omrReadChoices,
        answerKeyText: stage6.omrAnswerKeyText,
        outputBaseName: baseName,
      };
      break;
    case 'moderate-rubric-grading':
      operation = {
        tool: 'moderate-rubric-grading',
        markerACsv: stage6.modMarkerACsv,
        markerBCsv: stage6.modMarkerBCsv,
        tolerancePoints: stage6.modTolerancePoints,
        resolutionStrategy: stage6.modStrategy,
        outputBaseName: 'moderation-audit',
      };
      break;
    case 'private-feedback-return': {
      if (docs.length === 0) return;
      const currentKey = computeFeedbackApprovalKey(
        docs.map((d) => ({ id: d.id, fileName: d.report.fileName })),
        stage6.feedbackMappingCsv,
        stage6.feedbackExcludedCodes,
        stage6.feedbackNote,
      );
      if (!stage6.feedbackHandoffConfirmed || stage6.feedbackApprovalKey !== currentKey) {
        setErrorMsg(
          isAr
            ? 'يرجى تأكيد مطابقة المستلمين بعد آخر تعديل قبل تصدير التغذية الراجعة.'
            : 'Please re-confirm recipient matches after your latest edit before exporting feedback.',
        );
        return;
      }
      const ids = docs.map((d) => d.id);
      await loadNeeded(ids);
      const names = {} as Record<DocumentId, string>;
      for (const d of docs) names[d.id] = d.report.fileName;
      operation = {
        tool: 'private-feedback-return',
        documentIds: ids,
        fileNamesById: names,
        mappingCsvText: stage6.feedbackMappingCsv,
        feedbackNote: stage6.feedbackNote,
        excludedCodes: stage6.feedbackExcludedCodes,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputZipName: 'student-private-feedback.zip',
      };
      break;
    }
    case 'verify-scanned-split':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'verify-scanned-split',
        documentId: primaryDoc.id,
        expectedSubmissionsCount: stage6.verifySplitExpectedCount,
        expectedPagesPerPaper: stage6.verifySplitExpectedPages,
        codePrefix: stage6.verifySplitCodePrefix,
        outputBaseName: baseName,
      };
      break;
    case 'accessible-exam-variants':
      operation = {
        tool: 'accessible-exam-variants',
        questions: stage6.qbSelectedQuestions,
        examTitle: stage6.qbExamTitle,
        courseCode: stage6.qbCourseCode,
        direction: stage6.qbDirection,
        variants: stage6.accessibleVariants,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputBaseName: stage6.qbCourseCode.trim() || 'exam',
      };
      break;
    case 'ministry-plan-template':
      operation = {
        tool: 'ministry-plan-template',
        planKind: stage6.ministryPlanKind,
        language: stage6.ministryPlanLang,
        schoolName: stage6.ministrySchool,
        teacherName: stage6.ministryTeacher,
        subjectName: stage6.ministrySubject,
        gradeLevel: stage6.ministryGrade,
        unitOrWeekTitle: stage6.ministryUnitOrWeek,
        rows: stage6.ministryRows,
        homeworkNote: stage6.ministryHomework,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: `${stage6.ministryPlanKind}-${stage6.ministryPlanLang}.pdf`,
      };
      break;
    case 'exam-room-labels':
      operation = {
        tool: 'exam-room-labels',
        rosterCsvText: stage6.roomRosterCsv,
        roomName: stage6.roomName,
        examTitle: stage6.roomExamTitle,
        direction: stage6.roomDirection,
        includeSeatingPlan: stage6.roomIncludePlan,
        seatsPerRow: stage6.roomSeatsPerRow,
        ...(arabicFontBuffer !== null
          ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) }
          : {}),
        outputFileName: 'exam-room-labels-and-plan.pdf',
      };
      break;
    case 'bleed-crop-marks':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'bleed-crop-marks',
        documentId: primaryDoc.id,
        bleedMm: designer.bleedMm,
        markLengthMm: designer.markLengthMm,
        includeRegistrationMarks: designer.includeRegMarks,
        bleedFillMode: designer.bleedFillMode,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'bleed-marks'),
      };
      break;
    case 'color-preflight':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'color-preflight', documentId: primaryDoc.id, outputBaseName: baseName };
      break;
    case 'font-inspector':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'font-inspector', documentId: primaryDoc.id, outputBaseName: baseName };
      break;
    case 'export-svg-png':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'export-svg-png',
        documentId: primaryDoc.id,
        format: designer.exportFormat,
        dpi: designer.exportDpi,
        pageRangeExpr: designer.exportPageRange,
        outputBaseName: baseName,
      };
      break;
    case 'step-and-repeat':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'step-and-repeat',
        documentId: primaryDoc.id,
        sourcePageNumber: designer.stepSourcePage,
        sheetSize: designer.stepSheetSize,
        gapMm: designer.stepGapMm,
        drawCropMarks: designer.stepCropMarks,
        outputFileName: buildCleanOutputName(
          primaryDoc.report.fileName,
          `step-repeat-${designer.stepSheetSize.toLowerCase()}`,
        ),
      };
      break;
    case 'ink-coverage-check':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'ink-coverage-check',
        documentId: primaryDoc.id,
        maxTacPercent: designer.inkMaxTacPercent,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'ink-coverage'),
      };
      break;
    case 'cmyk-soft-proof':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'cmyk-soft-proof',
        documentId: primaryDoc.id,
        profile: designer.softProofProfile,
        simulatePaperWhite: designer.softProofPaperWhite,
        dpi: designer.softProofDpi,
        outputFileName: buildCleanOutputName(
          primaryDoc.report.fileName,
          `softproof-${designer.softProofProfile}`,
        ),
      };
      break;
    case 'low-res-map':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'low-res-map',
        documentId: primaryDoc.id,
        minPpi: designer.lowResMinPpi,
        outputBaseName: baseName,
      };
      break;
    case 'rich-black-overprint':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'rich-black-overprint',
        documentId: primaryDoc.id,
        maxSmallTextPt: designer.richBlackMaxTextPt,
        outputBaseName: baseName,
      };
      break;
    case 'pdfx-preflight':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'pdfx-preflight',
        documentId: primaryDoc.id,
        targetStandard: designer.pdfXTarget,
        outputBaseName: baseName,
      };
      break;
    case 'transparency-report':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'transparency-report',
        documentId: primaryDoc.id,
        outputBaseName: baseName,
      };
      break;
    case 'grid-guides-overlay':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'grid-guides-overlay',
        documentId: primaryDoc.id,
        marginMm: designer.guideMarginMm,
        columns: designer.guideColumns,
        gutterMm: designer.guideGutterMm,
        baselinePt: designer.guideBaselinePt,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'guides'),
      };
      break;
    case 'portfolio-builder':
      if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'portfolio-builder',
        ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
        ...(portfolioImages.length > 0
          ? {
              images: portfolioImages.map((img) => ({
                ...img,
                buffer: cloneBufferForTransfer(img.buffer),
              })),
            }
          : {}),
        title: designer.portfolioTitle,
        subtitle: designer.portfolioSubtitle,
        columns: designer.portfolioColumns,
        orientation: designer.portfolioOrientation,
        outputFileName: 'design-portfolio.pdf',
      };
      break;
    case 'client-proof-sheet':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'client-proof-sheet',
        documentId: primaryDoc.id,
        clientName: designer.proofClientName,
        projectTitle: designer.proofProjectTitle,
        jobCode: designer.proofJobCode,
        outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'client-proof'),
      };
      break;
    case 'page-box-inspector':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'page-box-inspector',
        documentId: primaryDoc.id,
        outputBaseName: baseName,
      };
      break;
    case 'bleed-coverage-check':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'bleed-coverage-check',
        documentId: primaryDoc.id,
        bleedBandMm: designer.bleedCheckBandMm,
        outputBaseName: baseName,
      };
      break;
    case 'plate-separations':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'plate-separations',
        documentId: primaryDoc.id,
        plates: designer.sepPlates,
        pageNumber: designer.sepPageNumber,
        outputBaseName: baseName,
      };
      break;
    case 'hairline-finder':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'hairline-finder',
        documentId: primaryDoc.id,
        minStrokePt: designer.hairlineMinPt,
        outputBaseName: baseName,
      };
      break;
    case 'translated-layout-check': {
      const docA = docs[0];
      const docB = docs[1];
      if (docA === undefined || docB === undefined) return;
      await loadNeeded([docA.id, docB.id]);
      operation = {
        tool: 'translated-layout-check',
        documentAId: docA.id,
        documentBId: docB.id,
        outputBaseName: baseName,
      };
      break;
    }
    case 'extract-vector-region':
      if (primaryDoc === null || designer.vectorRegionBox === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'extract-vector-region',
        documentId: primaryDoc.id,
        regionBox: designer.vectorRegionBox,
        outputBaseName: baseName,
      };
      break;
    case 'typography-audit':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = { tool: 'typography-audit', documentId: primaryDoc.id, outputBaseName: baseName };
      break;
    case 'print-handoff-package':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'print-handoff-package',
        documentId: primaryDoc.id,
        fileName: primaryDoc.report.fileName,
        jobName: designer.handoffJobName,
        clientName: designer.handoffClientName,
        pressStock: designer.handoffPressStock,
        outputZipName: `${baseName}-print-handoff.zip`,
      };
      break;
    case 'export-spreads':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'export-spreads',
        documentId: primaryDoc.id,
        rtlReadingOrder: designer.spreadsRtl,
        firstPageSoloCover: designer.spreadsSoloCover,
        outputMode: designer.spreadsOutputMode,
        dpi: designer.spreadsDpi,
        outputBaseName: baseName,
      };
      break;
    case 'extract-palette':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      operation = {
        tool: 'extract-palette',
        documentId: primaryDoc.id,
        pageNumber: designer.palettePageNumber,
        maxColors: designer.paletteMaxColors,
        outputBaseName: baseName,
      };
      break;
    case 'run-pipeline':
      if (primaryDoc === null) return;
      await loadNeeded([primaryDoc.id]);
      compareCandidateId = primaryDoc.id;
      operation = {
        tool: 'run-pipeline',
        documentId: primaryDoc.id,
        steps: campus.pipelineSteps,
        outputFileName: `pipeline-${primaryDoc.report.fileName}`,
      };
      break;
  }

  return { operation, compareCandidateId };
}
