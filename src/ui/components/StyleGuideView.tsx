import { useState } from 'react';
import { TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import { useI18n } from '@i18n/I18nProvider';
import { BrandLogo } from './BrandLogo';
import { Icon } from './Icon';
import { SegmentedControl } from './SegmentedControl';

export interface StyleGuideViewProps {
  readonly theme: 'dark' | 'light';
  readonly onToggleTheme: () => void;
  readonly onExit: () => void;
}

export function StyleGuideView({ theme, onToggleTheme, onExit }: StyleGuideViewProps) {
  const { locale, toggleLocale } = useI18n();
  const isAr = locale === 'ar';
  const [sampleSeg, setSampleSeg] = useState<'a' | 'b' | 'c'>('b');

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <BrandLogo size={34} />
          <div>
            <h1 className="app-title">{isAr ? 'دليل التصميم والتباين (Style Guide)' : 'Design System & WCAG Style Guide'}</h1>
            <p className="app-subtitle">{isAr ? 'معاينة جميع الأزرار والحقول والتنبيهات في المظهرين والاتجاهين' : 'Inspect all buttons, controls, alerts, chips, and group hues in both themes and directions'}</p>
          </div>
        </div>
        <div className="header-controls">
          <button type="button" className="btn btn--sm" onClick={toggleLocale}>{isAr ? 'English (LTR)' : 'العربية (RTL)'}</button>
          <button type="button" className="btn btn--sm" onClick={onToggleTheme}>{theme === 'dark' ? '☀ Light' : '☾ Dark'}</button>
          <button type="button" className="btn btn--primary btn--sm" onClick={onExit}>{isAr ? 'العودة للتطبيق' : 'Back to App'}</button>
        </div>
      </header>

      <div className="styleguide-grid">
        <section className="card">
          <h3>{isAr ? 'الأزرار والشرائح' : 'Buttons & Pill Chips'}</h3>
          <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
            <button type="button" className="btn btn--primary">{isAr ? 'إجراء رئيسي' : 'Primary Action'}</button>
            <button type="button" className="btn">{isAr ? 'زر ثانوي' : 'Secondary'}</button>
            <button type="button" className="btn" disabled>{isAr ? 'معطّل' : 'Disabled'}</button>
            <button type="button" className="btn btn--danger-outline">{isAr ? 'خطر' : 'Danger'}</button>
          </div>
          <div className="chips-scroll-row" style={{ marginBlockStart: '0.75rem' }}>
            <button type="button" className="chip-pill chip-pill--active">★ {isAr ? 'أداة نشطة' : 'Active Chip'}</button>
            <button type="button" className="chip-pill">★ {isAr ? 'أداة مثبّتة' : 'Pinned Chip'}</button>
            <span className="working-on-chip">{isAr ? 'يعمل على:' : 'Working on:'} <strong><bdi>sample.pdf</bdi></strong></span>
          </div>
        </section>

        <section className="card">
          <h3>{isAr ? 'الحقول وعناصر التحكم المجزأة' : 'Inputs & Segmented Controls'}</h3>
          <div className="tool-panel">
            <label className="field">
              <span>{isAr ? 'حقل نصي' : 'Text Field'}</span>
              <input type="text" className="text-input" placeholder={isAr ? 'اكتب هنا...' : 'Type here...'} readOnly />
            </label>
            <SegmentedControl
              label={isAr ? 'دقة المسح (DPI)' : 'Scan Resolution'}
              value={sampleSeg}
              onChange={setSampleSeg}
              options={[
                { value: 'a', label: '110 DPI' },
                { value: 'b', label: '150 DPI' },
                { value: 'c', label: '200 DPI' },
              ]}
            />
          </div>
        </section>

        <section className="card">
          <h3>{isAr ? 'حالات التنبيه (WCAG ≥ 4.5:1)' : 'Status Banners (WCAG ≥ 4.5:1)'}</h3>
          <div className="alerts-stack">
            <div className="alert-banner alert-banner--info"><Icon name="help" size={16} /> <span>Info status banner text</span></div>
            <div className="alert-banner alert-banner--safe"><Icon name="check" size={16} /> <span>Success status banner text</span></div>
            <div className="alert-banner alert-banner--notice"><Icon name="sparkles" size={16} /> <span>Notice status banner text</span></div>
            <div className="alert-banner alert-banner--warn"><Icon name="alert" size={16} /> <span>Warning status banner text</span></div>
            <div className="alert-banner alert-banner--danger"><Icon name="shield" size={16} /> <span>Danger status banner text</span></div>
          </div>
          <div className="actions-row" style={{ marginBlockStart: '0.75rem' }}>
            <span className="sheet-badge sheet-badge--intentional-blank">{isAr ? 'ورقة فارغة مقصودة (متقطع)' : 'Intentional Blank (Dashed)'}</span>
            <span className="sheet-badge sheet-badge--no-text">{isAr ? 'صفحة بدون نص مكتشف (مصمت)' : 'No Detected Text (Solid)'}</span>
            <span className="badge-pill tabular-num">12.40 MB · 148 p</span>
          </div>
        </section>

        <section className="card">
          <h3>{isAr ? 'ألوان مجموعات الأدوات' : 'Tool Group Hue Tokens'}</h3>
          <ul className="doc-list">
            {TOOL_JOB_GROUPS.map((g) => (
              <li key={g.id} className="doc-item">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span className="group-hue-dot" style={{ background: `var(${g.tintToken})` }} />
                  <strong>{isAr ? g.titleAr : g.titleEn}</strong>
                </span>
                <code>{g.tintToken}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
