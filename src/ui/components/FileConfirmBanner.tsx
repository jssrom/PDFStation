import { useEffect, useRef } from 'react';
import type { PageReference } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';

export interface FileConfirmBannerProps {
  readonly fileName: string;
  readonly pageCount: number;
  readonly firstPage: PageReference | null;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly confirmed: boolean;
  readonly onConfirmChange: (checked: boolean) => void;
}

export function FileConfirmBanner({
  fileName,
  pageCount,
  firstPage,
  renderThumbnail,
  confirmed,
  onConfirmChange,
}: FileConfirmBannerProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (firstPage === null) return;
    const ctrl = new AbortController();
    let active = true;
    void renderThumbnail(firstPage, ctrl.signal)
      .then((bmp) => {
        if (!active) { bmp.close(); return; }
        const c = canvasRef.current;
        if (c !== null) {
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext('2d')?.drawImage(bmp, 0, 0);
        }
        bmp.close();
      })
      .catch(() => { /* ignore cancelled preview */ });
    return () => { active = false; ctrl.abort(); };
  }, [firstPage, renderThumbnail]);

  return (
    <div className="file-confirm-banner" role="region" aria-label={isAr ? 'تأكيد الملف قبل التنفيذ' : 'Confirm target file'}>
      <canvas ref={canvasRef} className="file-confirm-thumb" aria-hidden="true" />
      <div style={{ flex: 1 }}>
        <strong>{isAr ? 'هل هذا هو الملف الصحيح؟' : 'Is this the right file?'}</strong>
        <p className="field-hint" style={{ margin: '0.2rem 0 0.45rem' }}>
          <bdi><strong>{fileName}</strong></bdi> · {String(pageCount)} {isAr ? 'صفحة' : 'page(s)'}
        </p>
        <label className="checkbox-label">
          <input type="checkbox" checked={confirmed} onChange={(e) => { onConfirmChange(e.target.checked); }} />
          <span>
            {isAr
              ? 'نعم، تأكدت من الصفحة الأولى وجاهز لتنفيذ هذه العملية'
              : 'Yes, I checked page 1 and am ready to run this operation'}
          </span>
        </label>
      </div>
    </div>
  );
}
