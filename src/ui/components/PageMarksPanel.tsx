import { useEffect, useMemo, useRef, useState } from 'react';
import { asDocumentId } from '@core/types';
import type { ExistingMark, MarkKind, MarkPdfOperation, PageBox, PageMark, PageTextLine } from '@core/types.pageWork';
import { lineAt, selectText, type PagePoint } from '@core/utils/pageSelection';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { NOTHING, PageBoard, boxStyle, readFromPage } from './PageBoard';
import { SegmentedControl } from './SegmentedControl';

export interface PagePanelProps<Operation> {
  readonly docKey: string | null;
  readonly fileName: string;
  readonly busy: boolean;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly onRunOperation: (operation: Operation) => void;
}

const COLOURS: readonly { readonly value: string; readonly ar: string; readonly en: string }[] = [
  { value: '#ffe066', ar: 'أصفر', en: 'Yellow' },
  { value: '#a5e8b4', ar: 'أخضر', en: 'Green' },
  { value: '#ffb3c7', ar: 'وردي', en: 'Pink' },
  { value: '#a8d5ff', ar: 'أزرق', en: 'Blue' },
  { value: '#ff6b6b', ar: 'أحمر', en: 'Red' },
];

interface DraftMark extends PageMark { readonly text: string }

const KIND_NAMES: Readonly<Record<ExistingMark['kind'], readonly [string, string]>> = {
  highlight: ['تظليل', 'Highlight'],
  underline: ['تسطير', 'Underline'],
  strikeout: ['شطب', 'Strike-through'],
  note: ['ملاحظة', 'Note'],
  other: ['رسم أو نص', 'Drawing or text'],
};

/** Highlight & Comment: marks that every PDF reader shows, and that others can answer or delete. */
export function PageMarksPanel(props: PagePanelProps<MarkPdfOperation>) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  if (props.docKey === null) {
    return <p className="field-hint">{isAr ? 'أضف ملف PDF، ثم مرّر إصبعك أو الفأرة فوق الكلمات لتظليلها، أو اكتب ملاحظة في أي مكان.' : 'Add a PDF, then draw across the words to highlight them, or put a note anywhere.'}</p>;
  }
  return <Marks key={props.docKey} {...props} docKey={props.docKey} isAr={isAr} />;
}

function Marks({ docKey, fileName, busy, loadPdfBuffer, onRunOperation, isAr }: PagePanelProps<MarkPdfOperation> & { readonly docKey: string; readonly isAr: boolean }) {
  const [kind, setKind] = useState<MarkKind>('highlight');
  const [color, setColor] = useState('#ffe066');
  const [pageIndex, setPageIndex] = useState(0);
  const [marks, setMarks] = useState<readonly DraftMark[]>([]);
  const [author, setAuthor] = useState('');
  const [drawing, setDrawing] = useState<readonly PageBox[]>([]);
  const [texts, setTexts] = useState<ReadonlyMap<number, readonly PageTextLine[]>>(new Map());
  const [existing, setExisting] = useState<readonly ExistingMark[]>([]);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const load = useRef(loadPdfBuffer);
  useEffect(() => { load.current = loadPdfBuffer; });

  const known = texts.has(pageIndex);
  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    void load.current()
      .then((buffer) => (buffer === null ? NOTHING : readFromPage(docKey, buffer, { tool: 'mark-pdf', pageIndex })))
      .then((page) => {
        if (controller.signal.aborted) return;
        setTexts((all) => new Map(all).set(pageIndex, page.lines ?? []));
        if (page.existing !== undefined) setExisting(page.existing);
      })
      .catch(() => { if (!controller.signal.aborted) setTexts((all) => new Map(all).set(pageIndex, [])); });
    return () => { controller.abort(); };
  }, [docKey, known, pageIndex]);

  const lines = texts.get(pageIndex) ?? [];
  const pick = (from: PagePoint, to: PagePoint): { readonly boxes: readonly PageBox[]; readonly text: string } => {
    if (lineAt(lines, from) >= 0) return selectText(lines, from, to);
    // A scan has no words to hold on to: mark the area itself.
    const box = { x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w: Math.abs(to[0] - from[0]), h: Math.abs(to[1] - from[1]) };
    return { boxes: box.w > 0.01 && box.h > 0.004 ? [box] : [], text: '' };
  };

  const draw = (from: PagePoint, to: PagePoint, done: boolean): void => {
    const picked = kind === 'note' ? { boxes: [{ x: to[0], y: to[1], w: 0, h: 0 }], text: '' } : pick(from, to);
    if (!done) { setDrawing(kind === 'note' ? [] : picked.boxes); return; }
    setDrawing([]);
    if (picked.boxes.length === 0) return;
    const id = `${String(Date.now())}-${String(marks.length)}`;
    setMarks((all) => [...all, { id, pageIndex, kind, color, boxes: picked.boxes, text: picked.text, comment: '' }]);
    setFocusId(kind === 'note' ? id : null);
  };

  const here = marks.filter((m) => m.pageIndex === pageIndex);
  const hereBefore = existing.filter((m) => m.pageIndex === pageIndex);
  const ready = useMemo(() => marks.filter((m) => m.kind !== 'note' || m.comment.trim() !== ''), [marks]);
  const nothing = ready.length === 0 && removed.size === 0;
  const kindName = (k: ExistingMark['kind']): string => KIND_NAMES[k][isAr ? 0 : 1];

  return (
    <div className="page-work" data-testid="page-marks">
      <SegmentedControl<MarkKind>
        label={isAr ? 'ماذا تريد أن تضيف؟' : 'What do you want to add?'}
        value={kind}
        onChange={setKind}
        options={(['highlight', 'underline', 'strikeout', 'note'] as const).map((value) => ({ value, label: kindName(value) }))}
      />
      <div className="colour-row" role="radiogroup" aria-label={isAr ? 'اللون' : 'Colour'}>
        {COLOURS.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={c.value === color} aria-label={isAr ? c.ar : c.en} title={isAr ? c.ar : c.en} className="colour-dot" style={{ background: c.value }} onClick={() => { setColor(c.value); }} />
        ))}
        <span className="field-hint">
          {kind === 'note'
            ? (isAr ? 'اضغط على الصفحة حيث تريد الملاحظة.' : 'Tap the page where the note should be.')
            : (isAr ? 'مرّر فوق الكلمات، أو اضغط على كلمة واحدة.' : 'Draw across the words, or tap a single word.')}
        </span>
      </div>

      <PageBoard docKey={docKey} loadPdfBuffer={loadPdfBuffer} pageIndex={pageIndex} onPage={setPageIndex} onDraw={draw} onDrawCancelled={() => { setDrawing([]); }} label={isAr ? 'الصفحة: مرّر فوق الكلمات لتعليمها' : 'The page: draw across words to mark them'}>
        {hereBefore.map((m) => (
          <span key={m.ref} className={removed.has(m.ref) ? 'mark-before mark-before--gone' : 'mark-before'} style={boxStyle(m.box)} />
        ))}
        {here.flatMap((m) => m.boxes.map((b, i) => (
          <span key={`${m.id}-${String(i)}`} className={`mark mark--${m.kind}`} style={{ ...boxStyle(b), ['--mark-colour' as string]: m.color }} />
        )))}
        {drawing.map((b, i) => <span key={i} className={`mark mark--${kind}`} style={{ ...boxStyle(b), ['--mark-colour' as string]: color }} />)}
      </PageBoard>
      {!known && <p role="status" className="field-hint">{isAr ? 'جارٍ قراءة كلمات الصفحة…' : 'Reading the words on this page…'}</p>}
      {known && lines.length === 0 && <p className="field-hint">{isAr ? 'هذه الصفحة صورة بلا نص، فارسم مستطيلاً فوق المكان المطلوب.' : 'This page is a picture without text, so draw a box over the place you want.'}</p>}

      {marks.length > 0 && (
        <ul className="mark-list">
          {marks.map((m) => (
            <li key={m.id}>
              <button type="button" className="mark-list__place" onClick={() => { setPageIndex(m.pageIndex); }}>
                <span className="colour-dot colour-dot--small" style={{ background: m.color }} />
                {kindName(m.kind)} · {isAr ? 'ص' : 'p.'} {m.pageIndex + 1}
              </button>
              {m.text !== '' && <bdi className="mark-list__text">{m.text.replace(/[_.\u2026]{4,}/g, '…')}</bdi>}
              <textarea
                className="text-input"
                rows={m.kind === 'note' ? 2 : 1}
                dir="auto"
                autoFocus={m.id === focusId}
                aria-label={isAr ? 'التعليق' : 'Comment'}
                placeholder={m.kind === 'note' ? (isAr ? 'اكتب ملاحظتك' : 'Write your note') : (isAr ? 'أضف تعليقاً (اختياري)' : 'Add a comment (optional)')}
                value={m.comment}
                onChange={(e) => { const comment = e.target.value; setMarks((all) => all.map((o) => (o.id === m.id ? { ...o, comment } : o))); }}
              />
              <button type="button" className="btn btn--sm" onClick={() => { setMarks((all) => all.filter((o) => o.id !== m.id)); }}>{isAr ? 'احذف' : 'Remove'}</button>
            </li>
          ))}
        </ul>
      )}

      {existing.length > 0 && (
        <details className="more-settings">
          <summary>{isAr ? `تعليقات موجودة في الملف (${String(existing.length)})` : `Comments already in this file (${String(existing.length)})`}</summary>
          <div className="more-settings-body">
            <button type="button" className="btn btn--sm" onClick={() => { setRemoved(removed.size === existing.length ? new Set() : new Set(existing.map((m) => m.ref))); }}>
              {removed.size === existing.length ? (isAr ? 'أبقِ الكل' : 'Keep all') : (isAr ? 'احذف الكل' : 'Remove all')}
            </button>
            <ul className="mark-list">
              {existing.map((m) => {
                const gone = removed.has(m.ref);
                return (
                  <li key={m.ref}>
                    <button type="button" className="mark-list__place" onClick={() => { setPageIndex(m.pageIndex); }}>{kindName(m.kind)} · {isAr ? 'ص' : 'p.'} {m.pageIndex + 1}{m.author === '' ? '' : ` · ${m.author}`}</button>
                    {m.text !== '' && <bdi className="mark-list__text">{m.text}</bdi>}
                    <button type="button" className="btn btn--sm" aria-pressed={gone} onClick={() => { setRemoved((all) => { const next = new Set(all); if (gone) next.delete(m.ref); else next.add(m.ref); return next; }); }}>{gone ? (isAr ? 'أبقِه' : 'Keep it') : (isAr ? 'احذف' : 'Remove')}</button>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      )}

      {marks.length > 0 && (
        <label className="field">
          <span>{isAr ? 'اسمك على التعليقات (اختياري)' : 'Your name on the comments (optional)'}</span>
          <input className="text-input" type="text" dir="auto" autoComplete="off" value={author} onChange={(e) => { setAuthor(e.target.value); }} />
        </label>
      )}
      <button
        type="button"
        className="btn btn--primary page-work__run"
        disabled={busy || nothing}
        onClick={() => {
          onRunOperation({
            tool: 'mark-pdf', documentId: asDocumentId(docKey), mode: 'make', pageIndex: 0, author, removeRefs: [...removed],
            marks: ready.map(({ id, pageIndex: p, kind: k, color: c, boxes, comment }) => ({ id, pageIndex: p, kind: k, color: c, boxes, comment })),
            outputFileName: buildCleanOutputName(fileName, 'marked'),
          });
        }}
      >
        {isAr ? 'احفظ نسخة بالعلامات' : 'Save a copy with the marks'}
      </button>
      {nothing && marks.length > 0 && <p className="field-hint">{isAr ? 'اكتب شيئاً في الملاحظة أولاً.' : 'Write something in the note first.'}</p>}
    </div>
  );
}
