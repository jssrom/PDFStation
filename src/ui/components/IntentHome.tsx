import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';

interface IntentCardSpec {
  readonly tool: ActiveWorkspaceTool;
  readonly icon: string;
  readonly titleAr: string;
  readonly descAr: string;
  readonly titleEn: string;
  readonly descEn: string;
}

const INTENT_CARDS: readonly IntentCardSpec[] = [
  { tool: 'compress-target-size', icon: '📦', titleAr: 'صغّر ملفاً للواتساب أو البوابات', descAr: 'اضبطه تلقائياً تحت 2 MB أو 5 MB', titleEn: 'Shrink for WhatsApp / Portals', descEn: 'Auto-fit under 2 MB or 5 MB' },
  { tool: 'merge', icon: '📎', titleAr: 'ادمج أوراقي في ملف واحد', descAr: 'السيرة الذاتية، الشهادات، أو الملازم', titleEn: 'Merge My Papers into One PDF', descEn: 'CVs, certificates, or lecture packs' },
  { tool: 'id-card-merge', icon: '🪪', titleAr: 'ادمج وجهي البطاقة في صفحة A4', descAr: 'الهوية أو الرخصة بحجمها الحقيقي', titleEn: 'ID Card Front & Back on A4', descEn: 'Real ISO card size ready to print' },
  { tool: 'sign-handwritten', icon: '✍️', titleAr: 'وقّع نموذجاً بيدك + التاريخ', descAr: 'ارسم توقيعك دون رفع الملف لأي موقع', titleEn: 'Sign a Form Locally + Date', descEn: 'Draw or upload signature privately' },
  { tool: 'type-and-fill', icon: '📝', titleAr: 'عبّئ واكتب فوق أي استمارة', descAr: 'أضف نصوصاً وعلامات صح (✓) فوق PDF', titleEn: 'Type & Fill Any Scanned Form', descEn: 'Place text, checkmarks & circles' },
  { tool: 'quick-stamp', icon: '🔖', titleAr: 'ضع ختماً سريعاً جاهزاً', descAr: 'نسخة طبق الأصل، مدفوع، معتمد، مسودة', titleEn: 'Apply Quick Official Stamp', descEn: 'True Copy, Paid, Approved, Draft' },
  { tool: 'receipts-binder', icon: '🧾', titleAr: 'جمّع فواتيري وإيصالاتي', descAr: 'مع اسم المتجر والتاريخ والمبلغ والملخص', titleEn: 'Bind Receipts & Expenses', descEn: 'Add store, date, amount & summary' },
  { tool: 'nup-handout', icon: '🎓', titleAr: 'جمّع شرائح المحاضرة للطباعة', descAr: '4 شرائح في ورقة A4 مع أسطر ملاحظات', titleEn: 'Print Lecture Slides (N-up)', descEn: '2–6 slides per A4 + note lines' },
];

export interface IntentHomeProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSelectTool: (tool: ActiveWorkspaceTool) => void;
  readonly onSwitchToAdvanced: () => void;
}

export function IntentHome({ activeTool, onSelectTool, onSwitchToAdvanced }: IntentHomeProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  return (
    <section className="intent-home" aria-label="Quick Everyday Tasks">
      <div className="intent-header">
        <div>
          <h2 className="intent-title">{isAr ? 'ماذا تريد أن تفعل بملفك اليوم؟' : 'What would you like to do today?'}</h2>
          <p className="field-hint">
            {isAr
              ? 'اختر مهمة جاهزة بلغة بسيطة — كل شيء يعمل محلياً داخل جهازك دون رفع أي ملف.'
              : 'Pick an everyday task in plain language — everything runs 100% locally on your device.'}
          </p>
        </div>
        <button type="button" className="btn btn--sm" onClick={onSwitchToAdvanced}>
          ⚙️ {isAr ? 'عرض جميع الأدوات المتقدمة (46 أداة)' : 'Show All 46 Advanced Tools'}
        </button>
      </div>

      <div className="intent-grid">
        {INTENT_CARDS.map((card) => (
          <button
            key={card.tool}
            type="button"
            className={activeTool === card.tool ? 'intent-card intent-card--active' : 'intent-card'}
            onClick={() => { onSelectTool(card.tool); }}
          >
            <span className="intent-icon" aria-hidden="true">{card.icon}</span>
            <strong className="intent-card-title">{isAr ? card.titleAr : card.titleEn}</strong>
            <span className="intent-card-desc">{isAr ? card.descAr : card.descEn}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
