import type { OperationResult } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface ResultCardProps {
  readonly result: OperationResult;
}

export function ResultCard({ result }: ResultCardProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const report = result.compressionReport;

  return (
    <section className="card result-card" data-testid="result-card">
      <header className="result-header">
        <h2 className="result-title">✓ {dict.app.readyResultTitle}</h2>
        <span className="meta-chip">{result.durationMs} ms</span>
      </header>

      {report !== undefined && (
        <div className="compression-summary">
          {report.keptOriginal ? (
            <p className="alert-body">{dict.compression.noSavingsNotice}</p>
          ) : (
            <>
              <div className="compression-metrics">
                <span>
                  {isAr ? 'قبل:' : 'Before:'} <strong>{formatBytes(report.originalBytes)}</strong>
                </span>
                <span>→</span>
                <span>
                  {isAr ? 'بعد:' : 'After:'}{' '}
                  <strong className="text-safe">{formatBytes(report.compressedBytes)}</strong>
                </span>
                <span className="badge-pill">
                  -{report.savedPercent}% ({formatBytes(report.savedBytes)})
                </span>
              </div>
              <div className="savings-bar-track" aria-hidden="true">
                <div
                  className="savings-bar-fill"
                  style={{ inlineSize: `${String(Math.max(4, 100 - report.savedPercent))}%` }}
                />
              </div>
            </>
          )}
        </div>
      )}

      <div className="actions-row">
        {result.artifacts.map((artifact) => (
          <button
            key={artifact.fileName}
            type="button"
            className="btn btn--primary"
            onClick={() => {
              triggerArtifactDownload(artifact);
            }}
          >
            ⬇ {dict.actions.download}: {artifact.fileName} ({formatBytes(artifact.byteLength)})
          </button>
        ))}
      </div>
    </section>
  );
}
