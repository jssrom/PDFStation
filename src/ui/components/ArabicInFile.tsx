import { useEffect, useRef, useState } from 'react';
import type { DirectionReport } from '@core/types.direction';
import { improvements, joinWords, problemsInArabic } from '@core/utils/directionText';
import { useI18n } from '@i18n/I18nProvider';
import { checkDirection } from '@ui/utils/directionCheck';
import { Icon } from './Icon';

interface ArabicInFileProps {
  readonly docKey: string;
  readonly pageCount: number;
  readonly fileSizeBytes: number;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly onOpen: () => void;
}

/** Bigger files are only checked when the person asks, to spare the phone. */
const PAGES_BY_ITSELF = 30;
const BYTES_BY_ITSELF = 8_000_000;

/** Under a file that was just opened: how its Arabic is doing, found on the device while the person looks around. */
export function ArabicInFile({ docKey, pageCount, fileSizeBytes, loadPdfBuffer, onOpen }: ArabicInFileProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const byItself = pageCount <= PAGES_BY_ITSELF && fileSizeBytes <= BYTES_BY_ITSELF;
  const [report, setReport] = useState<DirectionReport | null>(null);
  const [waiting, setWaiting] = useState(byItself);
  const load = useRef(loadPdfBuffer);
  useEffect(() => { load.current = loadPdfBuffer; });

  useEffect(() => {
    if (!byItself) return;
    let live = true;
    const check = checkDirection(docKey, () => load.current(), () => { /* a moment is enough */ });
    check.report
      .then((found) => { if (live) { setReport(found); setWaiting(false); } })
      .catch(() => { if (live) setWaiting(false); });
    return () => { live = false; check.stop(); };
  }, [byItself, docKey]);

  const wrong = report?.findings.filter((f) => f.level === 'fix').length ?? 0;
  const better = report === null ? [] : improvements(report, isAr);
  const found = [...(wrong > 0 ? [isAr ? `${problemsInArabic(wrong)} في الاتجاه والحروف` : `${String(wrong)} ${wrong === 1 ? 'problem' : 'problems'} with direction or letters`] : []), ...better];
  const fine = report !== null && found.length === 0;

  return (
    <div className={fine ? 'file-start__arabic file-start__arabic--fine' : 'file-start__arabic'} role="status" data-testid="arabic-in-file">
      <Icon name={fine ? 'check' : 'from-right'} size={22} />
      <span>
        <strong>
          {waiting
            ? (isAr ? 'نفحص العربية في هذا الملف…' : 'Checking the Arabic in this file…')
            : fine
              ? (isAr ? 'العربية في هذا الملف سليمة' : 'The Arabic in this file is fine')
              : found.length > 0
                ? (isAr ? 'يمكن إصلاح العربية في هذا الملف' : 'The Arabic in this file can be fixed')
                : (isAr ? 'في هذا الملف نص عربي' : 'There is Arabic text in this file')}
        </strong>
        <small>
          {found.length > 0
            ? joinWords(found, isAr)
            : fine
              ? (isAr ? 'الاتجاه والحروف والأرقام والإملاء.' : 'Direction, letters, numbers and spelling.')
              : (isAr ? 'الاتجاه والحروف والخط والأرقام والإملاء، على جهازك.' : 'Direction, letters, font, numbers and spelling, on your device.')}
        </small>
      </span>
      {!waiting && !fine && (
        <button type="button" className="btn btn--sm btn--primary" onClick={onOpen}>
          {found.length > 0 ? (isAr ? 'شاهدها وأصلحها' : 'See and fix') : (isAr ? 'افحصها' : 'Check it')}
        </button>
      )}
    </div>
  );
}
