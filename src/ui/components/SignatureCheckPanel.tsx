import { useEffect, useState } from 'react';
import type { PdfSignatureCheck } from '@core/inspection/signatureCheck';
import { useI18n } from '@i18n/I18nProvider';

interface SignatureCheckPanelProps {
  readonly docKey: string | null;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
}

/** Suggestion 5 (v5.9): who signed, when, and whether the signed content is unchanged. Offline. */
export function SignatureCheckPanel({ docKey, loadPdfBuffer }: SignatureCheckPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [state, setState] = useState<
    { readonly kind: 'idle' } | { readonly kind: 'checking' } | { readonly kind: 'done'; readonly sigs: readonly PdfSignatureCheck[] } | { readonly kind: 'error' }
  >({ kind: 'idle' });

  useEffect(() => {
    if (docKey === null) {
      setState({ kind: 'idle' });
      return;
    }
    const run = { live: true };
    setState({ kind: 'checking' });
    void (async () => {
      try {
        const buf = await loadPdfBuffer();
        if (buf === null) return;
        const { checkPdfSignatures } = await import('@core/inspection/signatureCheck');
        const sigs = await checkPdfSignatures(buf);
        if (run.live) setState({ kind: 'done', sigs });
      } catch {
        if (run.live) setState({ kind: 'error' });
      }
    })();
    return () => {
      run.live = false;
    };
  }, [docKey, loadPdfBuffer]);

  if (state.kind === 'idle') {
    return <p className="field-hint">{isAr ? 'أضف ملف PDF موقّعاً رقمياً لفحص توقيعه.' : 'Add a digitally signed PDF to check its signature.'}</p>;
  }
  if (state.kind === 'checking') return <p role="status">{isAr ? 'جارٍ الفحص…' : 'Checking…'}</p>;
  if (state.kind === 'error') {
    return <p className="alert-banner alert-banner--danger">{isAr ? 'تعذّر قراءة الملف.' : 'Could not read this file.'}</p>;
  }
  if (state.sigs.length === 0) {
    return (
      <p className="alert-banner alert-banner--notice" role="status" data-testid="signature-none">
        {isAr ? 'لا يحتوي هذا الملف على توقيع رقمي. (التوقيع المرسوم أو صورة الختم ليس توقيعاً رقمياً.)' : 'This file has no digital signature. (A drawn signature or a stamp image is not a digital signature.)'}
      </p>
    );
  }
  return (
    <div data-testid="signature-results" style={{ display: 'grid', gap: '0.75rem' }}>
      {state.sigs.map((s) => {
        const ok = s.integrity === 'intact';
        const tone = s.integrity === 'altered' ? 'alert-banner--danger' : ok && s.coversWholeFile ? 'alert-banner--safe' : 'alert-banner--notice';
        return (
          <div key={s.index} className={`alert-banner ${tone}`} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.3rem' }}>
            <strong>
              {s.integrity === 'altered'
                ? isAr ? `✗ التوقيع ${String(s.index)}: المحتوى الموقَّع تغيّر بعد التوقيع` : `✗ Signature ${String(s.index)}: the signed content was changed`
                : s.integrity === 'intact' && !s.coversWholeFile
                  ? isAr ? `⚠ التوقيع ${String(s.index)}: الجزء الموقَّع لم يتغيّر، لكن أُضيف محتوى إلى الملف بعده` : `⚠ Signature ${String(s.index)}: the signed part is unchanged, but more was added to the file after it`
                : s.integrity === 'intact'
                  ? isAr ? `✓ التوقيع ${String(s.index)}: المحتوى الموقَّع لم يتغيّر` : `✓ Signature ${String(s.index)}: the signed content is unchanged`
                  : isAr ? `التوقيع ${String(s.index)}: لم يمكن فحص هذا النوع من التواقيع هنا` : `Signature ${String(s.index)}: this type of signature could not be checked here`}
            </strong>
            <span>
              {isAr ? 'الموقِّع: ' : 'Signed by: '}
              <bdi>{s.signerName ?? (isAr ? 'غير مذكور' : 'not stated')}</bdi>
              {s.signingTime !== null ? (isAr ? ` · التاريخ: ${s.signingTime}` : ` · on ${s.signingTime}`) : ''}
            </span>
            {s.selfIssued === true && (
              <span>
                {isAr
                  ? 'الشهادة أصدرها الموقِّع لنفسه، ويمكن لأي شخص إنشاء مثلها بأي اسم. لا تعتمد عليها لإثبات الهوية.'
                  : 'The signer made this certificate themselves, and anyone can make one with any name. Don’t use it as proof of identity.'}
              </span>
            )}
            {s.reason !== null && <span>{isAr ? 'السبب: ' : 'Reason: '}<bdi>{s.reason}</bdi></span>}
            {s.location !== null && <span>{isAr ? 'المكان: ' : 'Location: '}<bdi>{s.location}</bdi></span>}
            <span>
              {s.coversWholeFile
                ? isAr ? 'يغطي التوقيع الملف كاملاً.' : 'The signature covers the whole file.'
                : isAr
                  ? `أُضيفت ${String(s.bytesAddedAfter)} بايت إلى الملف بعد هذا التوقيع (قد يكون توقيعاً آخر أو تعبئة نموذج). اسأل المرسل إن لم تكن متأكداً.`
                  : `${String(s.bytesAddedAfter)} bytes were added after this signature (another signature or form filling can do this). Ask the sender if unsure.`}
            </span>
          </div>
        );
      })}
      <small className="field-hint">
        {isAr
          ? 'يتم الفحص على جهازك دون إنترنت. لا يتحقق من أن الشهادة صادرة من جهة معتمدة أو غير ملغاة؛ لذلك افتح الملف في برنامج الجهة المصدِّرة إن احتجت ذلك.'
          : 'Checked on your device, offline. It does not check that the certificate comes from a trusted authority or has not been revoked; use the issuer’s own viewer for that.'}
      </small>
    </div>
  );
}
