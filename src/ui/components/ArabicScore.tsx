import { useEffect, useState } from 'react';
import { arabicScore, scoreLineText, scoreWord, type ArabicScore } from '@core/utils/arabicScore';
import { useI18n } from '@i18n/I18nProvider';
import { startDirectionJob } from '@ui/utils/directionCheck';
import { shareScorePicture } from '@ui/utils/scorePicture';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { Icon } from './Icon';

const tone = (score: number): string => (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor');

/** "Arabic: 62 of 100", with the reasons under it. */
export function ArabicScoreBadge({ score }: { readonly score: ArabicScore }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  return (
    <details className={`arabic-score arabic-score--${tone(score.score)}`} data-testid="arabic-score">
      <summary>
        <strong className="tabular-num"><bdi>{String(score.score)}</bdi><small>/100</small></strong>
        <span>{isAr ? 'سلامة العربية' : 'Quality of the Arabic'}<small>{scoreWord(score.score, isAr)}{score.lines.length > 0 ? (isAr ? ' · اعرض السبب' : ' · show why') : ''}</small></span>
      </summary>
      {score.lines.length > 0 && <ul>{score.lines.map((l) => <li key={l.id}>{scoreLineText(l, isAr)}</li>)}</ul>}
      <p className="field-hint">{isAr ? 'الدرجة تقدير من فحص الملف: الاتجاه والحروف والخطوط والأرقام. ليست تدقيقاً للغة.' : 'The score is an estimate from checking direction, letters, fonts and numbers. It is not a language check.'}</p>
    </details>
  );
}

/** The new file is checked again, so that the second number is measured and not promised. */
export function ArabicScoreAfter({ before, buffer }: { readonly before: number | null; readonly buffer: ArrayBuffer }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [after, setAfter] = useState<ArabicScore | null | 'checking'>('checking');
  const [shared, setShared] = useState(false);
  useEffect(() => {
    let live = true;
    setAfter('checking');
    const { jobId, result } = startDirectionJob('score', buffer.slice(0), {}, () => { /* a moment is enough */ });
    result
      .then(({ direction }) => { if (live) setAfter(direction?.report ? arabicScore(direction.report) : null); })
      .catch(() => { if (live) setAfter(null); });
    return () => { live = false; pdfWorkerPool.cancel(jobId); };
  }, [buffer]);

  if (before === null || after === null) return null;
  if (after === 'checking') return <p className="field-hint" role="status">{isAr ? 'نفحص الملف الجديد لنعطيه درجة…' : 'Checking the new file to give it a score…'}</p>;
  return (
    <div className="arabic-score-after" data-testid="arabic-score-after">
      <p>
        {isAr ? 'سلامة العربية: ' : 'Quality of the Arabic: '}
        <bdi className="tabular-num">{String(before)}</bdi> <span aria-label={isAr ? 'أصبحت' : 'became'}>{isAr ? '←' : '→'}</span> <strong className="tabular-num"><bdi>{String(after.score)}</bdi>/100</strong>
        {after.lines.length > 0 && <small>{isAr ? 'بقي: ' : 'Left: '}{after.lines.map((l) => scoreLineText(l, isAr)).join(isAr ? '، ' : ', ')}</small>}
      </p>
      {after.score > before && (
        <button type="button" className="btn btn--sm" onClick={() => { void shareScorePicture(before, after.score, isAr).then((saved) => { setShared(saved); }); }}>
          <Icon name="share" size={15} /> <span aria-live="polite">{shared ? (isAr ? 'حُفظت الصورة' : 'Picture saved') : (isAr ? 'شارك النتيجة صورةً' : 'Share the result as a picture')}</span>
        </button>
      )}
    </div>
  );
}
