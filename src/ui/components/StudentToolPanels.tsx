import { asDocumentId, type DocumentId } from '@core/types';
import { useState, type ChangeEvent } from 'react';
import type { BookmarkNodeInput, FrontMatterStyle, RedactionBox } from '@core/types.campus';
import type { BrowserBatchAction, GlossaryTermEntry, OcclusionMaskBox, ThesisFormatRules } from '@core/types.student';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { buildMistakeReviewSchedule, loadMistakeScheduleLocally, saveMistakeScheduleLocally, type MistakeReviewSchedule } from '@core/engines/student/revisionPlannerEngine';
import { getLocalIsoDate } from '@core/utils/securityUtils';
import type { FiguresTablesAuditReport } from '@core/utils/universityAcademicUtils';
import { parseUploadRuleText } from '@core/utils/uxIntelligence';
import { auditCourseReaderPermissions } from '@core/utils/courseAssessmentUtils';
import {
  buildSolutionReplaySteps,
  markFirstMissedSolutionStep,
  matchAnnotatedSlidesToRevisedDeck,
  moveSolutionDivider,
  type SlideNoteTransferResult,
  type SolutionReplayState,
} from '@core/utils/everydayAndClassroomUtils';
import { useI18n } from '@i18n/I18nProvider';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { EverydayAndClassroomDrawers } from './EverydayAndClassroomDrawers';
import { SegmentedControl } from './SegmentedControl';

export interface Stage5OptionsState {
  // Browser Batch
  readonly batchAction: BrowserBatchAction;
  readonly batchNamePattern: string;
  // Collate Duplex
  readonly collateReverseBacks: boolean;
  // Group Project Merge
  readonly groupProjectTitle: string;
  readonly groupContinuousNumbers: boolean;
  readonly groupMemberNames: Readonly<Record<string, string>>;
  // LMS Submission Checker
  readonly lmsMaxSizeMb: number;
  readonly lmsRequireA4: boolean;
  // Thesis Wizard
  readonly thesisDirection: 'rtl' | 'ltr';
  readonly thesisTemplate: 'classic' | 'modern' | 'calligraphic';
  readonly thesisAccentColor: string;
  readonly thesisUniversity: string;
  readonly thesisDepartment: string;
  readonly thesisTitle: string;
  readonly thesisStudentName: string;
  readonly thesisStudentId: string;
  readonly thesisSupervisor: string;
  readonly thesisDate: string;
  readonly thesisIncludeDeclaration: boolean;
  readonly thesisDeclarationText: string;
  readonly thesisIncludeBilingualAbstract: boolean;
  readonly thesisAbstractArabic: string;
  readonly thesisAbstractEnglish: string;
  readonly thesisIncludeToc: boolean;
  // Student Expansion (Stage 6)
  readonly bibText: string;
  readonly bibStyle: 'apa' | 'ieee';
  readonly bibLanguage: 'en' | 'ar';
  readonly wcLimitPerChapter: number;
  readonly wcExcludeCover: number;
  readonly wcExcludeLast: number;
  readonly quizTitle: string;
  readonly thesisChapters: readonly BookmarkNodeInput[];
  readonly thesisFrontStyle: FrontMatterStyle;
  readonly thesisMainDigits: 'arabic-indic' | 'western';
  // Stage 6 Student Revision Suite
  readonly formatRules: ThesisFormatRules;
  readonly cheatSheetBoxes: readonly RedactionBox[];
  readonly cheatSheetColumns: 2 | 3;
  readonly cheatSheetTitle: string;
  readonly coursePackTitle: string;
  readonly coursePackSemester: string;
  readonly notebookRemoveGrid: boolean;
  readonly notebookDarkenStrength: number;
  readonly notebookDpi: 150 | 200;
  readonly pastPaperBoxes: readonly RedactionBox[];
  readonly pastPaperBundleKeyZip: boolean;
  // v5 Stage 4 Student Pro Suite (09-14)
  readonly citationContextChars: number;
  readonly occlusionMasks: readonly OcclusionMaskBox[];
  readonly occlusionDeckTitle: string;
  readonly occlusionExportAnkiZip: boolean;
  readonly glossaryTitle: string;
  readonly glossaryEntries: readonly GlossaryTermEntry[];
  readonly glossaryAutoExtract: boolean;
  readonly readingWpm: number;
  readonly readingTargetMinutes: number;
  readonly readingStartPage: number;
  readonly readingExcludeRefPages: number;
  readonly receiptCourseName: string;
}

export interface StudentToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly stage5: Stage5OptionsState;
  readonly onChange: <K extends keyof Stage5OptionsState>(key: K, value: Stage5OptionsState[K]) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly totalDocsCount: number;
  readonly loadedDocsMeta: readonly { readonly id: string; readonly fileName: string }[];
  readonly activeDocKey?: string | null;
  readonly loadActivePdfBuffer?: () => Promise<ArrayBuffer | null>;
  readonly loadDocBufferById?: (docId: DocumentId) => Promise<ArrayBuffer>;
}

export function StudentToolPanels({
  activeTool,
  stage5,
  onChange,
  arabicFontName,
  onSelectArabicFont,
  totalDocsCount,
  loadedDocsMeta,
  activeDocKey = null,
  loadActivePdfBuffer,
  loadDocBufferById,
}: StudentToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [thesisStep, setThesisStep] = useState<'details' | 'abstract' | 'toc'>('details');
  const [verifyReceiptHash, setVerifyReceiptHash] = useState('');
  const [uploadRuleText, setUploadRuleText] = useState('');
  const [missedBoxIndices, setMissedBoxIndices] = useState<readonly number[]>([]);
  const [mistakePlan, setMistakePlan] = useState<MistakeReviewSchedule | null>(loadMistakeScheduleLocally);
  const [figTabReport, setFigTabReport] = useState<FiguresTablesAuditReport | null>(null);
  const [figTabBusy, setFigTabBusy] = useState(false);
  const [weeklyLecturer, setWeeklyLecturer] = useState('');
  const [weeklyMetaByDoc, setWeeklyMetaByDoc] = useState<Readonly<Record<string, { readonly week: number; readonly citation: string; readonly origPages: string; readonly permission: string }>>>({});
  const [weeklyExportMsg, setWeeklyExportMsg] = useState<string | null>(null);
  const [weeklyExportBusy, setWeeklyExportBusy] = useState(false);
  // Stage 3 Roadmap (#05, #06, #07) local panel state
  const [solutionDraftText, setSolutionDraftText] = useState('1. Write known values: m = 2 kg, v = 5 m/s\n2. Apply kinetic energy formula: KE = 0.5 * m * v^2\n3. Substitute: KE = 0.5 * 2 * 25\n4. Final answer: KE = 25 J');
  const [solutionReplay, setSolutionReplay] = useState<SolutionReplayState>(() => buildSolutionReplaySteps('1. Write known values: m = 2 kg, v = 5 m/s\n2. Apply kinetic energy formula: KE = 0.5 * m * v^2\n3. Substitute: KE = 0.5 * 2 * 25\n4. Final answer: KE = 25 J'));
  const [formulaMetaByIdx, setFormulaMetaByIdx] = useState<Readonly<Record<number, { readonly title: string; readonly vars: string; readonly exPage: string }>>>({});
  const [formulaIndexMsg, setFormulaIndexMsg] = useState<string | null>(null);
  const [refreshOldNotes, setRefreshOldNotes] = useState('1: Focus on boundary conditions\n2: Memorize Carnot proof');
  const [refreshResult, setRefreshResult] = useState<SlideNoteTransferResult | null>(null);
  // Stage 4 Roadmap (#13 Viva Brief & #16 Course Reader Permission Expiry Trace)
  const [vivaThesisTitle, setVivaThesisTitle] = useState('');
  const [vivaCandidateLabel, setVivaCandidateLabel] = useState('');
  const [vivaItems, setVivaItems] = useState<readonly { readonly pageNumber1: number; readonly passageExcerpt: string; readonly question: string; readonly privateExaminerNote: string }[]>([
    { pageNumber1: 12, passageExcerpt: 'The linear approximation assumes steady-state thermal equilibrium.', question: 'Under what boundary conditions does this assumption break down?', privateExaminerNote: 'Check if candidate mentions transient Biot number > 0.1.' },
  ]);
  const [vivaNewPage, setVivaNewPage] = useState(1);
  const [vivaNewPassage, setVivaNewPassage] = useState('');
  const [vivaNewQuestion, setVivaNewQuestion] = useState('');
  const [vivaNewNote, setVivaNewNote] = useState('');
  const [vivaExportMsg, setVivaExportMsg] = useState<string | null>(null);
  const [readerTermStartIso, setReaderTermStartIso] = useState('2026-09-01');
  const [weeklyExpiryByDoc, setWeeklyExpiryByDoc] = useState<Readonly<Record<string, string>>>({});
  const [verifyResultMsg, setVerifyResultMsg] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const handleFont = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    if (f !== undefined) onSelectArabicFont(f);
    e.target.value = '';
  };

  if (activeTool === 'browser-batch') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'العملية على جميع الملفات' : 'Batch Action'}</span>
          <select className="select-input" value={stage5.batchAction} onChange={(e) => { onChange('batchAction', e.target.value as BrowserBatchAction); }}>
            <option value="compress-balanced">{isAr ? 'ضغط متوازن للجميع' : 'Balanced Compress All'}</option>
            <option value="wipe-metadata">{isAr ? 'مسح البيانات الوصفية للخصوصية' : 'Wipe Privacy Metadata All'}</option>
            <option value="flatten-sanitize">{isAr ? 'قفل التعديل وحذف الأكواد' : 'Lock & Sanitize All'}</option>
            <option value="rename-only">{isAr ? 'إعادة تسمية وتجميع في ZIP فقط' : 'Batch Rename Only (ZIP)'}</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'نمط التسمية ({name}، {n}، {date})' : 'Filename Pattern ({name}, {n}, {date})'}</span>
          <input type="text" dir="ltr" className="text-input" value={stage5.batchNamePattern} onChange={(e) => { onChange('batchNamePattern', e.target.value); }} placeholder="{n}_{name}-clean" />
        </label>
      </div>
    );
  }

  if (activeTool === 'collate-duplex') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {totalDocsCount < 2
            ? (isAr ? 'ارفع ملف الصفحات الأمامية أولاً، ثم ملف الصفحات الخلفية ثانياً.' : 'Upload the Fronts PDF first, then the Backs PDF second.')
            : (isAr ? '✓ الملفان جاهزان للدمج المتبادل (أمام/خلف).' : '✓ Both scan batches loaded and ready to interleave.')}
        </p>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.collateReverseBacks} onChange={(e) => { onChange('collateReverseBacks', e.target.checked); }} />
          <span>{isAr ? 'عكس ترتيب الصفحات الخلفية (مطلوب لمعظم الماسحات عند قلب الرزمة)' : 'Reverse backs order (standard when flipping a stack in a simplex scanner)'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'group-project-merge') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'عنوان المشروع الجماعي' : 'Group Project Title'}</span>
            <input type="text" className="text-input" value={stage5.groupProjectTitle} onChange={(e) => { onChange('groupProjectTitle', e.target.value); }} placeholder={isAr ? 'مشروع التخرج — المجموعة 3' : 'CS401 Group Project'} />
          </label>
          <label className="field">
            <span>{isAr ? 'خط عربي لصفحات الفواصل (اختياري)' : 'Arabic Font for Divider Pages (Optional)'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} />
            {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.groupContinuousNumbers} onChange={(e) => { onChange('groupContinuousNumbers', e.target.checked); }} />
          <span>{isAr ? 'إضافة ترقيم مستمر لجميع صفحات المشروع المدمج' : 'Add continuous page numbering across all merged sections'}</span>
        </label>
        {loadedDocsMeta.length > 0 && (
          <ul className="doc-list" style={{ marginBlockStart: '0.5rem' }}>
            {loadedDocsMeta.map((d, idx) => (
              <li key={d.id} className="doc-item">
                <span><strong>#{idx + 1}</strong> <bdi>{d.fileName}</bdi></span>
                <input type="text" className="text-input" style={{ maxInlineSize: '240px' }} value={stage5.groupMemberNames[d.id] ?? ''} placeholder={isAr ? 'اسم العضو صاحب هذا الجزء' : 'Team member name'} onChange={(e) => { onChange('groupMemberNames', { ...stage5.groupMemberNames, [d.id]: e.target.value }); }} />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (activeTool === 'highlights-to-notes') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يستخرج الملاحظات والتظليلات في الملف ويصدّر لك ملفي Markdown للمذاكرة وCSV متوافق مباشرة مع بطاقات Anki.'
            : 'Extracts highlights and annotations into both a Markdown study sheet and an Anki-importable CSV flashcard deck.'}
        </p>
        <details className="result-more-menu" data-drawer-id="drawer-refresh-lecture-notes">
          <summary>{isAr ? '🔄 تحديث ملاحظات المحاضرة مع نسخة شرائح معدّلة (نقل للمطابق فقط + قائمة مراجعة للمتغيّر)' : '🔄 Refresh Lecture Notes Against a Revised Deck (Exact Transfers + Changed Review Queue)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <label className="field">
              <span>{isAr ? 'ملاحظاتك القديمة (رقم الشريحة: الملاحظة — سطر لكل شريحة)' : 'Existing slide notes (slideNumber: note — one per line)'}</span>
              <textarea className="text-input" rows={3} value={refreshOldNotes} onChange={(e) => { setRefreshOldNotes(e.target.value); }} />
            </label>
            <label className="btn btn--sm btn--primary">
              <span>⬆ {isAr ? 'اختيار نسخة الشرائح المعدّلة ومطابقة الملاحظات' : 'Select Revised Slide Deck PDF & Match Notes'}</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const revFile = e.target.files?.[0];
                  if (revFile !== undefined && loadActivePdfBuffer !== undefined) {
                    void Promise.all([loadActivePdfBuffer(), revFile.arrayBuffer()])
                      .then(async ([oldBuf, newBuf]) => {
                        if (oldBuf === null) return;
                        const { openLocalPdfJsDocument } = await import('@core/rendering/pdfjsLoader');
                        const readPages = async (b: ArrayBuffer): Promise<readonly string[]> => {
                          const d = await openLocalPdfJsDocument(new Uint8Array(b));
                          const out: string[] = [];
                          try {
                            for (let p = 1; p <= d.numPages; p += 1) {
                              const pg = await d.getPage(p);
                              try {
                                const tc = await pg.getTextContent();
                                out.push(tc.items.map((it) => it.str ?? '').join(' '));
                              } finally {
                                pg.cleanup();
                              }
                            }
                          } finally {
                            await d.destroy();
                          }
                          return out;
                        };
                        const [oldPages, newPages] = await Promise.all([readPages(oldBuf), readPages(newBuf)]);
                        const parsedNotes = refreshOldNotes
                          .split('\n')
                          .map((ln) => ln.trim())
                          .filter((ln) => ln.includes(':'))
                          .map((ln) => {
                            const idx = ln.indexOf(':');
                            const pg1 = Number.parseInt(ln.slice(0, idx).trim(), 10);
                            return { oldSlideNumber1: Number.isFinite(pg1) && pg1 >= 1 ? pg1 : 1, noteText: ln.slice(idx + 1).trim() };
                          })
                          .filter((item) => item.noteText.length > 0);
                        setRefreshResult(matchAnnotatedSlidesToRevisedDeck(oldPages, parsedNotes, newPages));
                      })
                      .catch(() => { setRefreshResult(null); });
                  }
                  e.target.value = '';
                }}
              />
            </label>
            {refreshResult !== null && (
              <div className="tool-panel" style={{ gap: '0.4rem' }}>
                <p className="field-hint text-safe" style={{ margin: 0 }}>
                  {isAr
                    ? `✓ نُقلت تلقائياً (تطابق تام): ${String(refreshResult.transferred.length)} · بانتظار مراجعتك (شرائح معدّلة): ${String(refreshResult.reviewQueue.length)}`
                    : `✓ Auto-transferred (exact match): ${String(refreshResult.transferred.length)} · Queued for review (changed slides): ${String(refreshResult.reviewQueue.length)}`}
                </p>
                {refreshResult.reviewQueue.length > 0 && (
                  <ul className="doc-list">
                    {refreshResult.reviewQueue.map((q, qi) => (
                      <li key={`rq-${String(qi)}`} className="doc-item">
                        <span><strong>S{String(q.oldSlideNumber1)}</strong>: {q.noteText} — {isAr ? q.reasonAr : q.reasonEn}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'lms-submission-check') {
    const applyRule = (): void => {
      const parsed = parseUploadRuleText(uploadRuleText);
      if (parsed.maxSizeMb !== null) onChange('lmsMaxSizeMb', parsed.maxSizeMb);
      if (parsed.requireA4) onChange('lmsRequireA4', true);
    };
    return (
      <div className="tool-panel">
        <div className="upload-rule-box">
          <label className="field">
            <span>{isAr ? 'الصق شرط البوابة (مثال: ملف واحد تحت 2 ميجا، A4، بدون كلمة مرور)' : 'Paste portal upload rule (e.g. "one PDF under 2 MB, A4, no password")'}</span>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1 }}
                value={uploadRuleText}
                onChange={(e) => { setUploadRuleText(e.target.value); }}
                placeholder={isAr ? 'ملف PDF واحد تحت ٢ ميجا، A4، بدون كلمة مرور' : 'One PDF under 2 MB, A4, no password'}
              />
              <button type="button" className="btn btn--sm" disabled={uploadRuleText.trim().length === 0} onClick={applyRule}>
                {isAr ? 'تطبيق الشروط' : 'Apply Rule'}
              </button>
            </div>
          </label>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'الحد الأقصى للحجم في بوابة الجامعة (MB)' : 'Portal Max File Size (MB)'}</span>
            <input type="number" min={0.5} max={100} step={0.5} className="text-input" value={stage5.lmsMaxSizeMb} onChange={(e) => { onChange('lmsMaxSizeMb', Math.max(0.5, Number(e.target.value) || 5)); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.lmsRequireA4} onChange={(e) => { onChange('lmsRequireA4', e.target.checked); }} />
          <span>{isAr ? 'التحقق من أن جميع الصفحات بمقاس A4' : 'Require uniform A4 page dimensions'}</span>
        </label>
        <EverydayAndClassroomDrawers scope="student" />
      </div>
    );
  }

  if (activeTool === 'bibtex-references') {
    const handleBibFile = (e: ChangeEvent<HTMLInputElement>): void => {
      const f = e.target.files?.[0];
      if (f !== undefined) {
        void f.text().then((txt) => { onChange('bibText', txt); });
      }
      e.target.value = '';
    };
    return (
      <div className="tool-panel">
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <label className="btn btn--sm">
            <span>⬆ {isAr ? 'استيراد ملف .bib أو .ris' : 'Import .bib or .ris File'}</span>
            <input type="file" accept=".bib,.ris,.txt" onChange={handleBibFile} style={{ display: 'none' }} />
          </label>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              onChange(
                'bibText',
                '@article{alharthi2026,\n  author = {Al-Harthi, S. and Al-Kindi, M.},\n  title = {Offline-First Arabic Document Engineering},\n  journal = {Journal of Open Web Systems},\n  year = {2026},\n  volume = {14},\n  pages = {102--118}\n}',
              );
            }}
          >
            🧪 {isAr ? 'مثال BibTeX جاهز' : 'Load Sample BibTeX'}
          </button>
        </div>
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'نمط التوثيق' : 'Citation Style'}
            value={stage5.bibStyle}
            onChange={(val) => { onChange('bibStyle', val); }}
            options={[
              { value: 'apa' as const, label: 'APA 7th' },
              { value: 'ieee' as const, label: 'IEEE [1]' },
            ]}
          />
          <SegmentedControl
            label={isAr ? 'لغة القائمة' : 'Reference Language'}
            value={stage5.bibLanguage}
            onChange={(val) => { onChange('bibLanguage', val); }}
            options={[
              { value: 'en' as const, label: 'English' },
              { value: 'ar' as const, label: 'العربية' },
            ]}
          />
          <label className="field">
            <span>{isAr ? 'خط عربي للمراجع العربية (اختياري)' : 'Arabic Font (Optional)'}</span>
            <input type="file" accept=".ttf,.otf" onChange={handleFont} />
            {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
          </label>
        </div>
        <label className="field">
          <span>{isAr ? 'محتوى BibTeX أو RIS (من Zotero أو Mendeley)' : 'BibTeX or RIS Entries (from Zotero / Mendeley)'}</span>
          <textarea
            className="text-input"
            dir="ltr"
            rows={7}
            value={stage5.bibText}
            onChange={(e) => { onChange('bibText', e.target.value); }}
            placeholder="@article{key, author={...}, title={...}, journal={...}, year={2026}}"
          />
        </label>
        <p className="field-hint">
          {isAr
            ? 'إذا أضفت ملف PDF في الأعلى فستُلحق قائمة المراجع بنهايته، وإلا فسيتم إنشاء ملف مراجع مستقل.'
            : 'If a PDF is loaded above, references are appended to its end; otherwise a standalone References PDF is created.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'chapter-word-count') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'الحد الأقصى للكلمات لكل فصل' : 'Max Words per Chapter'}</span>
          <input type="number" min={100} max={100000} step={250} className="text-input" value={stage5.wcLimitPerChapter} onChange={(e) => { onChange('wcLimitPerChapter', Math.max(100, Number(e.target.value) || 5000)); }} />
        </label>
        <label className="field">
          <span>{isAr ? 'استبعاد أول N صفحة (الغلاف/التمهيد)' : 'Exclude First N Cover Pages'}</span>
          <input type="number" min={0} max={50} className="text-input" value={stage5.wcExcludeCover} onChange={(e) => { onChange('wcExcludeCover', Math.max(0, Number(e.target.value) || 0)); }} />
        </label>
        <label className="field">
          <span>{isAr ? 'استبعاد آخر N صفحة (المراجع/الملاحق)' : 'Exclude Last N Reference Pages'}</span>
          <input type="number" min={0} max={50} className="text-input" value={stage5.wcExcludeLast} onChange={(e) => { onChange('wcExcludeLast', Math.max(0, Number(e.target.value) || 0)); }} />
        </label>
      </div>
    );
  }

  if (activeTool === 'highlights-to-quiz') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'عنوان ورقة الاختبار الذاتي' : 'Self-Study Quiz Title'}</span>
          <input type="text" className="text-input" value={stage5.quizTitle} onChange={(e) => { onChange('quizTitle', e.target.value); }} placeholder={isAr ? 'اختبار المراجعة الذاتي' : 'Chapter Review Fill-in-the-Blank Quiz'} />
        </label>
        <label className="field">
          <span>{isAr ? 'خط عربي للتظليلات العربية (اختياري)' : 'Arabic Font for Arabic Highlights (Optional)'}</span>
          <input type="file" accept=".ttf,.otf" onChange={handleFont} />
          {arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}
        </label>
      </div>
    );
  }

  if (activeTool === 'source-linked-citations') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'طول الاقتباس السياقي المحيط (حرف)' : 'Surrounding quotation context (chars each side)'}</span>
          <input type="number" min={40} max={260} step={20} className="text-input" value={stage5.citationContextChars} onChange={(e) => { onChange('citationContextChars', Math.min(260, Math.max(40, Number(e.target.value) || 100))); }} />
        </label>
        <p className="field-hint" style={{ alignSelf: 'end', margin: 0 }}>
          {isAr
            ? 'يصدّر كل تظليل مع رقم الصفحة المطبوع (/PageLabels) ورقم PDF واسم الفصل واقتباس محيط، ويميّز الصفحات غير المؤكدة.'
            : 'Exports each highlight with printed page label, PDF index, chapter title, and surrounding quotation, flagging uncertain page labels.'}
        </p>
        <details className="result-more-menu" data-drawer-id="drawer-viva-brief" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '🎓 إعداد ملف المناقشة الشفهية Viva Brief (نسخة ممتحن خاصة + نسخة طالب نظيفة)' : '🎓 Build a Viva Brief (Private Examiner Copy + Clean Candidate Copy)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'عنوان الرسالة' : 'Thesis title'}</span><input type="text" className="text-input" value={vivaThesisTitle} onChange={(e) => { setVivaThesisTitle(e.target.value); }} placeholder="MSc Thesis — Thermal Modeling" /></label>
              <label className="field"><span>{isAr ? 'اسم/رمز الطالب' : 'Candidate label'}</span><input type="text" className="text-input" value={vivaCandidateLabel} onChange={(e) => { setVivaCandidateLabel(e.target.value); }} placeholder="Candidate #2026-04" /></label>
            </div>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الصفحة' : 'Page #'}</span><input type="number" min={1} className="text-input" value={vivaNewPage} onChange={(e) => { setVivaNewPage(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'المقطع المقتبس' : 'Selected passage'}</span><input type="text" className="text-input" value={vivaNewPassage} onChange={(e) => { setVivaNewPassage(e.target.value); }} /></label>
              <label className="field"><span>{isAr ? 'سؤال المناقشة' : 'Viva question'}</span><input type="text" className="text-input" value={vivaNewQuestion} onChange={(e) => { setVivaNewQuestion(e.target.value); }} /></label>
              <label className="field"><span>{isAr ? 'ملاحظة الممتحن الخاصة (تُحذف من نسخة الطالب)' : 'Private examiner note (excluded from candidate copy)'}</span><input type="text" className="text-input" value={vivaNewNote} onChange={(e) => { setVivaNewNote(e.target.value); }} /></label>
            </div>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm"
                disabled={vivaNewPassage.trim().length === 0 || vivaNewQuestion.trim().length === 0}
                onClick={() => {
                  setVivaItems([...vivaItems, { pageNumber1: vivaNewPage, passageExcerpt: vivaNewPassage.trim(), question: vivaNewQuestion.trim(), privateExaminerNote: vivaNewNote.trim() }]);
                  setVivaNewPassage('');
                  setVivaNewQuestion('');
                  setVivaNewNote('');
                }}
              >
                + {isAr ? 'إضافة مقطع وسؤال' : 'Add Passage & Question'}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setVivaThesisTitle('MSc Thesis — Thermal Modeling');
                  setVivaCandidateLabel('Candidate #2026-04');
                  setVivaItems([
                    { pageNumber1: 12, passageExcerpt: 'The linear approximation assumes steady-state thermal equilibrium.', question: 'Under what boundary conditions does this assumption break down?', privateExaminerNote: 'Check Biot number > 0.1 discussion.' },
                    { pageNumber1: 27, passageExcerpt: 'Figure 4.2 shows a 6% variance across ambient tests.', question: 'How was sensor calibration drift isolated?', privateExaminerNote: 'Look for thermocouple reference curve.' },
                  ]);
                }}
              >
                ✨ {isAr ? 'تعبئة بمثال' : 'Load example'}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => { setVivaThesisTitle(''); setVivaCandidateLabel(''); setVivaItems([]); setVivaExportMsg(null); }}
              >
                ↺ {isAr ? 'مسح' : 'Clear'}
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={vivaItems.length === 0}
                onClick={() => {
                  void (async () => {
                    try {
                      const { generateVivaBriefPair } = await import('@core/engines/student/vivaBriefEngine');
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      const pair = await generateVivaBriefPair({
                        thesisTitle: vivaThesisTitle || 'Thesis Viva Brief',
                        candidateLabel: vivaCandidateLabel || 'Candidate',
                        items: vivaItems,
                        direction: isAr ? 'rtl' : 'ltr',
                      });
                      triggerArtifactDownload(pair.examinerArtifact);
                      triggerArtifactDownload(pair.candidateArtifact);
                      setVivaExportMsg(isAr ? '✓ تم تنزيل نسختين منفصلتين: نسخة الممتحن الخاصة ونسخة الطالب النظيفة.' : '✓ Downloaded 2 PDFs: Private Examiner Copy + Clean Candidate Copy.');
                    } catch (err) {
                      setVivaExportMsg(err instanceof Error ? err.message : (isAr ? 'تعذر إنشاء ملف المناقشة.' : 'Failed to build viva brief.'));
                    }
                  })();
                }}
              >
                ⬇ {isAr ? 'تصدير نسختَي الممتحن والطالب (2 PDF)' : 'Export Examiner + Candidate Copies (2 PDFs)'}
              </button>
            </div>
            <ul className="doc-list">
              {vivaItems.map((vi, idx) => (
                <li key={`vi-${String(idx)}`} className="doc-item">
                  <span><span className="badge-pill">p.{String(vi.pageNumber1)}</span> <strong>{vi.question}</strong></span>
                  <button type="button" className="icon-btn" onClick={() => { setVivaItems(vivaItems.filter((_, i) => i !== idx)); }}>×</button>
                </li>
              ))}
            </ul>
            {vivaExportMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{vivaExportMsg}</p>}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'image-occlusion-cards') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان مجموعة البطاقات' : 'Revision deck title'}</span><input type="text" className="text-input" value={stage5.occlusionDeckTitle} onChange={(e) => { onChange('occlusionDeckTitle', e.target.value); }} placeholder="Anatomy / Circuit Diagram Cards" /></label>
          <label className="checkbox-label" style={{ alignSelf: 'end' }}>
            <input type="checkbox" checked={stage5.occlusionExportAnkiZip} onChange={(e) => { onChange('occlusionExportAnkiZip', e.target.checked); }} />
            <span>{isAr ? 'تضمين صور وملف CSV للاستيراد إلى Anki (ZIP)' : 'Include Anki-ready images + CSV (ZIP)'}</span>
          </label>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ارسم مربعاً فوق كل تسمية في الرسم؛ ستُخفى كل تسمية بمفردها في بطاقة اختبار مرتبطة بالشريحة الأصلية.'
            : 'Draw a box over each diagram label; every card hides one label at a time and links the answer back to the original slide.'}
        </p>
        {loadActivePdfBuffer !== undefined && (
          <InteractivePageCanvas
            mode="box"
            docKey={activeDocKey}
            loadPdfBuffer={loadActivePdfBuffer}
            boxes={stage5.occlusionMasks}
            boxHintAr="اسحب فوق المصطلح أو التسمية في الرسم لإخفائها كبطاقة مراجعة"
            boxHintEn="Drag over a diagram label to mask it as a flashcard"
            onAddBox={(box) => {
              onChange('occlusionMasks', [
                ...stage5.occlusionMasks,
                { ...box, label: `Label ${String(stage5.occlusionMasks.length + 1)}` },
              ]);
            }}
          />
        )}
        {stage5.occlusionMasks.length > 0 && (
          <ul className="doc-list">
            {stage5.occlusionMasks.map((m, idx) => (
              <li key={`occ-${String(idx)}`} className="doc-item">
                <span><strong>#{String(idx + 1)}</strong> (p.{String(m.pageIndex + 1)})</span>
                <input
                  type="text"
                  className="text-input"
                  style={{ flex: 1 }}
                  value={m.label}
                  placeholder={isAr ? 'اسم التسمية المخفية (الإجابة)' : 'Hidden label answer'}
                  onChange={(e) => {
                    onChange('occlusionMasks', stage5.occlusionMasks.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)));
                  }}
                />
                <button type="button" className="icon-btn" onClick={() => { onChange('occlusionMasks', stage5.occlusionMasks.filter((_, i) => i !== idx)); }}>×</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (activeTool === 'thesis-consistency-check') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يقارن أرقام وعناوين الفصول الظاهرة مع بنود فهرس المحتويات وإشارات PDF المرجعية (Bookmarks) لكشف أي فجوة أو عدم تطابق في أرقام الصفحات.'
            : 'Compares visible chapter numbers and headings against Table of Contents lines and PDF bookmark destinations to highlight mismatched pairs.'}
        </p>
        <details className="result-more-menu">
          <summary>{isAr ? '📐 تدقيق أرقام الجداول والأشكال وإحالات النص (مع اقتراح رقم الصفحة للباحث)' : '📐 Figures & Tables Cross-Reference Audit (Suggests Probable Page Numbers)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null || figTabBusy}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                setFigTabBusy(true);
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { runFiguresTablesAuditOnPdf } = await import('@core/engines/student/universityCourseworkEngine');
                    setFigTabReport(await runFiguresTablesAuditOnPdf(buf));
                  })
                  .finally(() => { setFigTabBusy(false); });
              }}
            >
              🔍 {figTabBusy ? (isAr ? 'جارٍ التدقيق...' : 'Auditing...') : (isAr ? 'تدقيق الأشكال والجداول الآن' : 'Audit Figures & Tables Now')}
            </button>
            {figTabReport !== null && (
              <div className={figTabReport.clean ? 'alert-banner alert-banner--safe' : 'cost-preview-banner'} role="status">
                <strong>
                  {isAr
                    ? `الأشكال والجداول: ${String(figTabReport.captionsFound.length)} تسمية · ${String(figTabReport.listEntriesFound.length)} في القوائم · ${String(figTabReport.inTextRefsFound.length)} إحالة نصية (${String(figTabReport.issues.length)} ملاحظة)`
                    : `Figures & Tables: ${String(figTabReport.captionsFound.length)} caption(s) · ${String(figTabReport.listEntriesFound.length)} listed · ${String(figTabReport.inTextRefsFound.length)} in-text ref(s) (${String(figTabReport.issues.length)} note(s))`}
                </strong>
                {figTabReport.issues.length > 0 && (
                  <ul className="doc-list" style={{ marginBlockStart: '0.35rem' }}>
                    {figTabReport.issues.slice(0, 20).map((iss, idx) => (
                      <li key={`ft-${String(idx)}`} className="doc-item">
                        <span>⚠ {isAr ? iss.messageAr : iss.messageEn}</span>
                        {iss.suggestedPageNumber1 !== null && (
                          <span className="badge-pill">p.{String(iss.suggestedPageNumber1)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'arabic-tech-glossary') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان المسرد التقني' : 'Glossary title'}</span><input type="text" className="text-input" value={stage5.glossaryTitle} onChange={(e) => { onChange('glossaryTitle', e.target.value); }} placeholder="Thermodynamics Bilingual Glossary" /></label>
          <label className="field"><span>{isAr ? 'خط عربي (.ttf / .otf)' : 'Arabic font (.ttf / .otf)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.glossaryAutoExtract} onChange={(e) => { onChange('glossaryAutoExtract', e.target.checked); }} />
          <span>{isAr ? 'استخراج المصطلحات الثنائية تلقائياً من الملف المرفوع مثل: الإنتروبيا (Entropy)' : 'Auto-extract bilingual "Arabic (English)" pairs from loaded PDF'}</span>
        </label>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={() => {
            onChange('glossaryEntries', [
              ...stage5.glossaryEntries,
              { id: `gl-${String(Date.now())}`, arabicTerm: '', englishTerm: '', symbol: '', pageRef: '' },
            ]);
          }}>+ {isAr ? 'إضافة مصطلح تقني' : 'Add technical term'}</button>
        </div>
        <ul className="doc-list">
          {stage5.glossaryEntries.map((entry, idx) => (
            <li key={entry.id} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              <input type="text" dir="rtl" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={entry.arabicTerm} placeholder={isAr ? 'المصطلح العربي' : 'Arabic term'} onChange={(e) => { onChange('glossaryEntries', stage5.glossaryEntries.map((g, i) => (i === idx ? { ...g, arabicTerm: e.target.value } : g))); }} />
              <input type="text" dir="ltr" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={entry.englishTerm} placeholder="English term" onChange={(e) => { onChange('glossaryEntries', stage5.glossaryEntries.map((g, i) => (i === idx ? { ...g, englishTerm: e.target.value } : g))); }} />
              <input type="text" dir="ltr" className="text-input" style={{ inlineSize: '90px' }} value={entry.symbol} placeholder="ΔS / F=ma" onChange={(e) => { onChange('glossaryEntries', stage5.glossaryEntries.map((g, i) => (i === idx ? { ...g, symbol: e.target.value } : g))); }} />
              <input type="text" dir="ltr" className="text-input" style={{ inlineSize: '74px' }} value={entry.pageRef} placeholder="p.12" onChange={(e) => { onChange('glossaryEntries', stage5.glossaryEntries.map((g, i) => (i === idx ? { ...g, pageRef: e.target.value } : g))); }} />
              <button type="button" className="icon-btn" onClick={() => { onChange('glossaryEntries', stage5.glossaryEntries.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (activeTool === 'reading-queue-builder') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'سرعة القراءة (كلمة/دقيقة)' : 'Reading speed (WPM)'}</span><input type="number" min={60} max={600} step={10} className="text-input" value={stage5.readingWpm} onChange={(e) => { onChange('readingWpm', Math.min(600, Math.max(60, Number(e.target.value) || 180))); }} /></label>
        <label className="field"><span>{isAr ? 'الوقت المتاح للجلسة (دقيقة)' : 'Available study time (minutes)'}</span><input type="number" min={3} max={240} step={5} className="text-input" value={stage5.readingTargetMinutes} onChange={(e) => { onChange('readingTargetMinutes', Math.min(240, Math.max(3, Number(e.target.value) || 20))); }} /></label>
        <label className="field"><span>{isAr ? 'ابدأ من الصفحة (نقطة الاستكمال)' : 'Start at page (resume point)'}</span><input type="number" min={1} className="text-input" value={stage5.readingStartPage} onChange={(e) => { onChange('readingStartPage', Math.max(1, Number(e.target.value) || 1)); }} /></label>
        <label className="field"><span>{isAr ? 'استبعاد آخر N صفحة (المراجع)' : 'Exclude last N reference pages'}</span><input type="number" min={0} max={50} className="text-input" value={stage5.readingExcludeRefPages} onChange={(e) => { onChange('readingExcludeRefPages', Math.max(0, Number(e.target.value) || 0)); }} /></label>
      </div>
    );
  }

  if (activeTool === 'submission-receipt') {
    const handleVerifyFile = (e: ChangeEvent<HTMLInputElement>): void => {
      const f = e.target.files?.[0];
      if (f !== undefined) {
        void f.arrayBuffer().then(async (buf) => {
          const digest = await crypto.subtle.digest('SHA-256', buf);
          const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
          const expected = verifyReceiptHash.trim().toLowerCase();
          if (expected.length === 0) {
            setVerifyResultMsg({ ok: true, text: `SHA-256: ${hex}` });
          } else if (hex === expected) {
            setVerifyResultMsg({ ok: true, text: isAr ? `✓ تطابق تام! الملف "${f.name}" يطابق بصمة الإيصال.` : `✓ Exact match! "${f.name}" matches the receipt SHA-256.` });
          } else {
            setVerifyResultMsg({ ok: false, text: isAr ? `⚠ عدم تطابق! الملف "${f.name}" مختلف عن نسخة الإيصال.` : `⚠ Mismatch! "${f.name}" differs from the verified receipt copy.` });
          }
        });
      }
      e.target.value = '';
    };
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم المقرر / التسليم' : 'Course / assignment title'}</span><input type="text" className="text-input" value={stage5.receiptCourseName} onChange={(e) => { onChange('receiptCourseName', e.target.value); }} placeholder="CS301 — Final Project" /></label>
          <label className="field"><span>{isAr ? 'الحد الأقصى للبوابة (MB)' : 'Portal size limit (MB)'}</span><input type="number" min={1} max={100} className="text-input" value={stage5.lmsMaxSizeMb} onChange={(e) => { onChange('lmsMaxSizeMb', Math.max(1, Number(e.target.value) || 5)); }} /></label>
        </div>
        <details className="result-more-menu" style={{ marginBlockStart: 0 }}>
          <summary>🔍 {isAr ? 'إعادة فحص ومطابقة ملف قبل الرفع (SHA-256)' : 'Recheck exact file against a receipt before upload (SHA-256)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.45rem' }}>
            <label className="field">
              <span>{isAr ? 'الصق بصمة SHA-256 من الإيصال' : 'Paste SHA-256 checksum from your receipt'}</span>
              <input type="text" dir="ltr" className="text-input" value={verifyReceiptHash} onChange={(e) => { setVerifyReceiptHash(e.target.value); }} placeholder="e3b0c44298fc1c14..." />
            </label>
            <label className="btn btn--sm">
              <span>📄 {isAr ? 'اختر الملف المراد مطابقته' : 'Select file to verify checksum'}</span>
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={handleVerifyFile} />
            </label>
            {verifyResultMsg !== null && (
              <p className={verifyResultMsg.ok ? 'field-hint text-safe' : 'field-hint text-warn'} style={{ margin: 0, wordBreak: 'break-all' }}>
                {verifyResultMsg.text}
              </p>
            )}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'citation-crosscheck') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يفحص الاقتباسات داخل النص مثل (Al-Harthi, 2025) أو [1] ويقارنها بقائمة المراجع ليكشف الاقتباسات المفقودة أو المراجع غير المستشهد بها.'
            : 'Scans in-text citations such as (Al-Harthi, 2025) or [1] against your Reference list to flag missing or uncited entries.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'thesis-format-check') {
    const exportRulesJson = (): void => {
      const blob = new Blob([JSON.stringify(stage5.formatRules, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'university-format-rules.json';
      a.click();
      window.setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
    };
    const importRulesJson = (e: ChangeEvent<HTMLInputElement>): void => {
      const f = e.target.files?.[0];
      if (f !== undefined) {
        void f.text().then((txt) => {
          try {
            const p = JSON.parse(txt) as Record<string, unknown>;
            onChange('formatRules', {
              minMarginMm: typeof p['minMarginMm'] === 'number' ? p['minMarginMm'] : stage5.formatRules.minMarginMm,
              minFontSizePt: typeof p['minFontSizePt'] === 'number' ? p['minFontSizePt'] : stage5.formatRules.minFontSizePt,
              maxFontSizePt: typeof p['maxFontSizePt'] === 'number' ? p['maxFontSizePt'] : stage5.formatRules.maxFontSizePt,
              minLineSpacingRatio: typeof p['minLineSpacingRatio'] === 'number' ? p['minLineSpacingRatio'] : stage5.formatRules.minLineSpacingRatio,
              ...(typeof p['strictMode'] === 'boolean' ? { strictMode: p['strictMode'] } : {}),
              ...(typeof p['regulationName'] === 'string' ? { regulationName: p['regulationName'] } : {}),
              ...(typeof p['regulationVersion'] === 'string' ? { regulationVersion: p['regulationVersion'] } : {}),
              ...(typeof p['effectiveDateIso'] === 'string' ? { effectiveDateIso: p['effectiveDateIso'] } : {}),
              ...(typeof p['marginToleranceMm'] === 'number' ? { marginToleranceMm: p['marginToleranceMm'] } : {}),
              ...(typeof p['fontTolerancePt'] === 'number' ? { fontTolerancePt: p['fontTolerancePt'] } : {}),
              ...(typeof p['lineSpacingTolerance'] === 'number' ? { lineSpacingTolerance: p['lineSpacingTolerance'] } : {}),
            });
          } catch { /* ignore malformed json */ }
        });
      }
      e.target.value = '';
    };
    return (
      <div className="tool-panel">
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={exportRulesJson}>⬇ {isAr ? 'تصدير قواعد الجامعة (JSON)' : 'Export rules (JSON)'}</button>
          <label className="btn btn--sm">
            <span>⬆ {isAr ? 'استيراد قواعد (JSON)' : 'Import rules (JSON)'}</span>
            <input type="file" accept="application/json,.json" onChange={importRulesJson} style={{ display: 'none' }} />
          </label>
        </div>
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم لائحة الكلية / الجامعة' : 'Faculty regulation name'}</span><input type="text" className="text-input" value={stage5.formatRules.regulationName ?? ''} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, regulationName: e.target.value }); }} placeholder={isAr ? 'لائحة الدراسات العليا — كلية الهندسة' : 'College of Engineering Thesis Guide'} /></label>
          <label className="field"><span>{isAr ? 'رقم الإصدار' : 'Regulation version'}</span><input type="text" dir="ltr" className="text-input" value={stage5.formatRules.regulationVersion ?? ''} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, regulationVersion: e.target.value }); }} placeholder="v2026.1" /></label>
          <label className="field"><span>{isAr ? 'تاريخ اعتماد اللائحة' : 'Effective date'}</span><input type="date" className="text-input" value={stage5.formatRules.effectiveDateIso ?? ''} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, effectiveDateIso: e.target.value }); }} /></label>
          <label className="field"><span>{isAr ? 'أقل هامش مسموح (مم)' : 'Minimum margin (mm)'}</span><input type="number" min={5} max={50} className="text-input" value={stage5.formatRules.minMarginMm} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, minMarginMm: Math.max(5, Number(e.target.value) || 20) }); }} /></label>
          <label className="field"><span>{isAr ? 'أصغر حجم خط للمتن (pt)' : 'Min body font (pt)'}</span><input type="number" min={8} max={18} className="text-input" value={stage5.formatRules.minFontSizePt} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, minFontSizePt: Math.max(8, Number(e.target.value) || 11) }); }} /></label>
          <label className="field"><span>{isAr ? 'أكبر حجم خط للمتن (pt)' : 'Max body font (pt)'}</span><input type="number" min={10} max={24} className="text-input" value={stage5.formatRules.maxFontSizePt} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, maxFontSizePt: Math.max(10, Number(e.target.value) || 14) }); }} /></label>
          <label className="field"><span>{isAr ? 'أقل تباعد أسطر (مثال: 1.5)' : 'Min line spacing (e.g. 1.5)'}</span><input type="number" min={1} max={3} step={0.1} className="text-input" value={stage5.formatRules.minLineSpacingRatio} onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, minLineSpacingRatio: Math.max(1, Number(e.target.value) || 1.2) }); }} /></label>
        </div>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={stage5.formatRules.strictMode === true}
            onChange={(e) => { onChange('formatRules', { ...stage5.formatRules, strictMode: e.target.checked }); }}
          />
          <span>
            {isAr
              ? 'الوضع الصارم (سماح 0 — يرفض أي قيمة تحت الحد المعلن بدلاً من التصنيف «مطابق ضمن السماح»)'
              : 'Strict Mode (0 tolerance — fails any value below threshold instead of flagging "Compliant within tolerance")'}
          </span>
        </label>
        <p className="field-hint" style={{ margin: 0 }}>
          {stage5.formatRules.strictMode === true
            ? (isAr ? 'السماح الحالي: 0 مم للهامش، 0 pt للخط، 0 لتباعد الأسطر.' : 'Active tolerances: 0 mm margin, 0 pt font, 0× line spacing.')
            : (isAr ? 'السماح القياسي المعروض في التقرير: -1.0 مم للهامش، ±0.4 pt للخط، -0.08× للتباعد.' : 'Standard tolerances shown in report: -1.0 mm margin, ±0.4 pt font, -0.08× line spacing.')}
        </p>
      </div>
    );
  }

  if (activeTool === 'cheat-sheet-builder') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان ورقة المراجعة' : 'Revision sheet title'}</span><input type="text" className="text-input" value={stage5.cheatSheetTitle} onChange={(e) => { onChange('cheatSheetTitle', e.target.value); }} placeholder="Physics Formula Sheet" /></label>
          <SegmentedControl
            label={isAr ? 'عدد الأعمدة في A4' : 'Columns on A4'}
            value={stage5.cheatSheetColumns}
            onChange={(val) => { onChange('cheatSheetColumns', val); }}
            options={[
              { value: 2 as const, label: isAr ? 'عمودان (أوضح)' : '2 columns (clearer)' },
              { value: 3 as const, label: isAr ? '3 أعمدة (أكثر كثافة)' : '3 columns (dense)' },
            ]}
          />
        </div>
        {loadActivePdfBuffer !== undefined && (
          <InteractivePageCanvas
            mode="box"
            docKey={activeDocKey}
            loadPdfBuffer={loadActivePdfBuffer}
            boxes={stage5.cheatSheetBoxes}
            boxHintAr="اسحب فوق القانون أو الرسم لاقتصاصه وإضافته لورقة الملخص"
            boxHintEn="Drag over a formula or diagram to crop it onto your cheat sheet"
            onAddBox={(box) => { onChange('cheatSheetBoxes', [...stage5.cheatSheetBoxes, box]); }}
          />
        )}
        {stage5.cheatSheetBoxes.length > 0 && (
          <>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <span className="meta-chip">{isAr ? `المقتطفات المحددة: ${String(stage5.cheatSheetBoxes.length)}` : `Selected snippets: ${String(stage5.cheatSheetBoxes.length)}`}</span>
              <button type="button" className="btn btn--sm" onClick={() => { onChange('cheatSheetBoxes', []); }}>{isAr ? 'مسح الكل' : 'Clear snippets'}</button>
            </div>
            <details className="result-more-menu" data-drawer-id="drawer-formula-index">
              <summary>{isAr ? '📐 بناء فهرس القوانين (إضافة المتغيرات والوحدات وربط المثال المحلول مع حفظ قص المعادلة)' : '📐 Build a Formula Index (Add Variables, Units & Worked Example Link with Equation Crop)'}</summary>
              <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                <ul className="doc-list">
                  {stage5.cheatSheetBoxes.map((box, idx) => {
                    const m = formulaMetaByIdx[idx] ?? { title: `Formula ${String(idx + 1)}`, vars: '', exPage: String(box.pageIndex + 1) };
                    const patch = (p: Partial<typeof m>): void => { setFormulaMetaByIdx({ ...formulaMetaByIdx, [idx]: { ...m, ...p } }); };
                    return (
                      <li key={`fi-${String(idx)}`} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span className="badge-pill">p.{String(box.pageIndex + 1)}</span>
                        <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={m.title} onChange={(e) => { patch({ title: e.target.value }); }} placeholder={isAr ? 'اسم القانون' : 'Formula name'} />
                        <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '140px' }} value={m.vars} onChange={(e) => { patch({ vars: e.target.value }); }} placeholder={isAr ? 'المتغيرات والوحدات (F: N, m: kg)' : 'Variables & units (F: N, m: kg)'} />
                        <input type="number" min={1} className="text-input" style={{ maxInlineSize: '90px' }} value={m.exPage} onChange={(e) => { patch({ exPage: e.target.value }); }} title={isAr ? 'صفحة المثال المحلول' : 'Worked example page'} />
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={loadActivePdfBuffer === undefined}
                  onClick={() => {
                    if (loadActivePdfBuffer === undefined) return;
                    void loadActivePdfBuffer()
                      .then(async (buf) => {
                        if (buf === null) return;
                        const { executeFormulaIndexPdf } = await import('@core/engines/student/formulaIndexEngine');
                        const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                        const entries = stage5.cheatSheetBoxes.map((box, idx) => {
                          const m = formulaMetaByIdx[idx] ?? { title: `Formula ${String(idx + 1)}`, vars: '', exPage: '' };
                          const exPg = Number.parseInt(m.exPage, 10);
                          return {
                            id: `eq-${String(idx)}`,
                            box,
                            title: m.title,
                            variablesAndUnits: m.vars,
                            workedExamplePage1: Number.isFinite(exPg) && exPg >= 1 ? exPg : null,
                          };
                        });
                        const res = await executeFormulaIndexPdf(buf, entries, stage5.cheatSheetTitle || 'Formula Index', 'formula-index.pdf');
                        triggerArtifactDownload(res.artifact);
                        setFormulaIndexMsg(isAr ? `✓ تم تصدير فهرس القوانين (${String(res.entryCount)} معادلات مقصوصة من الأصل).` : `✓ Exported Formula Index PDF (${String(res.entryCount)} cropped equation(s)).`);
                      })
                      .catch((err: unknown) => {
                        setFormulaIndexMsg(err instanceof Error ? err.message : (isAr ? 'تعذر تصدير فهرس القوانين.' : 'Failed to export formula index.'));
                      });
                  }}
                >
                  ⬇ {isAr ? 'تصدير فهرس القوانين (PDF)' : 'Export Formula Index (PDF)'}
                </button>
                {formulaIndexMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{formulaIndexMsg}</p>}
              </div>
            </details>
          </>
        )}
      </div>
    );
  }

  if (activeTool === 'course-pack-builder') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم المقرر الدراسي' : 'Course title'}</span><input type="text" className="text-input" value={stage5.coursePackTitle} onChange={(e) => { onChange('coursePackTitle', e.target.value); }} placeholder="MECH 310 — Thermodynamics" /></label>
          <label className="field"><span>{isAr ? 'الفصل الدراسي' : 'Semester'}</span><input type="text" className="text-input" value={stage5.coursePackSemester} onChange={(e) => { onChange('coursePackSemester', e.target.value); }} placeholder="Fall 2026" /></label>
          <label className="field"><span>{isAr ? 'خط عربي لعناوين المحاضرات (اختياري)' : 'Arabic font (optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? `المحاضرات المرفوعة حالياً: ${String(totalDocsCount)} — سيتم استخراج عنوان كل محاضرة من صفحتها الأولى وإنشاء فواصل وفهرس محتويات وفهارس جانبية تلقائياً.`
            : `Loaded lectures: ${String(totalDocsCount)} — each lecture will be auto-titled from page 1 with divider pages, TOC, and clickable bookmarks.`}
        </p>
        <details className="result-more-menu" data-drawer-id="drawer-reader-permissions">
          <summary>{isAr ? '📚 حزمة القراءة الأسبوعية (فهرس حسب الأسبوع + المصدر + الترقيم الأصلي + إذن الاستخدام)' : '📚 Weekly Reading Packet (Grouped by Week + Source, Original Pages & Permission)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <label className="field">
              <span>{isAr ? 'اسم المحاضر' : 'Lecturer name'}</span>
              <input type="text" className="text-input" value={weeklyLecturer} onChange={(e) => { setWeeklyLecturer(e.target.value); }} placeholder="Dr. Al-Lawati" />
            </label>
            {loadedDocsMeta.length > 0 && (
              <ul className="doc-list">
                {loadedDocsMeta.map((d, idx) => {
                  const cur = weeklyMetaByDoc[d.id] ?? { week: idx + 1, citation: d.fileName.replace(/\.pdf$/i, ''), origPages: 'pp. 1–10', permission: isAr ? 'استخدام تعليمي لطلبة المقرر فقط' : 'Course Enrolled Students Only' };
                  const setField = (patch: Partial<typeof cur>): void => {
                    setWeeklyMetaByDoc({ ...weeklyMetaByDoc, [d.id]: { ...cur, ...patch } });
                  };
                  return (
                    <li key={`wk-${d.id}`} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                      <strong style={{ minInlineSize: '120px' }}><bdi>{d.fileName}</bdi></strong>
                      <input type="number" min={1} max={18} className="text-input" style={{ maxInlineSize: '78px' }} value={cur.week} onChange={(e) => { setField({ week: Math.max(1, Number(e.target.value) || 1) }); }} title={isAr ? 'رقم الأسبوع' : 'Week #'} />
                      <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={cur.citation} onChange={(e) => { setField({ citation: e.target.value }); }} placeholder={isAr ? 'المصدر' : 'Source citation'} />
                      <input type="text" className="text-input" style={{ maxInlineSize: '105px' }} value={cur.origPages} onChange={(e) => { setField({ origPages: e.target.value }); }} placeholder="pp. 12–24" />
                      <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '130px' }} value={cur.permission} onChange={(e) => { setField({ permission: e.target.value }); }} placeholder={isAr ? 'إذن الاستخدام' : 'Usage permission'} />
                      <input type="date" dir="ltr" className="text-input" style={{ maxInlineSize: '140px' }} value={weeklyExpiryByDoc[d.id] ?? ''} onChange={(e) => { setWeeklyExpiryByDoc({ ...weeklyExpiryByDoc, [d.id]: e.target.value }); }} title={isAr ? 'تاريخ انتهاء الإذن' : 'Permission expiry date'} />
                    </li>
                  );
                })}
              </ul>
            )}
            {loadedDocsMeta.length > 0 && (() => {
              const permAudit = auditCourseReaderPermissions(
                loadedDocsMeta.map((d, idx) => {
                  const m = weeklyMetaByDoc[d.id] ?? { week: idx + 1, citation: d.fileName, origPages: 'pp. 1–10', permission: isAr ? 'استخدام تعليمي لطلبة المقرر فقط' : 'Course Enrolled Students Only' };
                  return {
                    id: d.id,
                    title: d.fileName,
                    sourceCitation: m.citation,
                    reusePermission: m.permission,
                    expiryDateIso: weeklyExpiryByDoc[d.id] ?? '',
                  };
                }),
                readerTermStartIso,
              );
              return (
                <div className={permAudit.readyToAssemble ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span>
                      {permAudit.readyToAssemble
                        ? (isAr ? `✓ جميع أذونات إعادة الاستخدام سارية للفصل (${readerTermStartIso})` : `✓ All ${String(permAudit.validCount)} excerpt permissions valid for term (${readerTermStartIso})`)
                        : (isAr ? `⚠ تتبع أذونات القراءة قبل التجميع: ${String(permAudit.expiredCount)} منتهي · ${String(permAudit.missingCount)} مفقود · ${String(permAudit.expiringSoonCount)} ينتهي قريباً` : `⚠ Reader Permission Trace: ${String(permAudit.expiredCount)} expired · ${String(permAudit.missingCount)} missing · ${String(permAudit.expiringSoonCount)} expiring soon`)}
                    </span>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem' }}>
                      <span>{isAr ? 'بداية الفصل:' : 'Term start:'}</span>
                      <input type="date" dir="ltr" className="text-input" style={{ maxInlineSize: '140px', padding: '0.2rem 0.4rem' }} value={readerTermStartIso} onChange={(e) => { setReaderTermStartIso(e.target.value); }} />
                    </label>
                  </div>
                </div>
              );
            })()}
            <p className="field-hint" style={{ margin: 0 }}>
              {weeklyExportMsg ?? (isAr ? 'اضبط أرقام الأسابيع والمصادر والترقيم الأصلي وإذن الاستخدام؛ تُرتَّب الفهارس حسب الأسبوع بدلاً من ترتيب الملفات.' : 'Assign week numbers, citations, original pages, and permissions; TOC and bookmarks sort by Week.')}
            </p>
            {loadedDocsMeta.length > 0 && (
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    const grouped = new Map<number, string[]>();
                    loadedDocsMeta.forEach((d, idx) => {
                      const m = weeklyMetaByDoc[d.id] ?? { week: idx + 1, citation: d.fileName, origPages: 'pp. 1–10', permission: 'Course Use' };
                      const arr = grouped.get(m.week) ?? [];
                      arr.push(`${m.citation} (${m.origPages}) [${m.permission}]`);
                      grouped.set(m.week, arr);
                    });
                    const weeks = Array.from(grouped.keys()).sort((a, b) => a - b);
                    setWeeklyExportMsg(
                      isAr
                        ? `✓ فهرس أسبوعي جاهز (${String(weeks.length)} أسابيع): ${weeks.map((w) => `أسبوع ${String(w)} (${String(grouped.get(w)?.length ?? 0)})`).join(' · ')}`
                        : `✓ Weekly index ready (${String(weeks.length)} week(s)): ${weeks.map((w) => `Week ${String(w)} (${String(grouped.get(w)?.length ?? 0)})`).join(' · ')}`,
                    );
                  }}
                >
                  ✓ {isAr ? 'معاينة ترتيب الفهرس الأسبوعي' : 'Preview Weekly Index Order'}
                </button>
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={loadDocBufferById === undefined || weeklyExportBusy}
                  onClick={() => {
                    if (loadDocBufferById === undefined) return;
                    setWeeklyExportBusy(true);
                    void (async () => {
                      try {
                        const buffers = {} as Record<DocumentId, ArrayBuffer>;
                        for (const d of loadedDocsMeta) {
                          const docId = asDocumentId(d.id);
                          buffers[docId] = await loadDocBufferById(docId);
                        }
                        const { executeWeeklyReadingPacket } = await import('@core/engines/student/universityCourseworkEngine');
                        const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                        const res = await executeWeeklyReadingPacket(
                          {
                            courseTitle: stage5.coursePackTitle || 'Weekly Reading Packet',
                            term: stage5.coursePackSemester || '2026',
                            lecturerName: weeklyLecturer || 'Lecturer',
                            excerpts: loadedDocsMeta.map((d, idx) => {
                              const meta = weeklyMetaByDoc[d.id] ?? {
                                week: idx + 1,
                                citation: d.fileName.replace(/\.pdf$/i, ''),
                                origPages: 'pp. 1–10',
                                permission: isAr ? 'استخدام تعليمي لطلبة المقرر فقط' : 'Course Enrolled Students Only',
                              };
                              return {
                                id: `wk-ex-${d.id}`,
                                weekNumber: meta.week,
                                readingTitle: d.fileName.replace(/\.pdf$/i, ''),
                                documentId: asDocumentId(d.id),
                                sourceCitation: meta.citation,
                                originalPageRange: meta.origPages,
                                usagePermission: meta.permission,
                              };
                            }),
                            outputFileName: `${(stage5.coursePackTitle || 'weekly-reading-packet').replace(/\s+/g, '-').toLowerCase()}.pdf`,
                          },
                          buffers,
                          () => {},
                        );
                        const pdfArt = res.artifacts[0];
                        if (pdfArt !== undefined) {
                          triggerArtifactDownload(pdfArt);
                          setWeeklyExportMsg(
                            isAr
                              ? `✓ تم تصدير حزمة القراءة الأسبوعية (${String(res.weekCount)} أسابيع · ${String(res.totalPages)} صفحة بفهرس أسبوعي).`
                              : `✓ Exported Weekly Reading Packet (${String(res.weekCount)} week(s) · ${String(res.totalPages)} page(s) indexed by week).`,
                          );
                        }
                      } catch (err) {
                        setWeeklyExportMsg(err instanceof Error ? err.message : (isAr ? 'تعذر تصدير حزمة القراءة الأسبوعية.' : 'Failed to export weekly reading packet.'));
                      } finally {
                        setWeeklyExportBusy(false);
                      }
                    })();
                  }}
                >
                  ⬇ {weeklyExportBusy ? (isAr ? 'جارٍ التصدير...' : 'Exporting...') : (isAr ? 'تصدير حزمة القراءة الأسبوعية (PDF)' : 'Export Weekly Reading Packet (PDF)')}
                </button>
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'clean-notebook-scans') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label="DPI"
            value={stage5.notebookDpi}
            onChange={(val) => { onChange('notebookDpi', val); }}
            options={[
              { value: 150 as const, label: '150 DPI' },
              { value: 200 as const, label: '200 DPI (Crisp)' },
            ]}
          />
          <label className="field">
            <span>{isAr ? `درجة تغميق الخط اليدوي (${String(stage5.notebookDarkenStrength)})` : `Handwriting ink darkening (${String(stage5.notebookDarkenStrength)})`}</span>
            <input type="range" min={1} max={3} step={0.5} value={stage5.notebookDarkenStrength} onChange={(e) => { onChange('notebookDarkenStrength', Number(e.target.value) || 2); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.notebookRemoveGrid} onChange={(e) => { onChange('notebookRemoveGrid', e.target.checked); }} />
          <span>{isAr ? 'إزالة السطور الملونة وشبكة المربعات من خلفية الدفتر' : 'Remove coloured ruled lines and graph grid from notebook background'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'past-paper-selftest') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ارسم مربعات فوق مناطق الإجابات المحلولة لتحويلها إلى فراغات تدريب مرقّمة.'
            : 'Draw boxes over solved answers to turn them into numbered practice areas.'}
        </p>
        {loadActivePdfBuffer !== undefined && (
          <InteractivePageCanvas
            mode="box"
            docKey={activeDocKey}
            loadPdfBuffer={loadActivePdfBuffer}
            boxes={stage5.pastPaperBoxes}
            boxHintAr="اسحب فوق الإجابة المحلولة لإخفائها في نسخة الاختبار الذاتي"
            boxHintEn="Drag over a worked answer to hide it in your self-test copy"
            onAddBox={(box) => { onChange('pastPaperBoxes', [...stage5.pastPaperBoxes, box]); }}
          />
        )}
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <span className="meta-chip">{isAr ? `مناطق الإجابات المخفية: ${String(stage5.pastPaperBoxes.length)}` : `Hidden answer regions: ${String(stage5.pastPaperBoxes.length)}`}</span>
          {stage5.pastPaperBoxes.length > 0 && (
            <button type="button" className="btn btn--sm" onClick={() => { onChange('pastPaperBoxes', []); }}>{isAr ? 'مسح المربعات' : 'Clear boxes'}</button>
          )}
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage5.pastPaperBundleKeyZip} onChange={(e) => { onChange('pastPaperBundleKeyZip', e.target.checked); }} />
          <span>{isAr ? 'حفظ نسخة التدريب + الورقة الأصلية المحلولة كمفتاح إجابة في ملف ZIP' : 'Bundle practice copy + original solved paper as Answer Key in a ZIP'}</span>
        </label>
        <details className="result-more-menu" data-drawer-id="drawer-solution-replay">
          <summary>{isAr ? '🪜 إعادة عرض خطوات الحل سطراً بسطر (فاصل متحرك + تحديد أول خطوة أخطأت فيها)' : '🪜 Replay a Solution Step-by-Step (Movable Divider + Mark First Missed Step)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <label className="field">
              <span>{isAr ? 'خطوات الحل المحلول (سطر لكل خطوة)' : 'Worked solution steps (one step per line)'}</span>
              <textarea
                className="text-input"
                rows={4}
                value={solutionDraftText}
                onChange={(e) => {
                  setSolutionDraftText(e.target.value);
                  setSolutionReplay(buildSolutionReplaySteps(e.target.value));
                }}
              />
            </label>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <label className="field" style={{ flex: 1 }}>
                <span>{isAr ? `الفاصل المتحرك: عرض ${String(solutionReplay.revealedCount)} من ${String(solutionReplay.steps.length)} خطوة` : `Movable divider: revealing ${String(solutionReplay.revealedCount)} / ${String(solutionReplay.steps.length)} step(s)`}</span>
                <input type="range" min={0} max={Math.max(1, solutionReplay.steps.length)} value={solutionReplay.revealedCount} onChange={(e) => { setSolutionReplay(moveSolutionDivider(solutionReplay, Number(e.target.value))); }} />
              </label>
              <button type="button" className="btn btn--sm btn--primary" disabled={solutionReplay.revealedCount >= solutionReplay.steps.length} onClick={() => { setSolutionReplay(moveSolutionDivider(solutionReplay, solutionReplay.revealedCount + 1)); }}>
                + {isAr ? 'كشف الخطوة التالية' : 'Reveal next line'}
              </button>
            </div>
            <ul className="doc-list">
              {solutionReplay.steps.slice(0, solutionReplay.revealedCount).map((stepTxt, sIdx) => {
                const isMissed = solutionReplay.firstMissedStepIndex0 === sIdx;
                return (
                  <li key={`sol-step-${String(sIdx)}`} className="doc-item">
                    <span>{stepTxt}</span>
                    <button
                      type="button"
                      className={isMissed ? 'chip-pill chip-pill--active' : 'btn btn--sm'}
                      onClick={() => { setSolutionReplay(markFirstMissedSolutionStep(solutionReplay, sIdx)); }}
                    >
                      {isMissed ? (isAr ? '⚠ أول خطوة مفقودة' : '⚠ First missed step') : (isAr ? 'تحديد كأول خطأ' : 'Mark first missed')}
                    </button>
                  </li>
                );
              })}
            </ul>
            {solutionReplay.revealedCount < solutionReplay.steps.length && (
              <p className="field-hint" style={{ margin: 0 }}>
                {isAr ? `🔒 ${String(solutionReplay.steps.length - solutionReplay.revealedCount)} خطوة مخفية أسفل الفاصل.` : `🔒 ${String(solutionReplay.steps.length - solutionReplay.revealedCount)} step(s) hidden below the divider.`}
              </p>
            )}
          </div>
        </details>
        {stage5.pastPaperBoxes.length > 0 && (
          <details className="result-more-menu">
            <summary>{isAr ? '🔁 مراجعة الأخطاء فقط (جدول غداً + بعد أسبوع)' : '🔁 Mistake-Only Spaced Review (Tomorrow + 1 Week)'}</summary>
            <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
              <div className="chips-scroll-row">
                {stage5.pastPaperBoxes.map((b, idx) => {
                  const isMissed = missedBoxIndices.includes(idx);
                  return (
                    <button
                      key={`miss-${String(idx)}`}
                      type="button"
                      className={isMissed ? 'chip-pill chip-pill--active' : 'chip-pill'}
                      onClick={() => {
                        setMissedBoxIndices(isMissed ? missedBoxIndices.filter((i) => i !== idx) : [...missedBoxIndices, idx]);
                      }}
                    >
                      {isMissed ? '✗ ' : '✓ '}{isAr ? `سؤال ${String(idx + 1)} (ص ${String(b.pageIndex + 1)})` : `Q${String(idx + 1)} (p.${String(b.pageIndex + 1)})`}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={missedBoxIndices.length === 0}
                onClick={() => {
                  const sched = buildMistakeReviewSchedule(
                    stage5.pastPaperBoxes.map((b, idx) => ({
                      id: `pp-q-${String(idx + 1)}`,
                      label: isAr ? `السؤال ${String(idx + 1)}` : `Question ${String(idx + 1)}`,
                      sourcePageNumber1: b.pageIndex + 1,
                      missed: missedBoxIndices.includes(idx),
                    })),
                    getLocalIsoDate(),
                  );
                  saveMistakeScheduleLocally(sched);
                  setMistakePlan(sched);
                }}
              >
                📅 {isAr ? `إنشاء جدول مراجعة لـ ${String(missedBoxIndices.length)} خطأ` : `Build Review Plan for ${String(missedBoxIndices.length)} Missed Card(s)`}
              </button>
              {mistakePlan !== null && mistakePlan.missedCount > 0 && (
                <div className="storage-explain-box" role="status">
                  <strong>{isAr ? `جدول المراجعة المحلي: غداً (${mistakePlan.tomorrowIso}) · بعد أسبوع (${mistakePlan.oneWeekIso})` : `Local review schedule: Tomorrow (${mistakePlan.tomorrowIso}) · +1 Week (${mistakePlan.oneWeekIso})`}</strong>
                  <ul style={{ margin: '0.25rem 0 0', paddingInlineStart: '1.1rem' }}>
                    {mistakePlan.entries.map((e) => (
                      <li key={e.id}>{e.label} — {isAr ? `الصفحة الأصلية ${String(e.sourcePageNumber1)}` : `Original p.${String(e.sourcePageNumber1)}`}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        )}
      </div>
    );
  }

  // Thesis-Ready Wizard (Student 1 & 2) with JSON University Template Export / Import!
  const exportThesisTemplateJson = (): void => {
    const payload = {
      direction: stage5.thesisDirection,
      template: stage5.thesisTemplate,
      accentColorHex: stage5.thesisAccentColor,
      university: stage5.thesisUniversity,
      department: stage5.thesisDepartment,
      declarationText: stage5.thesisDeclarationText,
      frontMatterStyle: stage5.thesisFrontStyle,
      mainDigitStyle: stage5.thesisMainDigits,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'thesis-template.json';
    a.click();
    window.setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
  };

  const importThesisTemplateJson = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    if (f !== undefined) {
      void f.text().then((txt) => {
        try {
          const parsed = JSON.parse(txt) as Record<string, unknown>;
          if (typeof parsed['university'] === 'string') onChange('thesisUniversity', parsed['university']);
          if (typeof parsed['department'] === 'string') onChange('thesisDepartment', parsed['department']);
          if (typeof parsed['declarationText'] === 'string') onChange('thesisDeclarationText', parsed['declarationText']);
          if (typeof parsed['accentColorHex'] === 'string') onChange('thesisAccentColor', parsed['accentColorHex']);
          if (parsed['direction'] === 'rtl' || parsed['direction'] === 'ltr') onChange('thesisDirection', parsed['direction']);
          if (parsed['template'] === 'classic' || parsed['template'] === 'modern' || parsed['template'] === 'calligraphic') {
            onChange('thesisTemplate', parsed['template']);
          }
        } catch {
          // Ignore malformed template JSON
        }
      });
    }
    e.target.value = '';
  };

  return (
    <div className="tool-panel">
      <SegmentedControl
        label={isAr ? 'خطوات إعداد الرسالة' : 'Thesis wizard steps'}
        value={thesisStep}
        onChange={setThesisStep}
        options={[
          { value: 'details' as const, label: isAr ? '١. البيانات والغلاف' : '1. Details & cover' },
          { value: 'abstract' as const, label: isAr ? '٢. الإقرار والملخص' : '2. Declaration & abstract' },
          { value: 'toc' as const, label: isAr ? '٣. الفهرس والترقيم' : '3. Contents & numbering' },
        ]}
      />
      <div className="actions-row" style={{ marginBlockStart: '0.25rem' }}>
        <button type="button" className="btn btn--sm" onClick={exportThesisTemplateJson}>
          ⬇ {isAr ? 'تصدير قالب الجامعة (JSON)' : 'Export university template (JSON)'}
        </button>
        <label className="btn btn--sm">
          <span>⬆ {isAr ? 'استيراد قالب (JSON)' : 'Import template (JSON)'}</span>
          <input type="file" accept="application/json,.json" onChange={importThesisTemplateJson} style={{ display: 'none' }} />
        </label>
      </div>

      {thesisStep === 'details' && (
      <div className="form-grid">
        <label className="field"><span>{isAr ? 'الاتجاه' : 'Direction'}</span><select className="select-input" value={stage5.thesisDirection} onChange={(e) => { onChange('thesisDirection', e.target.value as 'rtl' | 'ltr'); }}><option value="ltr">English (LTR)</option><option value="rtl">العربية (RTL)</option></select></label>
        <label className="field"><span>{isAr ? 'قالب الغلاف' : 'Cover Template'}</span><select className="select-input" value={stage5.thesisTemplate} onChange={(e) => { onChange('thesisTemplate', e.target.value as 'classic' | 'modern' | 'calligraphic'); }}><option value="classic">{isAr ? 'كلاسيكي' : 'Classic'}</option><option value="modern">{isAr ? 'عصري' : 'Modern'}</option><option value="calligraphic">{isAr ? 'زخرفي' : 'Calligraphic'}</option></select></label>
        <label className="field"><span>{isAr ? 'اللون' : 'Accent'}</span><input type="color" className="text-input" value={stage5.thesisAccentColor} onChange={(e) => { onChange('thesisAccentColor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الجامعة' : 'University'}</span><input type="text" className="text-input" value={stage5.thesisUniversity} placeholder={isAr ? 'اسم الجامعة' : 'University Name'} onChange={(e) => { onChange('thesisUniversity', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'القسم' : 'Department'}</span><input type="text" className="text-input" value={stage5.thesisDepartment} placeholder={isAr ? 'القسم أو الكلية' : 'Department'} onChange={(e) => { onChange('thesisDepartment', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'عنوان الرسالة / المشروع' : 'Thesis / Project Title'}</span><input type="text" className="text-input" value={stage5.thesisTitle} placeholder={isAr ? 'عنوان الرسالة أو المشروع' : 'Thesis / Graduation Project Title'} onChange={(e) => { onChange('thesisTitle', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'اسم الطالب' : 'Student Name'}</span><input type="text" className="text-input" value={stage5.thesisStudentName} onChange={(e) => { onChange('thesisStudentName', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الرقم الجامعي' : 'Student ID'}</span><input type="text" className="text-input" value={stage5.thesisStudentId} onChange={(e) => { onChange('thesisStudentId', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'المشرف' : 'Supervisor'}</span><input type="text" className="text-input" value={stage5.thesisSupervisor} onChange={(e) => { onChange('thesisSupervisor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
      </div>
      )}

      {thesisStep === 'abstract' && (
      <>
      <label className="checkbox-label">
        <input type="checkbox" checked={stage5.thesisIncludeDeclaration} onChange={(e) => { onChange('thesisIncludeDeclaration', e.target.checked); }} />
        <span>{isAr ? 'إضافة صفحة إقرار الأمانة العلمية' : 'Include Declaration of Originality page'}</span>
      </label>
      {stage5.thesisIncludeDeclaration && (
        <textarea className="text-input" rows={2} value={stage5.thesisDeclarationText} onChange={(e) => { onChange('thesisDeclarationText', e.target.value); }} placeholder={isAr ? 'أقر بأن هذا العمل من إعدادي الشخصي...' : 'I hereby declare that this work is my own...'} />
      )}

      <label className="checkbox-label">
        <input type="checkbox" checked={stage5.thesisIncludeBilingualAbstract} onChange={(e) => { onChange('thesisIncludeBilingualAbstract', e.target.checked); }} />
        <span>{isAr ? 'إضافة صفحة ملخص ثنائي اللغة (عربي يميناً + إنجليزي يساراً جنباً إلى جنب)' : 'Include Side-by-Side Bilingual Abstract Page (English Left | Arabic Right)'}</span>
      </label>
      {stage5.thesisIncludeBilingualAbstract && (
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'الملخص العربي' : 'Arabic Abstract'}</span>
            <textarea className="text-input" dir="rtl" rows={3} value={stage5.thesisAbstractArabic} onChange={(e) => { onChange('thesisAbstractArabic', e.target.value); }} placeholder="تتناول هذه الدراسة..." />
          </label>
          <label className="field">
            <span>{isAr ? 'الملخص الإنجليزي' : 'English Abstract'}</span>
            <textarea className="text-input" dir="ltr" rows={3} value={stage5.thesisAbstractEnglish} onChange={(e) => { onChange('thesisAbstractEnglish', e.target.value); }} placeholder="This study investigates..." />
          </label>
        </div>
      )}

      </>
      )}

      {thesisStep === 'toc' && (
      <>
      <label className="checkbox-label">
        <input type="checkbox" checked={stage5.thesisIncludeToc} onChange={(e) => { onChange('thesisIncludeToc', e.target.checked); }} />
        <span>{isAr ? 'توليد صفحة فهرس محتويات تلقائية من الفصول أدناه + PageLabels' : 'Auto-generate Table of Contents page + real PDF /PageLabels'}</span>
      </label>

      <button type="button" className="btn btn--sm" onClick={() => {
        onChange('thesisChapters', [...stage5.thesisChapters, { id: `ch-${String(Date.now())}`, title: `Chapter ${String(stage5.thesisChapters.length + 1)}`, pageNumber: 1 }]);
      }}>+ {isAr ? 'إضافة فصل للفهرس' : 'Add Chapter to TOC'}</button>

      <ul className="doc-list">
        {stage5.thesisChapters.map((ch, idx) => (
          <li key={ch.id} className="doc-item">
            <input type="text" className="text-input" value={ch.title} onChange={(e) => { onChange('thesisChapters', stage5.thesisChapters.map((c, i) => (i === idx ? { ...c, title: e.target.value } : c))); }} />
            <input type="number" min={1} className="text-input" style={{ inlineSize: '84px' }} value={ch.pageNumber} onChange={(e) => { onChange('thesisChapters', stage5.thesisChapters.map((c, i) => (i === idx ? { ...c, pageNumber: Math.max(1, Number(e.target.value) || 1) } : c))); }} />
            <button type="button" className="icon-btn" onClick={() => { onChange('thesisChapters', stage5.thesisChapters.filter((_, i) => i !== idx)); }}>×</button>
          </li>
        ))}
      </ul>
      </>
      )}
    </div>
  );
}
