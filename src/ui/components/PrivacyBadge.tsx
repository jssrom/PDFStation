import { useMemo, useState } from 'react';
import { classifyResourceLogEntries } from '@core/utils/uxPolishBatch3Utils';
import type { DeviceCapabilities } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';
import type { OfflineGuardState } from '@pwa/offlineGuard';

export interface PrivacyBadgeProps {
  readonly guardState: OfflineGuardState;
  readonly capabilities: DeviceCapabilities;
}

export function PrivacyBadge({ guardState, capabilities }: PrivacyBadgeProps) {
  const { locale, dict } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const liveResourceLog = useMemo(() => {
    if (!expanded || !showLog || typeof performance === 'undefined' || typeof window === 'undefined') return null;
    const raw = performance.getEntriesByType('resource').map((entry) => {
      const r = entry as PerformanceResourceTiming;
      return { name: r.name, initiatorType: r.initiatorType, transferSize: r.transferSize };
    });
    return classifyResourceLogEntries(raw, window.location.origin);
  }, [expanded, showLog]);
  const isAr = locale === 'ar';
  const hasExternal = guardState.externalRequestCount > 0;

  return (
    <div className="privacy-widget">
      <button
        type="button"
        className={
          hasExternal
            ? 'privacy-badge privacy-badge--interactive text-warn'
            : guardState.isOnline
              ? 'privacy-badge privacy-badge--interactive'
              : 'privacy-badge privacy-badge--offline privacy-badge--interactive'
        }
        data-testid="privacy-badge"
        aria-expanded={expanded}
        onClick={() => { setExpanded((prev) => !prev); }}
      >
        <span className="status-dot" aria-hidden="true" />
        <span>
          {isAr
            ? `محلي 100% • ${String(guardState.externalRequestCount)} طلبات من الصفحة`
            : `100% Local • ${String(guardState.externalRequestCount)} external page requests`}
        </span>
        {!guardState.isOnline && <span className="badge-pill">{dict.app.offlineActive}</span>}
      </button>

      {expanded && (
        <aside className="privacy-popover" role="region" aria-label="Privacy Telemetry">
          <h3 className="popover-title">
            {isAr ? 'تقرير الخصوصية المباشر' : 'Live Privacy & Network Proof'}
          </h3>
          <dl className="privacy-dl">
            <div className="privacy-dl-row">
              <dt>{isAr ? 'طلبات الصفحة الخارجية (مقاسة)' : 'External Page Requests (Main Thread)'}</dt>
              <dd className={hasExternal ? 'text-warn' : 'text-safe'}>
                {guardState.externalRequestCount}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'أصول نفس النطاق' : 'Same-Origin Assets'}</dt>
              <dd>{guardState.sameOriginRequestCount}</dd>
            </div>
            <div className="privacy-dl-row">
              <dt>Main-Page CSP</dt>
              <dd className={guardState.cspEnforced ? 'text-safe' : 'text-warn'}>
                {guardState.cspEnforced
                  ? "connect-src 'self' ✓"
                  : isAr ? 'وضع التطوير' : 'Dev Mode'}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'حالة الاتصال' : 'Network State'}</dt>
              <dd>
                {guardState.isOnline
                  ? (isAr ? 'متصل' : 'Online')
                  : (isAr ? 'وضع الطيران نشط ✓' : 'Airplane Mode Active ✓')}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>PWA Offline Cache</dt>
              <dd>{guardState.isServiceWorkerReady ? 'Ready ✓' : 'Standby'}</dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'العمال (Workers)' : 'Worker Pool'}</dt>
              <dd>{capabilities.maxWorkers} {capabilities.isIOSSafari ? '(iOS Safari)' : ''}</dd>
            </div>
          </dl>
          <button
            type="button"
            className="btn btn--sm"
            style={{ marginBlockStart: '0.55rem', inlineSize: '100%' }}
            onClick={() => { setShowLog((v) => !v); }}
          >
            📡 {showLog
              ? (isAr ? 'إخفاء سجل الشبكة المباشر' : 'Hide Live Network Log')
              : (isAr ? `سجل الشبكة المباشر (${String(guardState.externalRequestCount)} خارجية)` : `Live Network Log (${String(guardState.externalRequestCount)} external)`)}
          </button>
          {showLog && liveResourceLog !== null && (
            <div className="live-net-log" role="log" aria-label={isAr ? 'سجل موارد الشبكة' : 'Live resource network log'}>
              <small className="text-safe">
                {isAr
                  ? `✓ طلبات خارجية: ${String(liveResourceLog.externalEntries.length)} · أصول محلية: ${String(liveResourceLog.localEntries.length)}`
                  : `✓ External: ${String(liveResourceLog.externalEntries.length)} · Local same-origin: ${String(liveResourceLog.localEntries.length)}`}
              </small>
              {liveResourceLog.externalEntries.length === 0 ? (
                <small className="field-hint" style={{ display: 'block', margin: '0.25rem 0 0' }}>
                  {isAr ? '0 طلبات خارجية مسجلة في هذه الجلسة.' : '0 external requests recorded in this session.'}
                </small>
              ) : (
                <ul className="doc-list" style={{ maxBlockSize: '110px', overflowY: 'auto', marginBlockStart: '0.25rem' }}>
                  {liveResourceLog.externalEntries.slice(0, 8).map((item, idx) => (
                    <li key={`net-${String(idx)}`} style={{ fontSize: '0.72rem', wordBreak: 'break-all' }}>
                      [{item.initiatorType}] {item.url}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <p className="field-hint" style={{ marginBlockStart: '0.6rem', fontSize: '0.76rem' }}>
            {isAr
              ? 'ملاحظة: عدّاد الأداء يقيس طلبات الصفحة الرئيسية فقط (لا يرصد Web Workers)، بينما تعمل جميع المحركات محلياً دون خادم خارجي.'
              : 'Note: PerformanceObserver counts requests on this page only (workers are not observable from the main thread); all engines run locally with no backend.'}
          </p>
        </aside>
      )}
    </div>
  );
}
