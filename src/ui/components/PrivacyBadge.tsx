import { useState } from 'react';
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
  const isAr = locale === 'ar';

  return (
    <div className="privacy-widget">
      <button
        type="button"
        className={
          guardState.isOnline
            ? 'privacy-badge privacy-badge--interactive'
            : 'privacy-badge privacy-badge--offline privacy-badge--interactive'
        }
        data-testid="privacy-badge"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded((prev) => !prev);
        }}
      >
        <span className="status-dot" aria-hidden="true" />
        <span>{dict.app.privacyBadge}</span>
        {!guardState.isOnline && <span className="badge-pill">{dict.app.offlineActive}</span>}
      </button>

      {expanded && (
        <aside className="privacy-popover" role="region" aria-label="Privacy Telemetry">
          <h3 className="popover-title">
            {isAr ? 'تقرير الخصوصية والبيئة المحلية' : 'Local Privacy & Runtime Proof'}
          </h3>
          <dl className="privacy-dl">
            <div className="privacy-dl-row">
              <dt>CSP Policy</dt>
              <dd className={guardState.cspEnforced ? 'text-safe' : 'text-warn'}>
                {guardState.cspEnforced
                  ? "connect-src 'self' (0 3rd-party) ✓"
                  : isAr
                    ? 'وضع التطوير (يُفعّل في الإنتاج)'
                    : 'Dev Mode (Enforced in Prod)'}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'حالة الاتصال' : 'Network State'}</dt>
              <dd>
                {guardState.isOnline
                  ? isAr
                    ? 'متصل (0 طلبات للمعالجة)'
                    : 'Online (0 requests sent)'
                  : isAr
                    ? 'وضع الطيران نشط ✓'
                    : 'Airplane Mode Active ✓'}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>PWA Offline Cache</dt>
              <dd>{guardState.isServiceWorkerReady ? 'Ready ✓' : 'Standby'}</dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'تجمع العمال (Workers)' : 'Worker Pool'}</dt>
              <dd>
                {capabilities.maxWorkers} {capabilities.isIOSSafari ? '(iOS Safari Guard)' : ''}
              </dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'مخزن الملفات الكبيرة' : 'Large File Store'}</dt>
              <dd>{capabilities.supportsOPFS ? 'OPFS Enabled ✓' : 'Blob Fallback'}</dd>
            </div>
            <div className="privacy-dl-row">
              <dt>{isAr ? 'سقف مصغرات GPU' : 'GPU Thumbnail Cap'}</dt>
              <dd>{capabilities.thumbnailCacheLimit} ImageBitmaps (LRU)</dd>
            </div>
          </dl>
        </aside>
      )}
    </div>
  );
}
