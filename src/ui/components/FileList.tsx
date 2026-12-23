import { useState } from 'react';
import type { DocumentId, PageReference, PdfInspectionReport } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { findFileIssue } from '@core/utils/fileIssues';
import { formatBytes } from '@core/utils/formatBytes';
import { formatFileCount, formatPageCount } from '@core/utils/i18nHelpers';
import { useI18n } from '@i18n/I18nProvider';
import { FileThumb } from './FileThumb';
import { Icon } from './Icon';

export interface FileListProps {
  readonly files: readonly { readonly report: PdfInspectionReport; readonly displayName: string; readonly badge?: { readonly letter: string; readonly colorHex: string } }[];
  readonly activeTool: ActiveWorkspaceTool;
  /** The file the tool works on, when it works on one file and several are open. */
  readonly selectable: boolean;
  readonly selectedId: DocumentId | null;
  readonly hideNames: boolean;
  readonly renderPage: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onSelect: (id: DocumentId) => void;
  readonly onRead: (id: DocumentId) => void;
  readonly onRemove: (id: DocumentId) => void;
  readonly onAdd: () => void;
  readonly onFix: (tool: ActiveWorkspaceTool, id: DocumentId) => void;
  readonly onUnlock: (id: DocumentId, password: string) => Promise<void>;
  readonly onSort: (kind: 'name-asc' | 'pages-desc' | 'reverse') => void;
}

/**
 * Every open file on one short row: name, pages, size, read, remove. Anything wrong with a file
 * (locked, damaged, scanned) is written right under its name, with the button that fixes it.
 */
export function FileList({ files, activeTool, selectable, selectedId, hideNames, renderPage, onSelect, onRead, onRemove, onAdd, onFix, onUnlock, onSort }: FileListProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [passwords, setPasswords] = useState<Readonly<Record<string, string>>>({});
  const [unlocking, setUnlocking] = useState<DocumentId | null>(null);
  const several = files.length > 1;
  const totalPages = files.reduce((n, f) => n + f.report.pageCount, 0);
  const totalBytes = files.reduce((n, f) => n + f.report.fileSizeBytes, 0);

  const unlock = (id: DocumentId): void => {
    // An empty password is fine: some files open for everyone and are only locked against changes.
    setUnlocking(id);
    void onUnlock(id, passwords[id] ?? '').finally(() => {
      setUnlocking(null);
      setPasswords((prev) => ({ ...prev, [id]: '' }));
    });
  };

  return (
    <div className="file-list">
      <ul className="doc-list" aria-label={isAr ? 'الملفات المفتوحة' : 'Open files'}>
        {files.map(({ report, displayName, badge }) => {
          const id = report.documentId;
          const issue = findFileIssue(report, activeTool);
          const name = hideNames ? displayName : report.fileName;
          const isTarget = selectable && several && id === selectedId;
          return (
            <li key={id} className={isTarget ? 'doc-item file-row file-row--target' : 'doc-item file-row'}>
              {selectable && several && (
                <input
                  type="radio"
                  name="target-file"
                  checked={isTarget}
                  onChange={() => { onSelect(id); }}
                  aria-label={isAr ? `استخدم ${name}` : `Use ${name}`}
                />
              )}
              {several && badge !== undefined && (
                <span className="source-doc-tab" style={{ background: badge.colorHex }} aria-label={isAr ? `الملف ${badge.letter}` : `File ${badge.letter}`}>{badge.letter}</span>
              )}
              {!hideNames && report.pageCount > 0 && <FileThumb documentId={id} renderPage={renderPage} />}
              <span className="file-row-text">
                <strong title={name} dir="auto">{displayName}</strong>
                <span className="file-row-meta">
                  {report.pageCount > 0 && <>{formatPageCount(report.pageCount, locale)} · </>}
                  <bdi>{formatBytes(report.fileSizeBytes)}</bdi>
                  {report.firstPageGeometryMm?.mixedSizes === true && <> · {isAr ? 'مقاسات مختلفة' : 'mixed page sizes'}</>}
                </span>
              </span>
              <span className="file-row-actions">
                {report.pageCount > 0 && (
                  <button type="button" className="icon-btn" title={isAr ? 'قراءة وبحث' : 'Read & find'} aria-label={isAr ? `قراءة ${name}` : `Read ${name}`} onClick={() => { onRead(id); }}>
                    <Icon name="eye" size={16} />
                  </button>
                )}
                <button type="button" className="icon-btn" title={isAr ? 'إزالة' : 'Remove'} aria-label={isAr ? `إزالة ${name}` : `Remove ${name}`} onClick={() => { onRemove(id); }}>
                  <Icon name="close" size={16} />
                </button>
              </span>
              {issue !== null && (
                <span className={`file-row-issue file-row-issue--${issue.tone}`} role={issue.tone === 'info' ? 'note' : 'alert'}>
                  <Icon name={issue.id === 'locked' ? 'lock' : 'alert'} size={15} />
                  <span>{isAr ? issue.textAr : issue.textEn}</span>
                  {issue.id === 'locked' && activeTool !== 'unlock' ? (
                    <span className="file-row-unlock">
                      <input
                        type="password"
                        className="text-input"
                        placeholder={isAr ? 'كلمة المرور' : 'Password'}
                        aria-label={isAr ? `كلمة مرور ${name}` : `Password for ${name}`}
                        value={passwords[id] ?? ''}
                        onChange={(e) => { setPasswords((prev) => ({ ...prev, [id]: e.target.value })); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); unlock(id); } }}
                      />
                      <button type="button" className="btn btn--sm btn--primary" disabled={unlocking === id} onClick={() => { unlock(id); }}>
                        {unlocking === id ? '…' : isAr ? issue.fix.labelAr : issue.fix.labelEn}
                      </button>
                    </span>
                  ) : (
                    issue.fix.tool !== activeTool && (
                      <button type="button" className={issue.tone === 'info' ? 'btn btn--sm' : 'btn btn--sm btn--primary'} onClick={() => { onFix(issue.fix.tool, id); }}>
                        {isAr ? issue.fix.labelAr : issue.fix.labelEn}
                      </button>
                    )
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="file-list-foot">
        <button type="button" className="btn btn--sm" onClick={onAdd}>+ {isAr ? 'إضافة ملفات' : 'Add files'}</button>
        {several && (
          <>
            <span className="file-row-meta">
              {formatFileCount(files.length, locale)} · {formatPageCount(totalPages, locale)} · <bdi>{formatBytes(totalBytes)}</bdi>
            </span>
            <label className="file-list-sort">
              <span>{isAr ? 'ترتيب:' : 'Sort:'}</span>
              <select className="select-input" value="" onChange={(e) => { if (e.target.value !== '') onSort(e.target.value as 'name-asc' | 'pages-desc' | 'reverse'); }}>
                <option value="">{isAr ? 'كما أُضيفت' : 'As added'}</option>
                <option value="name-asc">{isAr ? 'حسب الاسم' : 'By name'}</option>
                <option value="pages-desc">{isAr ? 'الأكثر صفحات أولاً' : 'Most pages first'}</option>
                <option value="reverse">{isAr ? 'عكس الترتيب' : 'Reverse'}</option>
              </select>
            </label>
          </>
        )}
      </div>
    </div>
  );
}
