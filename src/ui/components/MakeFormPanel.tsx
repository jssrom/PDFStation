import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { asDocumentId } from '@core/types';
import type { FormFieldKind, FormFieldPlan, MakeFormOperation, PageBox } from '@core/types.pageWork';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import type { PagePoint } from '@core/utils/pageSelection';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { NOTHING, PageBoard, boxStyle, readFromPage } from './PageBoard';
import type { PagePanelProps } from './PageMarksPanel';
import { SegmentedControl } from './SegmentedControl';

const KINDS: readonly { readonly value: FormFieldKind; readonly ar: string; readonly en: string }[] = [
  { value: 'text', ar: 'نص', en: 'Text' },
  { value: 'long-text', ar: 'نص طويل', en: 'Long text' },
  { value: 'date', ar: 'تاريخ', en: 'Date' },
  { value: 'checkbox', ar: 'مربع اختيار', en: 'Tick box' },
  { value: 'choice', ar: 'قائمة', en: 'List' },
];
/** What a single tap puts down. */
const TAP_SIZE: Readonly<Record<FormFieldKind, readonly [number, number]>> = { text: [0.3, 0.022], 'long-text': [0.5, 0.08], date: [0.18, 0.022], checkbox: [0.022, 0.0155], choice: [0.25, 0.022] };

type Search = { readonly kind: 'looking'; readonly percent: number } | { readonly kind: 'done'; readonly found: number; readonly before: number } | { readonly kind: 'error'; readonly message: string };

const newFieldId = (): string => `new-${String(Date.now())}`;

/** Make a Fillable Form: finds the empty places by itself, and lets the person change them. */
export function MakeFormPanel(props: PagePanelProps<MakeFormOperation>) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  if (props.docKey === null) {
    return <p className="field-hint">{isAr ? 'أضف استمارة PDF. نبحث عن السطور والخانات الفارغة ونحوّلها إلى حقول يكتب فيها الناس من هواتفهم.' : 'Add a PDF form. We look for its empty lines and boxes and turn them into fields that people can type in, on a phone too.'}</p>;
  }
  return <FormMaker key={props.docKey} {...props} docKey={props.docKey} isAr={isAr} />;
}

function FormMaker({ docKey, fileName, busy, loadPdfBuffer, onRunOperation, isAr }: PagePanelProps<MakeFormOperation> & { readonly docKey: string; readonly isAr: boolean }) {
  const [search, setSearch] = useState<Search>({ kind: 'looking', percent: 0 });
  const [fields, setFields] = useState<readonly FormFieldPlan[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [kind, setKind] = useState<FormFieldKind>('text');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<PageBox | null>(null);
  /** The field under the finger, and where it was before it was moved. */
  const moving = useRef<{ readonly id: string; readonly box: PageBox } | null>(null);
  const latest = useRef({ loadPdfBuffer, isAr });
  useEffect(() => { latest.current = { loadPdfBuffer, isAr }; });

  useEffect(() => {
    const controller = new AbortController();
    const stopped = (): boolean => controller.signal.aborted;
    void latest.current.loadPdfBuffer()
      .then((buffer) => (buffer === null ? NOTHING : readFromPage(docKey, buffer, { tool: 'make-form' }, (percent) => { if (!stopped()) setSearch({ kind: 'looking', percent }); })))
      .then((result) => {
        if (stopped()) return;
        const found = result.fields ?? [];
        setFields(found);
        setPageIndex(found[0]?.pageIndex ?? 0);
        setSearch({ kind: 'done', found: found.length, before: result.existingFields ?? 0 });
      })
      .catch((error: unknown) => { if (!stopped()) setSearch({ kind: 'error', message: localizeToolboxError(error, latest.current.isAr ? 'ar' : 'en') }); });
    return () => { controller.abort(); };
  }, [docKey]);

  const change = (id: string, part: Partial<FormFieldPlan>): void => { setFields((all) => all.map((f) => (f.id === id ? { ...f, ...part } : f))); };
  const here = fields.filter((f) => f.pageIndex === pageIndex);
  const chosen = fields.find((f) => f.id === chosenId) ?? null;
  const kindName = (k: FormFieldKind): string => { const names = KINDS.find((o) => o.value === k); return (isAr ? names?.ar : names?.en) ?? ''; };

  const place = (box: PageBox): PageBox => {
    const w = Math.min(1, Math.max(0.008, box.w));
    const h = Math.min(1, Math.max(0.006, box.h));
    return { x: Math.min(1 - w, Math.max(0, box.x)), y: Math.min(1 - h, Math.max(0, box.y)), w, h };
  };

  const draw = (from: PagePoint, to: PagePoint, done: boolean): void => {
    const start = from[0] === to[0] && from[1] === to[1];
    if (moving.current === null && start && !done) {
      const under = here.filter((f) => from[0] >= f.box.x && from[0] <= f.box.x + f.box.w && from[1] >= f.box.y && from[1] <= f.box.y + f.box.h).at(-1);
      if (under !== undefined) { moving.current = { id: under.id, box: under.box }; setChosenId(under.id); return; }
    }
    if (moving.current !== null) {
      const { id, box } = moving.current;
      const far = Math.hypot(to[0] - from[0], to[1] - from[1]) > 0.008;
      if (far) change(id, { box: place({ ...box, x: box.x + to[0] - from[0], y: box.y + to[1] - from[1] }) });
      if (done) moving.current = null;
      return;
    }
    const drawn = { x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w: Math.abs(to[0] - from[0]), h: Math.abs(to[1] - from[1]) };
    if (!done) { setDrawing(drawn); return; }
    setDrawing(null);
    const [w, h] = TAP_SIZE[kind];
    const small = drawn.w < 0.012 || (kind !== 'checkbox' && drawn.h < 0.005 && drawn.w < 0.03);
    const box = place(small ? { x: from[0], y: from[1] - h / 2, w, h } : { ...drawn, h: Math.max(drawn.h, kind === 'checkbox' ? 0.008 : 0.016) });
    const id = newFieldId();
    const rtl = here.length > 0 ? here.filter((f) => f.rtl).length * 2 >= here.length : isAr;
    setFields((all) => [...all, { id, pageIndex, kind, box, label: '', options: kind === 'choice' ? (isAr ? ['نعم', 'لا'] : ['Yes', 'No']) : [], required: false, rtl, framed: true }]);
    setChosenId(id);
  };

  const moveByKeys = (e: KeyboardEvent, field: FormFieldPlan): void => {
    const step = 0.004;
    const by: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setFields((all) => all.filter((f) => f.id !== field.id)); return; }
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    const b = field.box;
    change(field.id, { box: place(e.shiftKey ? { ...b, w: b.w + d[0], h: b.h + d[1] } : { ...b, x: b.x + d[0], y: b.y + d[1] }) });
  };

  return (
    <div className="page-work" data-testid="make-form">
      {search.kind === 'looking' && <p role="status" className="field-hint">{isAr ? 'نبحث عن الخانات الفارغة…' : 'Looking for the empty places…'} {search.percent > 0 ? `${String(search.percent)}%` : ''}</p>}
      {search.kind === 'error' && <p className="alert-banner alert-banner--danger" role="alert">{search.message}</p>}
      {search.kind === 'done' && (
        <p role="status" className="alert-banner alert-banner--info">
          {search.found > 0
            ? (isAr ? `وجدنا ${String(search.found)} من الخانات الفارغة. راجعها، ثم أضف ما ينقص.` : `Found ${String(search.found)} empty places. Check them, then add what is missing.`)
            : (isAr ? 'لم نجد خانات فارغة. اختر نوع الحقل ثم ارسمه على الصفحة.' : 'No empty places found. Choose a kind of field and draw it on the page.')}
          {search.before > 0 && (isAr ? ` في الملف أصلاً ${String(search.before)} حقلاً، وستبقى كما هي.` : ` The file already has ${String(search.before)} fields; they stay as they are.`)}
        </p>
      )}

      <SegmentedControl<FormFieldKind> label={isAr ? 'أضف حقلاً: اختر النوع ثم ارسمه أو اضغط مكانه' : 'Add a field: choose the kind, then draw it or tap its place'} value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k.value, label: isAr ? k.ar : k.en }))} />

      <PageBoard docKey={docKey} loadPdfBuffer={loadPdfBuffer} pageIndex={pageIndex} onPage={setPageIndex} onDraw={draw} onDrawCancelled={() => { setDrawing(null); if (moving.current !== null) { change(moving.current.id, { box: moving.current.box }); moving.current = null; } }} label={isAr ? 'الصفحة وحقولها' : 'The page and its fields'}>
        {here.map((f) => (
          <button
            key={f.id}
            type="button"
            className={f.id === chosenId ? 'form-spot form-spot--chosen' : 'form-spot'}
            style={boxStyle(f.box)}
            aria-label={`${kindName(f.kind)}: ${f.label === '' ? (isAr ? 'بلا اسم' : 'no name') : f.label}`}
            title={f.label}
            onFocus={() => { setChosenId(f.id); }}
            onKeyDown={(e) => { moveByKeys(e, f); }}
          />
        ))}
        {drawing !== null && <span className="form-spot form-spot--drawing" style={boxStyle(drawing)} />}
      </PageBoard>

      {chosen !== null && chosen.pageIndex === pageIndex && (
        <fieldset className="form-spot-editor">
          <legend>{isAr ? 'الحقل المحدد' : 'The chosen field'}</legend>
          <label className="field">
            <span>{isAr ? 'اسم الحقل' : 'Name of the field'}</span>
            <input className="text-input" type="text" dir="auto" value={chosen.label} placeholder={isAr ? 'مثال: الاسم الكامل' : 'Such as: Full name'} onChange={(e) => { change(chosen.id, { label: e.target.value }); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'النوع' : 'Kind'}</span>
            <select className="select-input" value={chosen.kind} onChange={(e) => { const next = KINDS.find((k) => k.value === e.target.value)?.value ?? 'text'; change(chosen.id, { kind: next, ...(next === 'choice' && chosen.options.length === 0 ? { options: isAr ? ['نعم', 'لا'] : ['Yes', 'No'] } : {}) }); }}>
              {KINDS.map((k) => <option key={k.value} value={k.value}>{isAr ? k.ar : k.en}</option>)}
            </select>
          </label>
          {chosen.kind === 'choice' && (
            <label className="field">
              <span>{isAr ? 'الخيارات، كل خيار في سطر' : 'The choices, one on each line'}</span>
              <textarea className="text-input" rows={3} dir="auto" value={chosen.options.join('\n')} onChange={(e) => { change(chosen.id, { options: e.target.value.split('\n') }); }} />
            </label>
          )}
          <label className="checkbox-label"><input type="checkbox" checked={chosen.required} onChange={(e) => { change(chosen.id, { required: e.target.checked }); }} /><span>{isAr ? 'يجب تعبئته' : 'Must be filled in'}</span></label>
          {chosen.kind !== 'checkbox' && chosen.kind !== 'choice' && <label className="checkbox-label"><input type="checkbox" checked={chosen.rtl} onChange={(e) => { change(chosen.id, { rtl: e.target.checked }); }} /><span>{isAr ? 'الكتابة تبدأ من اليمين' : 'Writing starts at the right'}</span></label>}
          <label className="checkbox-label"><input type="checkbox" checked={chosen.framed} onChange={(e) => { change(chosen.id, { framed: e.target.checked }); }} /><span>{isAr ? 'ارسم إطاراً رفيعاً حوله' : 'Draw a thin frame around it'}</span></label>
          <button type="button" className="btn btn--sm" onClick={() => { setFields((all) => all.filter((f) => f.id !== chosen.id)); setChosenId(null); }}>{isAr ? 'احذف هذا الحقل' : 'Remove this field'}</button>
        </fieldset>
      )}

      {fields.length > 0 && (
        <div className="actions-row">
          <span className="meta-chip">{isAr ? `${String(fields.length)} حقول في الملف، ${String(here.length)} في هذه الصفحة` : `${String(fields.length)} fields in all, ${String(here.length)} on this page`}</span>
          <button type="button" className="btn btn--sm" onClick={() => { setFields((all) => all.filter((f) => f.pageIndex !== pageIndex)); setChosenId(null); }} disabled={here.length === 0}>{isAr ? 'امسح حقول هذه الصفحة' : 'Clear this page'}</button>
        </div>
      )}
      <button
        type="button"
        className="btn btn--primary page-work__run"
        disabled={busy || fields.length === 0}
        onClick={() => { onRunOperation({ tool: 'make-form', documentId: asDocumentId(docKey), mode: 'make', fields, outputFileName: buildCleanOutputName(fileName, 'form') }); }}
      >
        {isAr ? 'أنشئ الاستمارة' : 'Make the form'}
      </button>
    </div>
  );
}
