import type { CSSProperties } from 'react';
import { getPrimaryToolFor, TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { resolveToolCardStatus } from '@core/utils/uxStage5Utils';
import { useI18n } from '@i18n/I18nProvider';
import { Icon, type IconName } from './Icon';

interface IntentCardSpec {
  readonly tool: ActiveWorkspaceTool;
  readonly icon: IconName;
  readonly titleAr: string;
  readonly descAr: string;
  readonly titleEn: string;
  readonly descEn: string;
}

const INTENT_CARDS: readonly IntentCardSpec[] = [
  { tool: 'compress-target-size', icon: 'compress', titleAr: 'صغّر ملفاً للواتساب أو البوابات', descAr: 'اضبطه تلقائياً تحت 2 MB أو 5 MB', titleEn: 'Shrink for WhatsApp or portals', descEn: 'Auto-fit under 2 MB or 5 MB' },
  { tool: 'merge', icon: 'merge', titleAr: 'ادمج أوراقي في ملف واحد', descAr: 'السيرة الذاتية، الشهادات، أو الملازم', titleEn: 'Combine files into one PDF', descEn: 'CVs, certificates, or lecture packs' },
  { tool: 'id-card-merge', icon: 'id-card', titleAr: 'ادمج وجهي البطاقة في صفحة A4', descAr: 'الهوية أو الرخصة بحجمها الحقيقي', titleEn: 'ID card front and back on A4', descEn: 'Real card size ready to print' },
  { tool: 'sign-handwritten', icon: 'pen', titleAr: 'وقّع نموذجاً بيدك مع التاريخ', descAr: 'ارسم توقيعك دون رفع الملف لأي موقع', titleEn: 'Sign a form locally with date', descEn: 'Draw or upload signature privately' },
  { tool: 'type-and-fill', icon: 'form', titleAr: 'عبّئ واكتب فوق أي استمارة', descAr: 'أضف نصوصاً وعلامات صح (✓) فوق PDF', titleEn: 'Type and fill any scanned form', descEn: 'Place text, checkmarks & circles' },
  { tool: 'quick-stamp', icon: 'stamp', titleAr: 'ضع ختماً رسمياً جاهزاً', descAr: 'ختم دائري رسمي أو مستطيل (مدفوع، معتمد)', titleEn: 'Apply official stamp or seal', descEn: 'Round official seal or box stamp' },
  { tool: 'receipts-binder', icon: 'receipt', titleAr: 'جمّع فواتيري وإيصالاتي', descAr: 'مع اسم المتجر والتاريخ والمبلغ والملخص', titleEn: 'Bind receipts and expenses', descEn: 'Add store, date, amount & summary' },
  { tool: 'nup-handout', icon: 'slides', titleAr: 'عدة شرائح في صفحة للطباعة', descAr: '2 إلى 6 شرائح في A4 مع أسطر ملاحظات', titleEn: 'Several slides per page', descEn: '2–6 slides per A4 + note lines' },
];

export interface IntentHomeProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSelectTool: (tool: ActiveWorkspaceTool) => void;
  readonly totalToolsCount: number;
  readonly onSwitchToAdvanced: () => void;
  readonly activeIsRunning?: boolean;
  readonly activeNeedsInput?: boolean;
}

export function IntentHome({ activeTool, totalToolsCount, onSelectTool, onSwitchToAdvanced, activeIsRunning = false, activeNeedsInput = false }: IntentHomeProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';

  return (
    <section className="intent-home" aria-label={isAr ? 'المهام اليومية السريعة' : 'Quick Everyday Tasks'}>
      <div className="intent-header">
        <div>
          <h2 className="intent-title">
            {isAr ? (
              <>كل أدوات PDF <span className="ar-unit-nowrap">في مكان واحد</span></>
            ) : (
              'Every PDF tool in one private workspace'
            )}
          </h2>
          <p className="field-hint">
            {isAr
              ? 'اختر مهمة جاهزة بلغة بسيطة — كل شيء يعمل محلياً داخل جهازك دون رفع أي ملف.'
              : 'Pick an everyday task in plain language — everything runs locally on your device.'}
          </p>
        </div>
        <button type="button" className="btn btn--sm" onClick={onSwitchToAdvanced}>
          <Icon name="sliders" size={16} />
          <span>{dict.app.allToolsMode} ({String(totalToolsCount)})</span>
        </button>
      </div>

      <div className="intent-grid">
        {INTENT_CARDS.map((card) => {
          const groupSpec = TOOL_JOB_GROUPS.find((g) => g.id === getPrimaryToolFor(card.tool).group);
          const cardTint = (groupSpec !== undefined
            ? { '--card-group-tint': `var(${groupSpec.tintToken})` }
            : {}) as CSSProperties;
          return (
          <button
            key={card.tool}
            type="button"
            style={cardTint}
            className={activeTool === card.tool ? 'intent-card intent-card--active' : 'intent-card'}
            onClick={() => { onSelectTool(card.tool); }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', inlineSize: '100%' }}>
              <span className="intent-icon-badge">
                <Icon name={card.icon} size={20} />
              </span>
              {(() => {
                const st = resolveToolCardStatus(activeTool === card.tool, activeIsRunning, activeNeedsInput);
                return (
                  <span className={`tool-status-chip tool-status-chip--${st.status}`}>
                    <span aria-hidden="true">{st.icon}</span> {isAr ? st.labelAr : st.labelEn}
                  </span>
                );
              })()}
            </div>
            <strong className="intent-card-title">{isAr ? card.titleAr : card.titleEn}</strong>
            <span className="intent-card-desc">{isAr ? card.descAr : card.descEn}</span>
          </button>
          );
        })}
      </div>
    </section>
  );
}
