import { useState } from 'react';
import type { PageReference } from '@core/types';
import { insertPageAtSlot } from '@core/utils/uxPolishBatch3Utils';
import { useI18n } from '@i18n/I18nProvider';
import { NumberInput } from './NumberInput';

export interface TwoDocPageComposerProps {
  readonly pages: readonly PageReference[];
  readonly loadedDocsMeta: readonly { readonly id: string; readonly fileName: string }[];
  readonly onApplyComposedPages: (nextPages: readonly PageReference[]) => void;
}

/**
 * Suggestion #65: Side-by-Side Two-Document Page Composer allowing users to insert
 * individual pages from Document B directly into exact slots of Document A.
 */
export function TwoDocPageComposer({
  pages,
  loadedDocsMeta,
  onApplyComposedPages,
}: TwoDocPageComposerProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [insertPos1, setInsertPos1] = useState(1);

  const docA = loadedDocsMeta[0];
  const docB = loadedDocsMeta[1];
  if (docA === undefined || docB === undefined) return null;

  const pagesA = pages.filter((p) => p.documentId === docA.id);
  const pagesB = pages.filter((p) => p.documentId === docB.id);

  return (
    <details className="result-more-menu">
      <summary>⇄ {isAr ? 'مؤلّف الصفحات المزدوج (المستند A بجانب المستند B)' : 'Side-by-Side Two-Document Page Composer (Doc A ↔ Doc B)'}</summary>
      <div className="two-doc-composer-grid" style={{ marginBlockStart: '0.5rem' }}>
        <div className="composer-pane">
          <strong style={{ fontSize: 'var(--text-xs)' }}>A: <bdi>{docA.fileName}</bdi> ({String(pagesA.length)}p)</strong>
          <label className="field" style={{ marginBlock: '0.35rem' }}>
            <span>{isAr ? 'موضع الإدراج في التسلسل (1..N)' : 'Insert position in workspace (1..N)'}</span>
            <NumberInput
              min={1}
              max={pages.length + 1}
              className="text-input"
              value={insertPos1}
              onChange={(e) => { setInsertPos1(Math.max(1, Number(e.target.value) || 1)); }}
            />
          </label>
          <div className="chips-scroll-row">
            {pagesA.slice(0, 24).map((p, idx) => (
              <span key={`ca-${String(idx)}`} className="badge-pill send-badge--ok">
                A-{String(p.sourcePageIndex + 1)}
              </span>
            ))}
          </div>
        </div>
        <div className="composer-pane">
          <strong style={{ fontSize: 'var(--text-xs)' }}>B: <bdi>{docB.fileName}</bdi> ({String(pagesB.length)}p)</strong>
          <p className="field-hint" style={{ margin: '0.2rem 0 0.35rem' }}>
            {isAr ? 'اضغط أي صفحة من المستند B لإدراجها فوراً في الموضع المحدد:' : 'Click any Doc B page to insert it directly at your chosen slot:'}
          </p>
          <div className="chips-scroll-row">
            {pagesB.slice(0, 24).map((p, idx) => (
              <button
                key={`cb-${String(idx)}`}
                type="button"
                className="chip-pill"
                onClick={() => {
                  onApplyComposedPages(insertPageAtSlot(pages, p, insertPos1 - 1));
                }}
              >
                + B-{String(p.sourcePageIndex + 1)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </details>
  );
}
