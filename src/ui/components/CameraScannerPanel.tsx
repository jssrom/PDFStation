import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { ScannerFilter, ScannerImageFrame } from '@core/types.campus';
import { useI18n } from '@i18n/I18nProvider';

export interface CameraScannerPanelProps {
  readonly frames: readonly ScannerImageFrame[];
  readonly defaultFilter: ScannerFilter;
  readonly cropInsetRatio: number;
  readonly onChangeFilter: (f: ScannerFilter) => void;
  readonly onChangeCropInset: (ratio: number) => void;
  readonly onUpdateAllFrames: (filter: ScannerFilter, cropInsetRatio: number) => void;
  readonly onAddFrame: (frame: ScannerImageFrame) => void;
  readonly onRemoveFrame: (id: string) => void;
}

export function CameraScannerPanel({
  frames,
  defaultFilter,
  cropInsetRatio,
  onChangeFilter,
  onChangeCropInset,
  onUpdateAllFrames,
  onAddFrame,
  onRemoveFrame,
}: CameraScannerPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const stopCamera = (): void => {
    if (streamRef.current !== null) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => () => { stopCamera(); }, []);

  const startCamera = async (): Promise<void> => {
    setCameraError(null);
    if (!('mediaDevices' in navigator) || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError(isAr ? 'الكاميرا غير مدعومة هنا — أضف صوراً من جهازك.' : 'Camera unavailable — upload photos below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current !== null) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      setCameraActive(true);
    } catch {
      setCameraError(isAr ? 'تعذر فتح الكاميرا — يمكنك إضافة الصور من جهازك أدناه.' : 'Could not open camera — add photos below.');
    }
  };

  const capturePhoto = (): void => {
    const video = videoRef.current;
    if (video === null || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob === null) return;
      void blob.arrayBuffer().then((buffer) => {
        onAddFrame({
          id: `scan-${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: `scan_${String(frames.length + 1)}.jpg`,
          mimeType: 'image/jpeg',
          buffer,
          filter: defaultFilter,
          cropInsetRatio,
        });
      });
    }, 'image/jpeg', 0.9);
  };

  const handlePhotoUpload = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = e.target.files;
    if (files === null) return;
    for (const file of Array.from(files)) {
      if (file.type !== 'image/jpeg' && file.type !== 'image/png' && file.type !== 'image/webp') continue;
      const mime = file.type;
      void file.arrayBuffer().then((buffer) => {
        onAddFrame({
          id: `scan-${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          mimeType: mime,
          buffer,
          filter: defaultFilter,
          cropInsetRatio,
        });
      });
    }
    e.target.value = '';
  };

  return (
    <div className="tool-panel">
      <div className="form-grid">
        <label className="field">
          <span>{isAr ? 'فلتر التحسين' : 'Enhancement Filter'}</span>
          <select className="select-input" value={defaultFilter} onChange={(e) => { const next = e.target.value as ScannerFilter; onChangeFilter(next); onUpdateAllFrames(next, cropInsetRatio); }}>
            <option value="whiteboard-clean">{isAr ? 'تنظيف السبورة' : 'Whiteboard Clean'}</option>
            <option value="bw-crisp">{isAr ? 'أبيض وأسود حاد' : 'Crisp B&W'}</option>
            <option value="high-contrast">{isAr ? 'تباين عالٍ' : 'High Contrast'}</option>
            <option value="original">{isAr ? 'الأصل' : 'Original'}</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'قص الحواف' : 'Edge Trim'} ({Math.round(cropInsetRatio * 100)}%)</span>
          <input type="range" min={0} max={0.18} step={0.02} value={cropInsetRatio} onChange={(e) => { const next = Number(e.target.value); onChangeCropInset(next); onUpdateAllFrames(defaultFilter, next); }} />
        </label>
      </div>

      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        {!cameraActive ? (
          <button type="button" className="btn" onClick={() => { void startCamera(); }}>📷 {isAr ? 'فتح الكاميرا' : 'Open Camera'}</button>
        ) : (
          <>
            <button type="button" className="btn btn--primary" onClick={capturePhoto}>📸 {isAr ? 'التقاط' : 'Capture'}</button>
            <button type="button" className="btn" onClick={stopCamera}>{isAr ? 'إغلاق' : 'Stop'}</button>
          </>
        )}
        <label className="btn">
          <span>🖼 {isAr ? 'إضافة صور' : 'Add Photos'}</span>
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} style={{ display: 'none' }} />
        </label>
      </div>
      {cameraError !== null && <p className="field-hint text-warn">{cameraError}</p>}
      <video ref={videoRef} playsInline muted style={{ display: cameraActive ? 'block' : 'none', inlineSize: '100%', maxBlockSize: '240px', borderRadius: '0.5rem', background: '#000' }} />
      {frames.length > 0 && (
        <ul className="doc-list">
          {frames.map((f, idx) => (
            <li key={f.id} className="doc-item">
              <span>#{idx + 1} <strong>{f.fileName}</strong> ({f.filter})</span>
              <button type="button" className="icon-btn" onClick={() => { onRemoveFrame(f.id); }}>×</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
