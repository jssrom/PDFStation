import { useEffect, useState } from 'react';
import { asDocumentId } from '@core/types';
import type { FixScanOperation } from '@core/types.pageWork';
import { isOcrPackInstalledLocally } from '@core/engines/campus/ocrAssetCache';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { inAndroidApp } from '@pwa/androidApp';
import { MoreSettings } from './MoreSettings';
import type { PagePanelProps } from './PageMarksPanel';

/** Fix a Scan in One Tap: one button, and settings only for those who want them. */
export function FixScanPanel({ docKey, fileName, busy, onRunOperation }: PagePanelProps<FixScanOperation>) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  /** null until it is known whether the language files are on this device already. */
  const [installed, setInstalled] = useState<boolean | null>(inAndroidApp() ? true : null);
  const [readText, setReadText] = useState(true);
  const [whitePaper, setWhitePaper] = useState(true);
  const [dropBlankPages, setDropBlankPages] = useState(true);

  useEffect(() => {
    if (installed !== null) return;
    const controller = new AbortController();
    void isOcrPackInstalledLocally('ara+eng').then((ready) => {
      if (controller.signal.aborted) return;
      setInstalled(ready);
      // Nothing is fetched from the internet unless the person ticks the box.
      setReadText(ready);
    });
    return () => { controller.abort(); };
  }, [installed]);

  return (
    <div className="page-work" data-testid="fix-scan">
      <label className="checkbox-label">
        <input type="checkbox" checked={readText && installed !== null} disabled={installed === null} onChange={(e) => { setReadText(e.target.checked); }} />
        <span>
          {isAr ? 'اجعل النص قابلاً للبحث والنسخ (عربي وإنجليزي)' : 'Make the text searchable, in Arabic and English'}
          {installed === false && (
            <small className="field-hint" style={{ display: 'block' }}>
              {isAr ? 'تُنزَّل ملفات اللغة مرة واحدة من jsDelivr (نحو 21 ميغابايت). ملفك لا يُرسل إلى أي مكان.' : 'Fetches the language files once from jsDelivr (about 21 MB). Your file is not sent anywhere.'}
            </small>
          )}
        </span>
      </label>
      <MoreSettings>
        <label className="checkbox-label"><input type="checkbox" checked={whitePaper} onChange={(e) => { setWhitePaper(e.target.checked); }} /><span>{isAr ? 'بيّض الورق وأزل الظلال' : 'Whiten the paper and remove shadows'}</span></label>
        <label className="checkbox-label"><input type="checkbox" checked={dropBlankPages} onChange={(e) => { setDropBlankPages(e.target.checked); }} /><span>{isAr ? 'احذف الصفحات الفارغة' : 'Leave out blank pages'}</span></label>
      </MoreSettings>
      <button
        type="button"
        className="btn btn--primary page-work__run"
        disabled={busy || docKey === null || installed === null}
        onClick={() => {
          if (docKey === null) return;
          onRunOperation({ tool: 'fix-scan', documentId: asDocumentId(docKey), readText, allowDownload: readText && !inAndroidApp(), whitePaper, dropBlankPages, outputFileName: buildCleanOutputName(fileName, 'fixed') });
        }}
      >
        {isAr ? 'أصلح الملف' : 'Fix this scan'}
      </button>
      {!readText && installed !== null && <p className="field-hint">{isAr ? 'من دون قراءة النص نعدّل الميل فقط، ولا نعرف أي صفحة مقلوبة.' : 'Without reading the text, only the tilt is corrected: we cannot tell which pages are upside down.'}</p>}
    </div>
  );
}
