import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { getDeviceCapabilities } from '@core/device/capabilities';
import { runDesktopBatchFolder } from '@core/desktop/tauriBatchBridge';
import { COMPRESSION_PRESETS } from '@core/engines/wasm/compressionProfiles';
import { documentStore } from '@core/memory/opfsStorage';
import { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import { cloneBufferForTransfer } from '@core/memory/transferables';
import { PdfThumbnailRenderer } from '@core/rendering/thumbnailRenderer';
import {
  asDocumentId,
  asJobId,
  type DocumentId,
  type ImageInputItem,
  type JobId,
  type OperationResult,
  type PageReference,
  type PageRotation,
  type PdfInspectionReport,
  type SupportedImageMime,
} from '@core/types';
import type { DesktopBatchProgress } from '@core/types.v2';
import type { ActiveWorkspaceTool, UnifiedToolOperation } from '@core/types.unified';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { offlineGuard, type OfflineGuardState } from '@pwa/offlineGuard';
import { InspectionAlerts } from '@ui/components/InspectionAlerts';
import { PrivacyBadge } from '@ui/components/PrivacyBadge';
import { ResultCard } from '@ui/components/ResultCard';
import { ToolPanel, type ToolOptionsState } from '@ui/components/ToolPanel';

interface LoadedDocument {
  readonly id: DocumentId;
  readonly report: PdfInspectionReport;
  readonly storage: 'memory' | 'opfs';
  readonly memoryBuffer?: ArrayBuffer;
}

const THEME_STORAGE_KEY = 'pdftoolbox.theme';

const INITIAL_OPTIONS: ToolOptionsState = {
  preserveOutline: true,
  splitKind: 'ranges',
  splitRangeExpr: '1-1',
  splitInterval: 2,
  splitAsZip: true,
  compressionPreset: 'balanced',
  flattenForms: true,
  flattenAnnotations: true,
  removeScripts: true,
  metaTitle: '',
  metaAuthor: '',
  metaSubject: '',
  metaKeywords: '',
  paperSize: 'A4',
  orientation: 'auto',
  marginMm: 10,
  exportImageFormat: 'image/png',
  exportImageDpi: 150,
  exportImagesAsZip: true,
  userPassword: '',
  ownerPassword: '',
  unlockPassword: '',
  permissions: {
    allowPrinting: true,
    allowCopying: false,
    allowModifying: false,
    allowAnnotations: false,
  },
  watermarkText: '',
  watermarkPosition: 'diagonal',
  watermarkOpacity: 0.25,
  watermarkFontSize: 42,
  enablePageNumbers: true,
  pageNumberFormat: 'arabic-indic',
  pageNumberTemplate: 'صفحة {n} من {total}',
  arabicFontName: null,
  batchInputDir: '',
  batchOutputDir: '',
  batchRecursive: true,
  batchOperationKind: 'compress',
};

function resolveInitialTheme(): 'dark' | 'light' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore restricted storage
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function makeJobId(): JobId {
  return asJobId(`job-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const { locale, dict, toggleLocale } = useI18n();
  const isAr = locale === 'ar';

  const capabilities = useMemo(() => getDeviceCapabilities(), []);
  const thumbnailCache = useMemo(
    () => new ThumbnailLruCache(capabilities.thumbnailCacheLimit),
    [capabilities.thumbnailCacheLimit],
  );
  const thumbnailRenderer = useMemo(() => new PdfThumbnailRenderer(), []);

  const [theme, setTheme] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [guardState, setGuardState] = useState<OfflineGuardState>(() => offlineGuard.getState());
  const [activeTool, setActiveTool] = useState<ActiveWorkspaceTool>('merge');
  const [docs, setDocs] = useState<readonly LoadedDocument[]>([]);
  const [workspacePages, setWorkspacePages] = useState<readonly PageReference[]>([]);
  const [images, setImages] = useState<readonly ImageInputItem[]>([]);
  const [options, setOptions] = useState<ToolOptionsState>(INITIAL_OPTIONS);
  const [arabicFontBuffer, setArabicFontBuffer] = useState<ArrayBuffer | null>(null);
  const [signatureConfirmed, setSignatureConfirmed] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [activeJobId, setActiveJobId] = useState<JobId | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<OperationResult | null>(null);
  const [desktopBatchProgress, setDesktopBatchProgress] = useState<DesktopBatchProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<readonly LoadedDocument[]>(docs);
  docsRef.current = docs;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore private mode errors
    }
  }, [theme]);

  useEffect(() => {
    offlineGuard.init();
    const unsub = offlineGuard.subscribe(setGuardState);
    return () => {
      unsub();
      thumbnailCache.clearAll();
      void thumbnailRenderer.closeAll();
    };
  }, [thumbnailCache, thumbnailRenderer]);

  const updateOption = useCallback(
    <K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => {
      setOptions((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const loadDocumentBuffer = useCallback(async (docId: DocumentId): Promise<ArrayBuffer> => {
    const entry = docsRef.current.find((d) => d.id === docId);
    if (entry === undefined) throw new Error(`Document not found: ${docId}`);
    if (entry.storage === 'opfs') return documentStore.readAsArrayBuffer(docId);
    if (entry.memoryBuffer === undefined) throw new Error(`Missing in-memory buffer for ${docId}`);
    return cloneBufferForTransfer(entry.memoryBuffer);
  }, []);

  const renderThumbnail = useCallback(
    (page: PageReference, signal: AbortSignal): Promise<ImageBitmap> =>
      thumbnailRenderer.renderPageBitmap(page, loadDocumentBuffer, signal),
    [loadDocumentBuffer, thumbnailRenderer],
  );

  const ingestFiles = useCallback(
    async (files: readonly File[]) => {
      setErrorMsg(null);
      setResult(null);

      for (const file of files) {
        if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          const docId = asDocumentId(
            `doc-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`,
          );

          try {
            const useOpfs = file.size >= capabilities.opfsThresholdBytes;
            let loadedEntry: LoadedDocument;

            if (useOpfs) {
              await documentStore.writeFromBlob(docId, file);
              const inspectionBuffer = await documentStore.readAsArrayBuffer(docId);
              const report = await pdfWorkerPool.inspect({
                type: 'INSPECT_PDF',
                jobId: makeJobId(),
                documentId: docId,
                fileName: file.name,
                buffer: inspectionBuffer,
              });
              loadedEntry = { id: docId, report, storage: 'opfs' };
            } else {
              const rawBuffer = await file.arrayBuffer();
              const report = await pdfWorkerPool.inspect({
                type: 'INSPECT_PDF',
                jobId: makeJobId(),
                documentId: docId,
                fileName: file.name,
                buffer: cloneBufferForTransfer(rawBuffer),
              });
              loadedEntry = { id: docId, report, storage: 'memory', memoryBuffer: rawBuffer };
            }

            setDocs((prev) => [...prev, loadedEntry]);
            setWorkspacePages((prev) => {
              const added: PageReference[] = [];
              for (let p = 0; p < loadedEntry.report.pageCount; p += 1) {
                added.push({ documentId: docId, sourcePageIndex: p, rotation: 0 });
              }
              return [...prev, ...added];
            });

            if (loadedEntry.report.metadata.title !== null && options.metaTitle === '') {
              updateOption('metaTitle', loadedEntry.report.metadata.title);
            }
            if (loadedEntry.report.metadata.author !== null && options.metaAuthor === '') {
              updateOption('metaAuthor', loadedEntry.report.metadata.author);
            }
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
          }
        } else if (
          file.type === 'image/jpeg' ||
          file.type === 'image/png' ||
          file.type === 'image/webp'
        ) {
          const buffer = await file.arrayBuffer();
          setImages((prev) => [
            ...prev,
            {
              id: `img-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`,
              fileName: file.name,
              mimeType: file.type as SupportedImageMime,
              buffer,
            },
          ]);
        }
      }
    },
    [
      capabilities.opfsThresholdBytes,
      dict.errors.unknownError,
      options.metaAuthor,
      options.metaTitle,
      updateOption,
    ],
  );

  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const list = e.target.files;
      if (list !== null && list.length > 0) void ingestFiles(Array.from(list));
      e.target.value = '';
    },
    [ingestFiles],
  );

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingFiles(false);
      if (e.dataTransfer.files.length > 0) void ingestFiles(Array.from(e.dataTransfer.files));
    },
    [ingestFiles],
  );

  const handleReorderPages = useCallback((fromIndex: number, toIndex: number) => {
    setWorkspacePages((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (moved === undefined) return prev;
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleRotatePage = useCallback((index: number) => {
    setWorkspacePages((prev) =>
      prev.map((page, i) =>
        i === index ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page,
      ),
    );
  }, []);

  const handleDeletePage = useCallback((index: number) => {
    setWorkspacePages((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const removeDocument = useCallback(
    async (docId: DocumentId) => {
      thumbnailCache.clearDocument(docId);
      await thumbnailRenderer.closeDocument(docId);
      await documentStore.remove(docId);
      setDocs((prev) => prev.filter((d) => d.id !== docId));
      setWorkspacePages((prev) => prev.filter((p) => p.documentId !== docId));
    },
    [thumbnailCache, thumbnailRenderer],
  );

  const clearWorkspace = useCallback(async () => {
    thumbnailCache.clearAll();
    await thumbnailRenderer.closeAll();
    await documentStore.clearAll();
    setDocs([]);
    setWorkspacePages([]);
    setImages([]);
    setResult(null);
    setErrorMsg(null);
    setSignatureConfirmed(false);
  }, [thumbnailCache, thumbnailRenderer]);

  const hasDigitalSignature = useMemo(
    () => docs.some((d) => d.report.hasDigitalSignature),
    [docs],
  );

  const executeTool = useCallback(
    async (wipeMetadata = false) => {
      if (activeTool === 'desktop-batch') return;
      if (hasDigitalSignature && !signatureConfirmed) {
        setErrorMsg(
          isAr
            ? 'يرجى تأكيد فهمك لتنبيه التوقيع الرقمي أولاً قبل التعديل.'
            : 'Please acknowledge the digital signature notice before modifying.',
        );
        return;
      }

      setErrorMsg(null);
      setResult(null);

      const firstDoc = docs[0];
      const sourceBuffers = {} as Record<DocumentId, ArrayBuffer>;
      let operation: UnifiedToolOperation;

      if (activeTool === 'images-to-pdf') {
        if (images.length === 0) return;
        operation = {
          tool: 'images-to-pdf',
          images: images.map((img) => ({ ...img, buffer: cloneBufferForTransfer(img.buffer) })),
          paperSize: options.paperSize,
          orientation: options.orientation,
          marginMm: options.marginMm,
          outputFileName: 'images-converted.pdf',
        };
      } else {
        if (firstDoc === undefined) return;
        for (const d of docs) {
          sourceBuffers[d.id] = await loadDocumentBuffer(d.id);
        }

        if (activeTool === 'merge') {
          const titles = {} as Record<DocumentId, string>;
          for (const d of docs) titles[d.id] = d.report.fileName;
          operation = {
            tool: 'merge',
            pages: workspacePages,
            preserveOutline: options.preserveOutline,
            documentTitles: titles,
            outputFileName: 'merged.pdf',
          };
        } else if (activeTool === 'organize') {
          operation = {
            tool: 'organize',
            documentId: firstDoc.id,
            pages: workspacePages,
            outputFileName: `organized-${firstDoc.report.fileName}`,
          };
        } else if (activeTool === 'split') {
          const mode =
            options.splitKind === 'ranges'
              ? ({ kind: 'ranges', expression: options.splitRangeExpr } as const)
              : options.splitKind === 'every-n'
                ? ({ kind: 'every-n', interval: options.splitInterval } as const)
                : ({ kind: 'extract-all' } as const);
          operation = {
            tool: 'split',
            documentId: firstDoc.id,
            mode,
            outputAsZip: options.splitAsZip,
            outputBaseName: firstDoc.report.fileName.replace(/\.pdf$/i, ''),
          };
        } else if (activeTool === 'compress') {
          operation = {
            tool: 'compress',
            documentId: firstDoc.id,
            profile: COMPRESSION_PRESETS[options.compressionPreset],
            outputFileName: `compressed-${firstDoc.report.fileName}`,
          };
        } else if (activeTool === 'flatten') {
          operation = {
            tool: 'flatten',
            documentId: firstDoc.id,
            flattenForms: options.flattenForms,
            flattenAnnotations: options.flattenAnnotations,
            removeScripts: options.removeScripts,
            outputFileName: `sanitized-${firstDoc.report.fileName}`,
          };
        } else if (activeTool === 'metadata') {
          operation = wipeMetadata
            ? {
                tool: 'metadata',
                documentId: firstDoc.id,
                mode: 'wipe-all',
                outputFileName: `privacy-clean-${firstDoc.report.fileName}`,
              }
            : {
                tool: 'metadata',
                documentId: firstDoc.id,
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
                outputFileName: `metadata-${firstDoc.report.fileName}`,
              };
        } else if (activeTool === 'pdf-to-images') {
          operation = {
            tool: 'pdf-to-images',
            documentId: firstDoc.id,
            format: options.exportImageFormat,
            quality: 0.9,
            dpi: options.exportImageDpi,
            outputAsZip: options.exportImagesAsZip,
            outputBaseName: firstDoc.report.fileName.replace(/\.pdf$/i, ''),
          };
        } else if (activeTool === 'encrypt') {
          if (options.userPassword.trim() === '') {
            setErrorMsg(isAr ? 'يرجى إدخال كلمة مرور للتشفير.' : 'Please enter a password.');
            return;
          }
          operation = {
            tool: 'encrypt',
            documentId: firstDoc.id,
            userPassword: options.userPassword,
            ownerPassword: options.ownerPassword || options.userPassword,
            permissions: options.permissions,
            outputFileName: `encrypted-${firstDoc.report.fileName}`,
          };
        } else if (activeTool === 'unlock') {
          operation = {
            tool: 'unlock',
            documentId: firstDoc.id,
            password: options.unlockPassword,
            outputFileName: `unlocked-${firstDoc.report.fileName}`,
          };
        } else {
          if (arabicFontBuffer === null) {
            setErrorMsg(
              isAr
                ? 'يرجى اختيار ملف خط عربي محلي (.ttf أو .otf) لضمان التشكيل السليم.'
                : 'Please choose a local .ttf/.otf Arabic font file first.',
            );
            return;
          }
          operation = {
            tool: 'watermark-and-number',
            documentId: firstDoc.id,
            arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer),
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
            outputFileName: `watermarked-${firstDoc.report.fileName}`,
          };
        }
      }

      const jobId = makeJobId();
      setActiveJobId(jobId);
      setProgress(0);

      try {
        const opResult = await pdfWorkerPool.execute(
          { type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers },
          (pct) => {
            setProgress(pct);
          },
        );
        setResult(opResult);
      } catch (err) {
        const errObj = err as { readonly message?: string };
        setErrorMsg(errObj.message ?? dict.errors.unknownError);
      } finally {
        setActiveJobId(null);
        setProgress(null);
      }
    },
    [
      activeTool,
      arabicFontBuffer,
      dict.errors.unknownError,
      docs,
      hasDigitalSignature,
      images,
      isAr,
      loadDocumentBuffer,
      options,
      signatureConfirmed,
      workspacePages,
    ],
  );

  const handleRunDesktopBatch = useCallback(async () => {
    setErrorMsg(null);
    setDesktopBatchProgress(null);

    try {
      const summary = await runDesktopBatchFolder(
        {
          inputDir: options.batchInputDir,
          outputDir: options.batchOutputDir,
          recursive: options.batchRecursive,
          maxConcurrency: capabilities.maxWorkers,
          operationKind: options.batchOperationKind,
        },
        async (fileName, buffer) => {
          const docId = asDocumentId(`batch-${fileName}-${String(Date.now())}`);
          const operation: UnifiedToolOperation =
            options.batchOperationKind === 'compress'
              ? {
                  tool: 'compress',
                  documentId: docId,
                  profile: COMPRESSION_PRESETS.balanced,
                  outputFileName: fileName,
                }
              : options.batchOperationKind === 'flatten'
                ? {
                    tool: 'flatten',
                    documentId: docId,
                    flattenForms: true,
                    flattenAnnotations: true,
                    removeScripts: true,
                    outputFileName: fileName,
                  }
                : {
                    tool: 'metadata',
                    documentId: docId,
                    mode: 'wipe-all',
                    outputFileName: fileName,
                  };

          const res = await pdfWorkerPool.execute({
            type: 'EXECUTE_OPERATION',
            jobId: makeJobId(),
            operation,
            sourceBuffers: { [docId]: buffer },
          });
          const firstArtifact = res.artifacts[0];
          if (firstArtifact === undefined) throw new Error('Empty batch output artifact.');
          return firstArtifact.buffer;
        },
        (p) => {
          setDesktopBatchProgress(p);
        },
      );
      setDesktopBatchProgress(summary);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
    }
  }, [capabilities.maxWorkers, dict.errors.unknownError, options]);

  const v1Tools: readonly { readonly id: ActiveWorkspaceTool; readonly label: string }[] = [
    { id: 'merge', label: dict.tools.merge },
    { id: 'split', label: dict.tools.split },
    { id: 'organize', label: dict.tools.organize },
    { id: 'compress', label: dict.tools.compress },
    { id: 'flatten', label: dict.tools.flatten },
    { id: 'metadata', label: dict.tools.metadata },
    { id: 'images-to-pdf', label: dict.tools.imagesToPdf },
    { id: 'pdf-to-images', label: dict.tools.pdfToImages },
  ];

  const v2Tools: readonly {
    readonly id: ActiveWorkspaceTool;
    readonly label: string;
    readonly tag: string;
  }[] = [
    { id: 'encrypt', label: isAr ? 'تشفير AES-256' : 'Encrypt AES-256', tag: 'v1.1' },
    { id: 'unlock', label: isAr ? 'فك القفل' : 'Unlock PDF', tag: 'v1.1' },
    {
      id: 'watermark-and-number',
      label: isAr ? 'علامة مائية وترقيم عربي' : 'Arabic Watermark',
      tag: 'v1.1',
    },
    { id: 'desktop-batch', label: isAr ? 'معالجة دفعية (Desktop)' : 'Desktop Batch', tag: 'v2.0' },
  ];

  const canRunPrimaryAction =
    activeJobId === null &&
    activeTool !== 'desktop-batch' &&
    (!hasDigitalSignature || signatureConfirmed) &&
    (activeTool === 'images-to-pdf' ? images.length > 0 : docs.length > 0);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="brand-title">{dict.app.title}</h1>
          <p className="brand-subtitle">{dict.app.subtitle}</p>
        </div>

        <div className="header-controls">
          <PrivacyBadge guardState={guardState} capabilities={capabilities} />
          <button type="button" className="btn" onClick={toggleLocale}>
            {dict.app.switchLanguage}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
            }}
          >
            {theme === 'dark' ? '☀' : '☾'} {dict.app.toggleTheme}
          </button>
        </div>
      </header>

      <div className="workspace-layout">
        <nav className="tool-sidebar" aria-label="PDF Tools">
          <span className="tool-group-label">
            {isAr ? 'الأدوات الأساسية (v1.0)' : 'Core Tools (v1.0)'}
          </span>
          {v1Tools.map((t) => (
            <button
              key={t.id}
              type="button"
              className={activeTool === t.id ? 'tool-tab tool-tab--active' : 'tool-tab'}
              onClick={() => {
                setActiveTool(t.id);
                setResult(null);
                setErrorMsg(null);
              }}
            >
              <span>{t.label}</span>
            </button>
          ))}

          <span className="tool-group-label">
            {isAr ? 'الأدوات المتقدمة (v1.1 / v2.0)' : 'Pro Tools (v1.1 / v2.0)'}
          </span>
          {v2Tools.map((t) => (
            <button
              key={t.id}
              type="button"
              className={activeTool === t.id ? 'tool-tab tool-tab--active' : 'tool-tab'}
              onClick={() => {
                setActiveTool(t.id);
                setResult(null);
                setErrorMsg(null);
              }}
            >
              <span>{t.label}</span>
              <span className="badge-pill">{t.tag}</span>
            </button>
          ))}
        </nav>

        <main>
          <section className="card">
            {activeTool !== 'desktop-batch' && (
              <div
                className={isDraggingFiles ? 'dropzone dropzone--active' : 'dropzone'}
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(true);
                }}
                onDragLeave={() => {
                  setIsDraggingFiles(false);
                }}
                onDrop={handleDrop}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={
                    activeTool === 'images-to-pdf'
                      ? 'image/jpeg,image/png,image/webp'
                      : 'application/pdf,.pdf'
                  }
                  onChange={handleFileInputChange}
                  style={{ display: 'none' }}
                />
                <p style={{ margin: 0, fontWeight: 700 }}>{dict.app.dropHint}</p>
              </div>
            )}

            <InspectionAlerts
              reports={docs.map((d) => d.report)}
              signatureConfirmed={signatureConfirmed}
              onSignatureConfirmChange={setSignatureConfirmed}
              onJumpToFlatten={() => {
                setActiveTool('flatten');
              }}
              onJumpToUnlock={() => {
                setActiveTool('unlock');
              }}
            />

            {docs.length > 0 && activeTool !== 'images-to-pdf' && activeTool !== 'desktop-batch' && (
              <ul className="doc-list">
                {docs.map((d) => (
                  <li key={d.id} className="doc-item">
                    <span>
                      <strong>{d.report.fileName}</strong> — {d.report.pageCount}{' '}
                      {dict.app.pagesLabel} ({formatBytes(d.report.fileSizeBytes)})
                      {d.storage === 'opfs' && <span className="badge-pill"> OPFS</span>}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${d.report.fileName}`}
                      onClick={() => {
                        void removeDocument(d.id);
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {images.length > 0 && activeTool === 'images-to-pdf' && (
              <ul className="doc-list">
                {images.map((img) => (
                  <li key={img.id} className="doc-item">
                    <span>
                      <strong>{img.fileName}</strong> ({formatBytes(img.buffer.byteLength)})
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => {
                        setImages((prev) => prev.filter((item) => item.id !== img.id));
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <ToolPanel
              activeTool={activeTool}
              options={options}
              onChange={updateOption}
              onSelectArabicFont={(file) => {
                void file.arrayBuffer().then((buf) => {
                  setArabicFontBuffer(buf);
                  updateOption('arabicFontName', file.name);
                });
              }}
              onWipeMetadata={() => {
                void executeTool(true);
              }}
              onRunDesktopBatch={() => {
                void handleRunDesktopBatch();
              }}
              desktopBatchProgress={desktopBatchProgress}
              pages={workspacePages}
              thumbnailCache={thumbnailCache}
              renderThumbnail={renderThumbnail}
              onReorderPages={handleReorderPages}
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              busy={activeJobId !== null}
              hasDocs={docs.length > 0}
            />

            {activeTool !== 'desktop-batch' && (
              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!canRunPrimaryAction}
                  onClick={() => {
                    void executeTool(false);
                  }}
                >
                  {dict.actions.process}
                </button>

                {activeJobId !== null && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      pdfWorkerPool.cancel(activeJobId);
                    }}
                  >
                    {dict.actions.cancel}
                  </button>
                )}

                {(docs.length > 0 || images.length > 0) && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      void clearWorkspace();
                    }}
                  >
                    {dict.actions.clearAll}
                  </button>
                )}
              </div>
            )}

            {progress !== null && (
              <div className="progress-bar-track" role="progressbar" aria-valuenow={progress}>
                <div className="progress-bar-fill" style={{ inlineSize: `${String(progress)}%` }} />
              </div>
            )}

            {errorMsg !== null && (
              <div className="alert-banner alert-banner--danger" role="alert">
                {errorMsg}
              </div>
            )}
          </section>

          {result !== null && <ResultCard result={result} />}
        </main>
      </div>
    </div>
  );
}
