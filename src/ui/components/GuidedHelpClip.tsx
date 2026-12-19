import { useState } from 'react';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';

interface HelpClipStep {
  readonly captionAr: string;
  readonly captionEn: string;
  readonly highlightRect: readonly [number, number, number, number];
}

const GUIDED_CLIPS: Partial<Record<ActiveWorkspaceTool, { readonly titleAr: string; readonly titleEn: string; readonly steps: readonly HelpClipStep[] }>> = {
  split: {
    titleAr: 'شرح سريع: تقسيم الصفحات بدقة',
    titleEn: 'Quick Guided Clip: Splitting Pages Cleanly',
    steps: [
      { captionAr: '١. اختر "نطاقات مخصصة" أو "كل N صفحة" واضبط الأرقام (تدعم الأرقام العربية ١، ٣-٥).', captionEn: '1. Choose Custom Ranges or Every N Pages (supports both Western & Arabic numerals).', highlightRect: [18, 22, 164, 24] },
      { captionAr: '٢. راجع شريط المعاينة أسفل الحقل للتأكد من الصفحات المختارة قبل التشغيل.', captionEn: '2. Confirm matched page badges below the input before running.', highlightRect: [18, 56, 164, 22] },
      { captionAr: '٣. اضغط زر التنفيذ ثم حمّل الأجزاء أو افتحها مباشرة للمتابعة.', captionEn: '3. Click Run, then download or chain any split part directly.', highlightRect: [110, 88, 72, 20] },
    ],
  },
  'true-redaction': {
    titleAr: 'شرح سريع: الطمس الحقيقي الدائم',
    titleEn: 'Quick Guided Clip: Permanent Pixel Redaction',
    steps: [
      { captionAr: '١. اسحب مربعاً فوق النص الحساس أو اكتب الكلمات المطلوب طمسها.', captionEn: '1. Drag a box over sensitive content or enter words to redact.', highlightRect: [22, 26, 110, 32] },
      { captionAr: '٢. يتم تحويل الصفحة المطموسة إلى صورة وحذف النص الأصلي بالكامل (غير قابل للاسترجاع).', captionEn: '2. Redacted pages rasterize so hidden text is permanently purged.', highlightRect: [22, 64, 156, 20] },
      { captionAr: '٣. راجع النسخة الناتجة في المعاينة للتأكد من تغطية كل البيانات قبل المشاركة.', captionEn: '3. Visually verify the output preview before sharing.', highlightRect: [104, 88, 78, 20] },
    ],
  },
  'omr-bubble-reader': {
    titleAr: 'شرح سريع: تصحيح أوراق OMR بدقة',
    titleEn: 'Quick Guided Clip: Accurate OMR Bubble Reading',
    steps: [
      { captionAr: '١. استخدم ورقة إجابة مولّدة من الأداة بعلامات المحاذاة الأربع في الزوايا.', captionEn: '1. Use a generated bubble sheet with all 4 corner fiducials intact.', highlightRect: [16, 16, 168, 34] },
      { captionAr: '٢. أدخل مفتاح الإجابة (مثال: 1:A 2:C) ثم شغّل القراءة المحلية.', captionEn: '2. Enter the answer key (e.g. 1:A 2:C) and run local reading.', highlightRect: [16, 56, 168, 22] },
      { captionAr: '٣. أي دائرة ملتبسة تُوسم كـ REVIEW لمراجعتك ولا تُحسب خطأً تلقائياً.', captionEn: '3. Ambiguous bubbles are held as REVIEW — never auto-marked wrong.', highlightRect: [16, 84, 168, 22] },
    ],
  },
};

export function GuidedHelpClip({ activeTool }: { readonly activeTool: ActiveWorkspaceTool }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [stepIdx, setStepIdx] = useState(0);

  const clip = GUIDED_CLIPS[activeTool];
  if (clip === undefined) return null;

  const safeIdx = Math.min(clip.steps.length - 1, Math.max(0, stepIdx));
  const step = clip.steps[safeIdx];
  if (step === undefined) return null;
  const [rx, ry, rw, rh] = step.highlightRect;

  return (
    <details className="result-more-menu" style={{ marginBlockEnd: '0.5rem' }}>
      <summary>🎬 {isAr ? clip.titleAr : clip.titleEn} ({String(safeIdx + 1)}/{String(clip.steps.length)})</summary>
      <div className="tool-panel" style={{ marginBlockStart: '0.45rem' }}>
        <svg viewBox="0 0 200 116" width="100%" style={{ maxInlineSize: '340px', borderRadius: '8px', background: '#10132B', border: '1px solid var(--border-subtle)' }} role="img" aria-label={isAr ? step.captionAr : step.captionEn}>
          <rect x="8" y="8" width="184" height="100" rx="6" fill="#191F47" />
          <rect x="18" y="22" width="164" height="24" rx="4" fill="#252D5C" />
          <rect x="18" y="56" width="164" height="22" rx="4" fill="#252D5C" />
          <rect x="110" y="88" width="72" height="20" rx="4" fill="#334CEC" />
          <rect x={rx} y={ry} width={rw} height={rh} rx="4" fill="none" stroke="#FF641C" strokeWidth="2.5" strokeDasharray="4 2" />
        </svg>
        <p className="field-hint" style={{ margin: 0 }} role="status">
          <strong>{isAr ? step.captionAr : step.captionEn}</strong>
        </p>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" disabled={safeIdx <= 0} onClick={() => { setStepIdx((i) => Math.max(0, i - 1)); }}>
            {isAr ? 'السابق' : 'Previous'}
          </button>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => { setStepIdx((i) => (i + 1) % clip.steps.length); }}>
            {safeIdx < clip.steps.length - 1 ? (isAr ? 'الخطوة التالية' : 'Next step') : (isAr ? 'إعادة العرض' : 'Replay clip')}
          </button>
        </div>
      </div>
    </details>
  );
}
