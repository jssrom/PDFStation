import { useState, type ChangeEvent } from 'react';
import type { FormFillOverlayItem } from '@core/types.everyday';
import { parseGradeReportRows } from '@core/utils/gradeCsvParser';
import { restoreNamesToAnonymousMarksCsv } from '@core/utils/anonymousMarksCsv';
import { computeFeedbackApprovalKey, parseFeedbackMappingCsv } from '@core/utils/feedbackMapping';
import type {
  AccessibleVariantKind,
  GradeMarkItem,
  MinistryPlanKind,
  MinistryPlanRow,
  PracticePaperKind,
  QuestionDifficulty,
  RubricRowInput,
  SavedBankQuestion,
} from '@core/types.teacher';
import { loadQuestionBank, saveQuestionBank } from '@core/utils/questionBankStore';
import { addBankComment, loadCommentBank, removeBankComment } from '@core/utils/commentBankStore';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { SegmentedControl } from './SegmentedControl';

export interface Stage6OptionsState {
  // Teacher 1: Exam Builder
  readonly examTitle: string;
  readonly examCourseCode: string;
  readonly examIncludeVersionB: boolean;
  readonly examStudentHeaderBox: boolean;
  // Teacher 2: Class-List Personalizer
  readonly classRosterCsv: string;
  readonly classIncludeQr: boolean;
  // Teacher 3: Tap-to-Grade
  readonly gradeMarks: readonly GradeMarkItem[];
  readonly gradeAddSummaryPage: boolean;
  readonly gradeStudentLabel: string;
  readonly gradeStudentIdForRoster: string;
  readonly gradeRosterCsv: string;
  readonly gradeRosterColumn: string;
  readonly gradeRubricRows: readonly RubricRowInput[];
  // Teacher 4: Bubble Answer Sheet
  readonly bubbleExamTitle: string;
  readonly bubbleQuestionCount: number;
  readonly bubbleChoices: 4 | 5;
  readonly bubbleQrPayload: string;
  // Teacher 6: Accessible Handout
  readonly accessibleMode: 'a3-large-print' | 'zoom-150';
  // Teacher 7: Redact by Search
  readonly redactSearchPatterns: string;
  readonly redactCaseSensitive: boolean;
  readonly redactSearchDpi: 150 | 200;
  // Teacher 8: Per-Page QR
  readonly perPageQrLinks: string;
  readonly perPageQrPlacement: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  readonly perPageQrSizeMm: number;
  // Teacher 9: Sign-In Sheet Generator
  readonly signInTitle: string;
  readonly signInDate: string;
  readonly signInDirection: 'rtl' | 'ltr';
  readonly signInRoster: string;
  // Teacher 10: Split Scanned Submissions
  readonly splitDropSeparators: boolean;
  // Teacher Expansion (Stage 6)
  readonly anonCodePrefix: string;
  readonly anonMaskTopRatio: number;
  readonly anonMaskHeightRatio: number;
  readonly anonRotatedStrategy: 'require-review' | 'dual-edge';
  readonly practiceKind: PracticePaperKind;
  readonly practicePaperSize: 'A4' | 'A3';
  readonly practicePageCount: number;
  readonly practiceTitle: string;
  readonly roomRosterCsv: string;
  readonly roomName: string;
  readonly roomExamTitle: string;
  readonly roomDirection: 'rtl' | 'ltr';
  readonly roomIncludePlan: boolean;
  readonly roomSeatsPerRow: number;
  // Stage 6 Teacher Assessment Suite
  readonly qbExamTitle: string;
  readonly qbCourseCode: string;
  readonly qbDirection: 'rtl' | 'ltr';
  readonly qbIncludeVersionB: boolean;
  readonly qbSelectedQuestions: readonly SavedBankQuestion[];
  readonly gradeReportCsv: string;
  readonly gradeReportCourse: string;
  readonly gradeReportMaxScore: number;
  readonly gradeReportPassPct: number;
  readonly gradeReportScoreCol: number | null;
  readonly gradeReportMissingPolicy: 'exclude-missing' | 'count-as-zero';
  readonly attendScanRoster: string;
  readonly attendScanRowsPerPage: number;
  readonly attendScanDirection: 'rtl' | 'ltr';
  readonly reportCardCsv: string;
  readonly reportCardSchool: string;
  readonly reportCardTerm: string;
  readonly reportCardLang: 'ar' | 'en';
  readonly reportCardIntro: string;
  readonly ministryPlanKind: MinistryPlanKind;
  readonly ministryPlanLang: 'ar' | 'en';
  readonly ministrySchool: string;
  readonly ministryTeacher: string;
  readonly ministrySubject: string;
  readonly ministryGrade: string;
  readonly ministryUnitOrWeek: string;
  readonly ministryRows: readonly MinistryPlanRow[];
  readonly ministryHomework: string;
  // v5 Stage 5 Teacher Pro Suite (15-20)
  readonly omrReadQuestionCount: number;
  readonly omrReadChoices: 4 | 5;
  readonly omrAnswerKeyText: string;
  readonly modMarkerACsv: string;
  readonly modMarkerBCsv: string;
  readonly modTolerancePoints: number;
  readonly modStrategy: 'average' | 'higher' | 'flag-only';
  readonly feedbackMappingCsv: string;
  readonly feedbackNote: string;
  readonly feedbackHandoffConfirmed: boolean;
  readonly feedbackApprovalKey: string;
  readonly feedbackExcludedCodes: readonly string[];
  readonly verifySplitExpectedCount: number;
  readonly verifySplitExpectedPages: number;
  readonly verifySplitCodePrefix: string;
  readonly accessibleVariants: readonly AccessibleVariantKind[];
}

export interface TeacherToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly stage6: Stage6OptionsState;
  readonly onChange: <K extends keyof Stage6OptionsState>(key: K, value: Stage6OptionsState[K]) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly activeDocKey: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly loadedDocsMeta?: readonly { readonly id: string; readonly fileName: string }[];
}

export function TeacherToolPanels({
  activeTool,
  stage6,
  onChange,
  arabicFontName,
  onSelectArabicFont,
  activeDocKey,
  loadActivePdfBuffer,
  loadedDocsMeta = [],
}: TeacherToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [activeGradeTool, setActiveGradeTool] = useState<GradeMarkItem['kind']>('tick');
  const [gradePointsEarned, setGradePointsEarned] = useState(5);
  const [gradePointsMax, setGradePointsMax] = useState(5);
  const [gradeQuickComment, setGradeQuickComment] = useState('');
  const [commentBank, setCommentBank] = useState<readonly string[]>(loadCommentBank);
  const [anonKeyCsvInput, setAnonKeyCsvInput] = useState('');
  const [anonMarksCsvInput, setAnonMarksCsvInput] = useState('');
  const [restoredMarksPreview, setRestoredMarksPreview] = useState<string | null>(null);
  // Teacher 2: Mark Beside Model Answer (optional side-by-side Model Answer PDF buffer)
  const [modelAnswerKey, setModelAnswerKey] = useState<string | null>(null);
  const [modelAnswerBuffer, setModelAnswerBuffer] = useState<ArrayBuffer | null>(null);
  // Teacher 1: Persistent Question Bank state
  const [bankQuestions, setBankQuestions] = useState<readonly SavedBankQuestion[]>(loadQuestionBank);
  const [newQTopic, setNewQTopic] = useState('');
  const [newQDiff, setNewQDiff] = useState<QuestionDifficulty>('medium');
  const [newQPoints, setNewQPoints] = useState(5);
  const [newQPrompt, setNewQPrompt] = useState('');
  const [newQAnswer, setNewQAnswer] = useState('');
  const [newQBlockId, setNewQBlockId] = useState('');

  const handleFont = (e: ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    if (f !== undefined) onSelectArabicFont(f);
    e.target.value = '';
  };

  if (activeTool === 'exam-builder') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان الاختبار' : 'Exam Title'}</span><input type="text" className="text-input" value={stage6.examTitle} onChange={(e) => { onChange('examTitle', e.target.value); }} placeholder={isAr ? 'الاختبار النصفي الأول' : 'Midterm Exam 1'} /></label>
          <label className="field"><span>{isAr ? 'رمز المقرر' : 'Course Code'}</span><input type="text" className="text-input" value={stage6.examCourseCode} onChange={(e) => { onChange('examCourseCode', e.target.value); }} placeholder="CS301" /></label>
          <label className="field"><span>{isAr ? 'خط عربي (اختياري)' : 'Arabic Font (Optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage6.examStudentHeaderBox} onChange={(e) => { onChange('examStudentHeaderBox', e.target.checked); }} />
          <span>{isAr ? 'إضافة صندوق اسم الطالب والرقم الجامعي أعلى كل صفحة' : 'Add Student Name & ID header box on every page'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage6.examIncludeVersionB} onChange={(e) => { onChange('examIncludeVersionB', e.target.checked); }} />
          <span>{isAr ? 'توليد نسختين مرقمتين (Version A & Version B) داخل ZIP' : 'Produce numbered Version A & Version B (ZIP)'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'class-list-personalize') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'قائمة الطلاب (الاسم، الرقم — سطر لكل طالب)' : 'Class Roster CSV (Name, ID — one per line)'}</span>
          <textarea className="text-input" rows={6} value={stage6.classRosterCsv} onChange={(e) => { onChange('classRosterCsv', e.target.value); }} placeholder={'Name,ID\nAhmed Al-Balushi,104201\nFatima Al-Harthi,104202'} />
        </label>
        <div className="form-grid">
          <label className="checkbox-label">
            <input type="checkbox" checked={stage6.classIncludeQr} onChange={(e) => { onChange('classIncludeQr', e.target.checked); }} />
            <span>{isAr ? 'إضافة رمز QR تعريفي لكل طالب في الصفحة الأولى' : 'Stamp student ID QR code on page 1'}</span>
          </label>
          <label className="field"><span>{isAr ? 'خط عربي (للأسماء العربية)' : 'Arabic Font (for Arabic names)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
      </div>
    );
  }

  if (activeTool === 'tap-to-grade') {
    const previewPins: readonly FormFillOverlayItem[] = stage6.gradeMarks.map((m) => ({
      id: m.id,
      pageNumber: m.pageNumber,
      kind: m.kind === 'tick' ? 'checkmark' : 'text',
      text: m.kind === 'cross' ? '✗' : m.text || (m.pointsEarned !== undefined ? `${String(m.pointsEarned)}/${String(m.pointsMax ?? 0)}` : '✓'),
      xRatio: m.xRatio,
      yRatio: m.yRatio,
      fontSize: 12,
    }));

    return (
      <div className="tool-panel">
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {(
            [
              ['tick', isAr ? '✓ صح' : '✓ Tick'],
              ['cross', isAr ? '✗ خطأ' : '✗ Cross'],
              ['score', isAr ? '★ درجة' : '★ Score'],
              ['comment', isAr ? '💬 ملاحظة' : '💬 Comment'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={activeGradeTool === kind ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
              onClick={() => { setActiveGradeTool(kind); }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم/رقم الطالب' : 'Student Label'}</span><input type="text" className="text-input" value={stage6.gradeStudentLabel} onChange={(e) => { onChange('gradeStudentLabel', e.target.value); }} placeholder="Student #104201" /></label>
          {activeGradeTool === 'score' && (
            <>
              <label className="field"><span>{isAr ? 'الدرجة المستحقة' : 'Points Earned'}</span><input type="number" min={0} step={0.5} className="text-input" value={gradePointsEarned} onChange={(e) => { setGradePointsEarned(Number(e.target.value) || 0); }} /></label>
              <label className="field"><span>{isAr ? 'الدرجة القصوى' : 'Max Points'}</span><input type="number" min={0} step={0.5} className="text-input" value={gradePointsMax} onChange={(e) => { setGradePointsMax(Number(e.target.value) || 0); }} /></label>
            </>
          )}
          {activeGradeTool === 'comment' && (
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <span>{isAr ? 'نص الملاحظة السريعة + بنك التعليقات المتكررة' : 'Quick Comment + Reusable Comment Bank'}</span>
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <input type="text" className="text-input" style={{ flex: 1 }} value={gradeQuickComment} onChange={(e) => { setGradeQuickComment(e.target.value); }} placeholder={isAr ? 'أحسنت! خطوات واضحة' : 'Great work!'} />
                <button type="button" className="btn btn--sm" disabled={gradeQuickComment.trim().length === 0} onClick={() => { setCommentBank(addBankComment(commentBank, gradeQuickComment)); }}>
                  + {isAr ? 'حفظ في البنك' : 'Save to Bank'}
                </button>
              </div>
              <div className="chips-scroll-row" style={{ marginBlockStart: '0.35rem' }}>
                {commentBank.map((c) => (
                  <span key={c} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                    <button type="button" className={gradeQuickComment === c ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setGradeQuickComment(c); }}>{c}</button>
                    <button type="button" className="icon-btn" aria-label="Remove saved comment" onClick={() => { setCommentBank(removeBankComment(commentBank, c)); }}>×</button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <label className="btn btn--sm">
            <span>📘 {isAr ? 'فتح نموذج الإجابة بجانب ورقة الطالب (اختياري)' : 'Load Model Answer PDF Side-by-Side (Optional)'}</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f !== undefined) {
                  void f.arrayBuffer().then((buf) => {
                    setModelAnswerBuffer(buf);
                    setModelAnswerKey(`model-${f.name}-${String(Date.now())}`);
                  });
                }
                e.target.value = '';
              }}
            />
          </label>
          {modelAnswerKey !== null && (
            <button type="button" className="btn btn--sm" onClick={() => { setModelAnswerKey(null); setModelAnswerBuffer(null); }}>
              × {isAr ? 'إغلاق نموذج الإجابة' : 'Hide Model Answer'}
            </button>
          )}
        </div>

        <div className={modelAnswerKey !== null ? 'bayan-split-grid' : ''}>
          <div>
            {modelAnswerKey !== null && <p className="field-hint" style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>{isAr ? 'ورقة الطالب (انقر للتصحيح)' : 'Student Submission (tap to mark)'}</p>}
        <InteractivePageCanvas
          mode="point"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          fillItems={previewPins}
          onPickPoint={(pageNumber, xRatio, yRatio) => {
            const newMark: GradeMarkItem = {
              id: `gm-${String(Date.now())}`,
              pageNumber,
              kind: activeGradeTool,
              xRatio: Number(xRatio.toFixed(3)),
              yRatio: Number(yRatio.toFixed(3)),
              text:
                activeGradeTool === 'score'
                  ? `${String(gradePointsEarned)}/${String(gradePointsMax)}`
                  : activeGradeTool === 'comment'
                    ? gradeQuickComment.trim() || 'Good'
                    : '',
              ...(activeGradeTool === 'score' ? { pointsEarned: gradePointsEarned, pointsMax: gradePointsMax } : {}),
            };
            onChange('gradeMarks', [...stage6.gradeMarks, newMark]);
          }}
        />

        <label className="checkbox-label">
          <input type="checkbox" checked={stage6.gradeAddSummaryPage} onChange={(e) => { onChange('gradeAddSummaryPage', e.target.checked); }} />
          <span>{isAr ? 'إضافة صفحة ملخص تلقائية بمجموع الدرجات في النهاية' : 'Append automatic total-score summary page'}</span>
        </label>

          </div>
          {modelAnswerKey !== null && modelAnswerBuffer !== null && (
            <div>
              <p className="field-hint" style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>{isAr ? 'نموذج الإجابة المعتمد' : 'Model Answer Key'}</p>
              <InteractivePageCanvas
                mode="point"
                docKey={modelAnswerKey}
                loadPdfBuffer={() => Promise.resolve(modelAnswerBuffer.slice(0))}
              />
            </div>
          )}
        </div>

        {stage6.gradeMarks.length > 0 && (
          <ul className="doc-list">
            {stage6.gradeMarks.map((m, idx) => (
              <li key={m.id} className="doc-item">
                <span>
                  {isAr ? `صفحة ${String(m.pageNumber)}` : `Page ${String(m.pageNumber)}`} — <strong>{m.kind}</strong> {m.text}
                </span>
                <button type="button" className="icon-btn" onClick={() => { onChange('gradeMarks', stage6.gradeMarks.filter((_, i) => i !== idx)); }}>×</button>
              </li>
            ))}
          </ul>
        )}

        {/* Teacher 2: Interactive Tap-to-Fill Rubric Stamp */}
        <details style={{ marginBlockStart: '0.5rem' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
            📋 {isAr ? `جدول معايير التقييم — Rubric (${String(stage6.gradeRubricRows.length)})` : `Tap-to-Fill Rubric Stamp (${String(stage6.gradeRubricRows.length)} criteria)`}
          </summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button type="button" className="btn btn--sm" onClick={() => {
              onChange('gradeRubricRows', [
                ...stage6.gradeRubricRows,
                { id: `rub-${String(Date.now())}`, criterion: isAr ? 'وضوح الخطوات والمنهجية' : 'Clarity & Method', selectedLevel: 'Good', pointsEarned: 4, pointsMax: 5 },
              ]);
            }}>+ {isAr ? 'إضافة معيار تقييم' : 'Add Rubric Criterion'}</button>
            {stage6.gradeRubricRows.map((row, idx) => (
              <div key={row.id} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '150px' }} value={row.criterion} onChange={(e) => { onChange('gradeRubricRows', stage6.gradeRubricRows.map((r, i) => (i === idx ? { ...r, criterion: e.target.value } : r))); }} />
                <div className="segmented-control">
                  {(
                    [
                      ['Excellent', 1.0],
                      ['Good', 0.8],
                      ['Fair', 0.6],
                      ['Needs Work', 0.4],
                    ] as const
                  ).map(([lvl, mult]) => (
                    <button
                      key={lvl}
                      type="button"
                      className={row.selectedLevel === lvl ? 'segmented-option segmented-option--active' : 'segmented-option'}
                      onClick={() => {
                        const pts = Number((row.pointsMax * mult).toFixed(1));
                        onChange('gradeRubricRows', stage6.gradeRubricRows.map((r, i) => (i === idx ? { ...r, selectedLevel: lvl, pointsEarned: pts } : r)));
                      }}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
                <input type="number" min={1} max={100} className="text-input" style={{ inlineSize: '68px' }} value={row.pointsMax} onChange={(e) => {
                  const mx = Math.max(1, Number(e.target.value) || 5);
                  onChange('gradeRubricRows', stage6.gradeRubricRows.map((r, i) => (i === idx ? { ...r, pointsMax: mx, pointsEarned: Math.min(r.pointsEarned, mx) } : r)));
                }} />
                <button type="button" className="icon-btn" onClick={() => { onChange('gradeRubricRows', stage6.gradeRubricRows.filter((_, i) => i !== idx)); }}>×</button>
              </div>
            ))}
          </div>
        </details>

        {/* Teacher 1: Write Graded Total Back into Class Roster CSV */}
        <details style={{ marginBlockStart: '0.45rem' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
            📊 {isAr ? 'إدراج الدرجة تلقائياً في كشف الطلاب (CSV)' : 'Write Total Score Back to Class Roster CSV'}
          </summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الرقم الجامعي للطالب المطابق في الكشف' : 'Student ID (matches CSV)'}</span><input type="text" className="text-input" value={stage6.gradeStudentIdForRoster} onChange={(e) => { onChange('gradeStudentIdForRoster', e.target.value); }} placeholder="104201" /></label>
              <label className="field"><span>{isAr ? 'اسم عمود الدرجة الجديد' : 'New Score Column Name'}</span><input type="text" className="text-input" value={stage6.gradeRosterColumn} onChange={(e) => { onChange('gradeRosterColumn', e.target.value); }} placeholder="Midterm" /></label>
            </div>
            <textarea className="text-input" rows={3} value={stage6.gradeRosterCsv} onChange={(e) => { onChange('gradeRosterCsv', e.target.value); }} placeholder={'Name,ID\nAhmed,104201\nFatima,104202'} />
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'bubble-answer-sheet') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'عنوان الاختبار' : 'Exam Title'}</span><input type="text" className="text-input" value={stage6.bubbleExamTitle} onChange={(e) => { onChange('bubbleExamTitle', e.target.value); }} placeholder="Final Exam — OMR Sheet" /></label>
        <label className="field"><span>{isAr ? 'عدد الأسئلة (10–100)' : 'Number of Questions (10–100)'}</span><input type="number" min={10} max={100} className="text-input" value={stage6.bubbleQuestionCount} onChange={(e) => { onChange('bubbleQuestionCount', Math.min(100, Math.max(10, Number(e.target.value) || 40))); }} /></label>
        <label className="field">
          <span>{isAr ? 'عدد الخيارات لكل سؤال' : 'Choices per Question'}</span>
          <select className="select-input" value={stage6.bubbleChoices} onChange={(e) => { onChange('bubbleChoices', Number(e.target.value) as 4 | 5); }}>
            <option value={4}>4 (A–D)</option>
            <option value={5}>5 (A–E)</option>
          </select>
        </label>
        <label className="field"><span>{isAr ? 'بيانات رمز QR الاختبار (اختياري)' : 'Exam / Key QR Code (Optional)'}</span><input type="text" dir="ltr" className="text-input" value={stage6.bubbleQrPayload} onChange={(e) => { onChange('bubbleQrPayload', e.target.value); }} placeholder="CS301-FINAL-VER-A" /></label>
        <label className="field"><span>{isAr ? 'خط عربي لعنوان الورقة (اختياري)' : 'Arabic Font for Arabic Title (Optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
      </div>
    );
  }

  if (activeTool === 'accessible-handout') {
    return (
      <div className="tool-panel form-grid">
        <SegmentedControl
          label={isAr ? 'وضع التكبير وإمكانية الوصول' : 'Accessible Large-Print Mode'}
          value={stage6.accessibleMode}
          onChange={(val) => { onChange('accessibleMode', val); }}
          options={[
            { value: 'a3-large-print' as const, label: isAr ? 'ورق A3 للطباعة الكبيرة' : 'A3 Large Print' },
            { value: 'zoom-150' as const, label: isAr ? '150% على ورقتي A4' : '150% Split on 2×A4' },
          ]}
        />
      </div>
    );
  }

  if (activeTool === 'redact-by-search') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'الكلمات أو الأنماط المراد طمسها (كلمة أو /regex/ في كل سطر)' : 'Words or /regex/ Patterns to Redact (one per line)'}</span>
          <textarea className="text-input" rows={5} value={stage6.redactSearchPatterns} onChange={(e) => { onChange('redactSearchPatterns', e.target.value); }} placeholder={'Student Name\n/\\b\\d{6,10}\\b/\nsecret@example.com'} />
        </label>
        <div className="form-grid">
          <label className="checkbox-label">
            <input type="checkbox" checked={stage6.redactCaseSensitive} onChange={(e) => { onChange('redactCaseSensitive', e.target.checked); }} />
            <span>{isAr ? 'مطابقة حالة الأحرف (Case Sensitive)' : 'Case Sensitive'}</span>
          </label>
          <label className="field">
            <span>{isAr ? 'دقة الطمس (DPI)' : 'Redaction DPI'}</span>
            <select className="select-input" value={stage6.redactSearchDpi} onChange={(e) => { onChange('redactSearchDpi', Number(e.target.value) as 150 | 200); }}>
              <option value={150}>150 DPI</option>
              <option value={200}>200 DPI</option>
            </select>
          </label>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يطابق النص العربي عبر المقاطع المنقسمة وأشكال العرض والتشكيل والترتيب البصري، ويعرض قائمة المواضع المطموسة بعد التحقق.'
            : 'Matches Arabic across split PDF runs, Presentation Forms, diacritics, and visual RTL order, then verifies removal.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'per-page-qr') {
    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'روابط QR (السطر 1 للصفحة 1، السطر 2 للصفحة 2...)' : 'QR Payloads (Line 1 -> Page 1, Line 2 -> Page 2...)'}</span>
          <textarea className="text-input" rows={5} dir="ltr" value={stage6.perPageQrLinks} onChange={(e) => { onChange('perPageQrLinks', e.target.value); }} placeholder={'https://example.com/lesson-1\nhttps://example.com/lesson-2'} />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'الزاوية' : 'Corner'}</span>
            <select className="select-input" value={stage6.perPageQrPlacement} onChange={(e) => { onChange('perPageQrPlacement', e.target.value as 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'); }}>
              <option value="bottom-right">{isAr ? 'أسفل اليمين' : 'Bottom Right'}</option>
              <option value="bottom-left">{isAr ? 'أسفل اليسار' : 'Bottom Left'}</option>
              <option value="top-right">{isAr ? 'أعلى اليمين' : 'Top Right'}</option>
              <option value="top-left">{isAr ? 'أعلى اليسار' : 'Top Left'}</option>
            </select>
          </label>
          <label className="field"><span>{isAr ? 'الحجم (مم)' : 'Size (mm)'}</span><input type="number" min={18} max={50} className="text-input" value={stage6.perPageQrSizeMm} onChange={(e) => { onChange('perPageQrSizeMm', Math.min(50, Math.max(18, Number(e.target.value) || 24))); }} /></label>
        </div>
      </div>
    );
  }

  if (activeTool === 'signin-sheet-generator') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان الكشف' : 'Sheet Title'}</span><input type="text" className="text-input" value={stage6.signInTitle} onChange={(e) => { onChange('signInTitle', e.target.value); }} placeholder={isAr ? 'كشف حضور المحاضرة' : 'Lecture Attendance Sheet'} /></label>
          <label className="field"><span>{isAr ? 'التاريخ' : 'Date'}</span><input type="text" className="text-input" value={stage6.signInDate} onChange={(e) => { onChange('signInDate', e.target.value); }} /></label>
          <label className="field">
            <span>{isAr ? 'لغة الجدول' : 'Table Language'}</span>
            <select className="select-input" value={stage6.signInDirection} onChange={(e) => { onChange('signInDirection', e.target.value as 'rtl' | 'ltr'); }}>
              <option value="ltr">English</option>
              <option value="rtl">العربية (يتطلب خطاً عربياً)</option>
            </select>
          </label>
          <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="field">
          <span>{isAr ? 'قائمة الأسماء والأرقام (الاسم، الرقم — سطر لكل طالب)' : 'Student List (Name, ID — one per line)'}</span>
          <textarea className="text-input" rows={6} value={stage6.signInRoster} onChange={(e) => { onChange('signInRoster', e.target.value); }} placeholder={'Name,ID\nSalim Al-Kindi,10201\nMaryam Al-Lawati,10202'} />
        </label>
      </div>
    );
  }

  if (activeTool === 'anonymous-marking') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'بادئة الرمز السري' : 'Blind Code Prefix'}</span><input type="text" dir="ltr" className="text-input" value={stage6.anonCodePrefix} onChange={(e) => { onChange('anonCodePrefix', e.target.value); }} placeholder="ANON" /></label>
          <label className="field"><span>{isAr ? 'موقع غطاء الاسم من الأعلى (%)' : 'Mask Top Offset (%)'}</span><input type="number" min={0} max={40} className="text-input" value={Math.round(stage6.anonMaskTopRatio * 100)} onChange={(e) => { onChange('anonMaskTopRatio', Math.min(0.4, Math.max(0, (Number(e.target.value) || 0) / 100))); }} /></label>
          <label className="field"><span>{isAr ? 'ارتفاع غطاء الاسم (%)' : 'Mask Height (%)'}</span><input type="number" min={4} max={20} className="text-input" value={Math.round(stage6.anonMaskHeightRatio * 100)} onChange={(e) => { onChange('anonMaskHeightRatio', Math.min(0.2, Math.max(0.04, (Number(e.target.value) || 8) / 100))); }} /></label>
        </div>
        <SegmentedControl
          label={isAr ? 'معالجة الصفحات المدوّرة (90°/180°/270°)' : 'Rotated page handling'}
          value={stage6.anonRotatedStrategy}
          onChange={(val) => { onChange('anonRotatedStrategy', val); }}
          options={[
            { value: 'require-review', label: isAr ? 'إيقاف وطلب المراجعة (الأكثر أماناً)' : 'Halt & require review (safest)' },
            { value: 'dual-edge', label: isAr ? 'طمس الحافة العلوية والحواف الجانبية' : 'Mask top & rotated edges (dual-edge)' },
          ]}
        />

        <details style={{ marginBlockStart: '0.5rem' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
            🔓 {isAr ? 'استعادة أسماء الطلاب إلى جدول الدرجات بعد الانتهاء من التصحيح' : 'Restore Real Student Names to Graded Codes CSV'}
          </summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'محتوى ملف المفتاح الخاص (anonymous_key)' : 'Private Mapping CSV'}</span><textarea className="text-input" rows={4} value={anonKeyCsvInput} onChange={(e) => { setAnonKeyCsvInput(e.target.value); }} placeholder={'Code,Original File\nANON-001,ahmed.pdf'} /></label>
              <label className="field"><span>{isAr ? 'جدول الدرجات بالرموز (Code,Score)' : 'Coded Marks CSV (Code,Score)'}</span><textarea className="text-input" rows={4} value={anonMarksCsvInput} onChange={(e) => { setAnonMarksCsvInput(e.target.value); }} placeholder={'Code,Score\nANON-001,18/20'} /></label>
            </div>
            <button type="button" className="btn btn--sm btn--primary" disabled={anonKeyCsvInput.trim() === '' || anonMarksCsvInput.trim() === ''} onClick={() => { setRestoredMarksPreview(restoreNamesToAnonymousMarksCsv(anonKeyCsvInput, anonMarksCsvInput)); }}>
              {isAr ? 'دمج الأسماء الحقيقية' : 'Restore Real Names'}
            </button>
            {restoredMarksPreview !== null && <textarea readOnly className="text-input" rows={4} value={restoredMarksPreview} />}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'practice-paper') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'نوع ورق التدريب' : 'Practice Paper Type'}
            value={stage6.practiceKind}
            onChange={(val) => { onChange('practiceKind', val); }}
            options={[
              { value: 'arabic-handwriting', label: isAr ? 'خط عربي مسطّر ومنقط' : 'Arabic Handwriting' },
              { value: 'squared-math', label: isAr ? 'رياضيات مربّع (5 مم)' : 'Squared Maths (5 mm)' },
              { value: 'millimeter-graph', label: isAr ? 'ورق بياني مليمتري' : 'Millimeter Graph' },
            ]}
          />
          <SegmentedControl
            label={isAr ? 'مقاس الورق' : 'Paper Size'}
            value={stage6.practicePaperSize}
            onChange={(val) => { onChange('practicePaperSize', val); }}
            options={[
              { value: 'A4' as const, label: 'A4' },
              { value: 'A3' as const, label: 'A3' },
            ]}
          />
          <label className="field"><span>{isAr ? 'عدد الصفحات (1–20)' : 'Pages (1–20)'}</span><input type="number" min={1} max={20} className="text-input" value={stage6.practicePageCount} onChange={(e) => { onChange('practicePageCount', Math.min(20, Math.max(1, Number(e.target.value) || 1))); }} /></label>
          <label className="field"><span>{isAr ? 'عنوان الورقة (اختياري)' : 'Header Title (Optional)'}</span><input type="text" className="text-input" value={stage6.practiceTitle} onChange={(e) => { onChange('practiceTitle', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'خط عربي مخصص .ttf (اختياري — يُرسم العربي تلقائياً بخط الجهاز)' : 'Custom Arabic .ttf Font (Optional — uses device Arabic font automatically)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
      </div>
    );
  }

  if (activeTool === 'exam-room-labels') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم/رقم القاعة' : 'Room Name / Number'}</span><input type="text" className="text-input" value={stage6.roomName} onChange={(e) => { onChange('roomName', e.target.value); }} placeholder="Hall B-204" /></label>
          <label className="field"><span>{isAr ? 'عنوان الاختبار' : 'Exam Title'}</span><input type="text" className="text-input" value={stage6.roomExamTitle} onChange={(e) => { onChange('roomExamTitle', e.target.value); }} placeholder="Final Exam" /></label>
          <SegmentedControl
            label={isAr ? 'الاتجاه واللغة' : 'Direction'}
            value={stage6.roomDirection}
            onChange={(val) => { onChange('roomDirection', val); }}
            options={[
              { value: 'ltr' as const, label: 'English (LTR)' },
              { value: 'rtl' as const, label: 'العربية (RTL)' },
            ]}
          />
          <label className="field"><span>{isAr ? 'عدد المقاعد في كل صف بالمخطط' : 'Seats per Row in Plan'}</span><input type="number" min={2} max={8} className="text-input" value={stage6.roomSeatsPerRow} onChange={(e) => { onChange('roomSeatsPerRow', Math.min(8, Math.max(2, Number(e.target.value) || 4))); }} /></label>
          <label className="field"><span>{isAr ? 'خط عربي (اختياري)' : 'Arabic Font (Optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage6.roomIncludePlan} onChange={(e) => { onChange('roomIncludePlan', e.target.checked); }} />
          <span>{isAr ? 'إضافة صفحة مخطط جلوس القاعة في البداية قبل بطاقات الطاولات' : 'Include visual Room Seating Plan page before cuttable desk labels'}</span>
        </label>
        <label className="field">
          <span>{isAr ? 'قائمة الطلاب (الاسم، الرقم — سطر لكل طالب)' : 'Student Roster (Name, ID — one per line)'}</span>
          <textarea className="text-input" rows={6} value={stage6.roomRosterCsv} onChange={(e) => { onChange('roomRosterCsv', e.target.value); }} placeholder={'Name,ID\nSalim Al-Kindi,10201\nMaryam Al-Lawati,10202'} />
        </label>
      </div>
    );
  }

  if (activeTool === 'omr-bubble-reader') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عدد الأسئلة في الورقة (10–100)' : 'Questions per sheet (10–100)'}</span><input type="number" min={10} max={100} className="text-input" value={stage6.omrReadQuestionCount} onChange={(e) => { onChange('omrReadQuestionCount', Math.min(100, Math.max(10, Number(e.target.value) || 30))); }} /></label>
          <SegmentedControl
            label={isAr ? 'عدد الخيارات لكل سؤال' : 'Choices per question'}
            value={stage6.omrReadChoices}
            onChange={(val) => { onChange('omrReadChoices', val); }}
            options={[
              { value: 4 as const, label: 'A – D (4)' },
              { value: 5 as const, label: 'A – E (5)' },
            ]}
          />
        </div>
        <label className="field">
          <span>{isAr ? 'مفتاح الإجابة (اختياري — مثال: A, C, B, D أو 1:A, 2:C)' : 'Answer Key (optional — e.g. A, C, B, D or 1:A, 2:C)'}</span>
          <textarea className="text-input" dir="ltr" rows={3} value={stage6.omrAnswerKeyText} onChange={(e) => { onChange('omrAnswerKeyText', e.target.value); }} placeholder="A, B, C, D, A, C..." />
        </label>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'تتحقق الأداة من علامات المحاذاة الأربع وبنية القالب قبل القراءة، وتصحّح الإزاحة تلقائياً، وتعزل الإجابات الملتبسة كـ REVIEW دون احتسابها خطأ.'
            : 'Validates all 4 corner fiducial markers and template metadata before reading, compensates shifts automatically, and holds ambiguous marks as REVIEW (never scored WRONG).'}
        </p>
      </div>
    );
  }

  if (activeTool === 'moderate-rubric-grading') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'هامش الفرق المسموح (درجات)' : 'Allowed variance tolerance (points)'}</span><input type="number" min={0} max={50} step={0.5} className="text-input" value={stage6.modTolerancePoints} onChange={(e) => { onChange('modTolerancePoints', Math.max(0, Number(e.target.value) || 0)); }} /></label>
          <SegmentedControl
            label={isAr ? 'آلية حسم الدرجة المعتمدة' : 'Agreed mark strategy'}
            value={stage6.modStrategy}
            onChange={(val) => { onChange('modStrategy', val); }}
            options={[
              { value: 'average', label: isAr ? 'متوسط المصححَين' : 'Average A & B' },
              { value: 'higher', label: isAr ? 'الدرجة الأعلى' : 'Higher score' },
              { value: 'flag-only', label: isAr ? 'تنبيه فقط للفروق' : 'Flag for discussion' },
            ]}
          />
        </div>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'جدول المصحح أ CSV (الكود، المعيار، الدرجة)' : 'Marker A Rubric CSV (Code,Criterion,Score)'}</span>
            <textarea className="text-input" rows={5} value={stage6.modMarkerACsv} onChange={(e) => { onChange('modMarkerACsv', e.target.value); }} placeholder={'Code,Criterion,Score\nANON-001,Analysis,18\nANON-001,Clarity,9'} />
          </label>
          <label className="field">
            <span>{isAr ? 'جدول المصحح ب CSV (الكود، المعيار، الدرجة)' : 'Marker B Rubric CSV (Code,Criterion,Score)'}</span>
            <textarea className="text-input" rows={5} value={stage6.modMarkerBCsv} onChange={(e) => { onChange('modMarkerBCsv', e.target.value); }} placeholder={'Code,Criterion,Score\nANON-001,Analysis,14\nANON-001,Clarity,9'} />
          </label>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'تُصدَّر جميع السجلات غير المتطابقة بحالة MISSING_A أو MISSING_B للمراجعة ولا تُحذف بصمت.'
            : 'Unpaired entries missing one marker are kept in the report as MISSING_A / MISSING_B for reconciliation.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'private-feedback-return') {
    const parsedMap = parseFeedbackMappingCsv(stage6.feedbackMappingCsv);
    const codeMap = parsedMap.codeToRecipient;
    const excludedSet = new Set(stage6.feedbackExcludedCodes.map((c) => c.trim().toUpperCase()));
    const currentApprovalKey = computeFeedbackApprovalKey(
      loadedDocsMeta,
      stage6.feedbackMappingCsv,
      stage6.feedbackExcludedCodes,
      stage6.feedbackNote,
    );
    const isApprovalCurrent =
      stage6.feedbackHandoffConfirmed &&
      currentApprovalKey.length > 0 &&
      stage6.feedbackApprovalKey === currentApprovalKey;

    const invalidateApproval = (): void => {
      if (stage6.feedbackHandoffConfirmed || stage6.feedbackApprovalKey.length > 0) {
        onChange('feedbackHandoffConfirmed', false);
        onChange('feedbackApprovalKey', '');
      }
    };

    const toggleExcludeCode = (code: string): void => {
      const upper = code.trim().toUpperCase();
      const next = excludedSet.has(upper)
        ? stage6.feedbackExcludedCodes.filter((c) => c.trim().toUpperCase() !== upper)
        : [...stage6.feedbackExcludedCodes, upper];
      onChange('feedbackExcludedCodes', next);
      invalidateApproval();
    };

    const unmatchedActive = loadedDocsMeta.filter((d) => {
      const code = d.fileName.replace(/\.pdf$/i, '').trim().toUpperCase();
      return !codeMap.has(code) && !excludedSet.has(code);
    });
    const matchedCount = loadedDocsMeta.filter((d) => {
      const code = d.fileName.replace(/\.pdf$/i, '').trim().toUpperCase();
      return codeMap.has(code);
    }).length;
    const canConfirm =
      parsedMap.duplicateCodes.length === 0 &&
      unmatchedActive.length === 0 &&
      matchedCount > 0;

    return (
      <div className="tool-panel">
        <label className="field">
          <span>{isAr ? 'جدول مطابقة الأكواد المحلي CSV (الكود، اسم الطالب)' : 'Local Anonymous Mapping CSV (Code,Student Name)'}</span>
          <textarea
            className="text-input"
            rows={4}
            value={stage6.feedbackMappingCsv}
            onChange={(e) => {
              onChange('feedbackMappingCsv', e.target.value);
              invalidateApproval();
            }}
            placeholder={'Code,Original File\nANON-001,"Al-Harthi, Noor"\nANON-002,Ahmed Al-Balushi'}
          />
        </label>
        {parsedMap.duplicateCodes.length > 0 && (
          <div className="alert-banner alert-banner--danger" role="alert">
            <span>
              ⚠ {isAr
                ? `أكواد مكررة في الجدول (يجب إصلاحها قبل التصدير): ${parsedMap.duplicateCodes.join('، ')}`
                : `Duplicate blind code(s) in CSV (must be fixed before export): ${parsedMap.duplicateCodes.join(', ')}`}
            </span>
          </div>
        )}
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'رسالة التغذية الراجعة المرفقة' : 'Instructor cover note'}</span>
            <input
              type="text"
              className="text-input"
              value={stage6.feedbackNote}
              onChange={(e) => {
                onChange('feedbackNote', e.target.value);
                invalidateApproval();
              }}
              placeholder={isAr ? 'مرفق ورقتك المصححة مع الدرجات والملاحظات.' : 'Attached is your graded paper with instructor comments.'}
            />
          </label>
          <label className="field"><span>{isAr ? 'خط عربي للأسماء العربية (اختياري)' : 'Arabic font (optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        {loadedDocsMeta.length > 0 && (
          <div className="cost-preview-banner" role="region" aria-label={isAr ? 'مراجعة المستلمين قبل التسليم' : 'Verify recipients before handoff'}>
            <strong>🛡 {isAr ? 'تأكيد مطابقة المستلمين قبل التصدير (يُبطَل عند أي تعديل):' : 'Verify recipient + paper match before handoff (resets on any edit):'}</strong>
            <ul className="doc-list" style={{ marginBlockStart: '0.4rem' }}>
              {loadedDocsMeta.map((d) => {
                const code = d.fileName.replace(/\.pdf$/i, '').trim().toUpperCase();
                const matchedName = codeMap.get(code);
                const isExcluded = excludedSet.has(code);
                return (
                  <li key={d.id} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span>
                      <strong><bdi>{d.fileName}</bdi></strong> →{' '}
                      {matchedName !== undefined ? (
                        <strong className="text-safe">{matchedName}</strong>
                      ) : isExcluded ? (
                        <span className="field-hint" style={{ margin: 0 }}>{isAr ? 'مستبعد عمداً' : 'Explicitly excluded'}</span>
                      ) : (
                        <span className="text-warn">{isAr ? 'غير مطابق (يمنع التصدير)' : 'Unmatched (blocks export)'}</span>
                      )}
                    </span>
                    {matchedName === undefined && (
                      <label className="checkbox-label" style={{ marginInlineStart: 'auto' }}>
                        <input type="checkbox" checked={isExcluded} onChange={() => { toggleExcludeCode(code); }} />
                        <span>{isAr ? 'استبعاد هذا الملف' : 'Exclude'}</span>
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
            <label className="checkbox-label" style={{ marginBlockStart: '0.45rem' }}>
              <input
                type="checkbox"
                checked={isApprovalCurrent}
                disabled={!canConfirm}
                onChange={(e) => {
                  const checked = e.target.checked && canConfirm;
                  onChange('feedbackHandoffConfirmed', checked);
                  onChange('feedbackApprovalKey', checked ? currentApprovalKey : '');
                }}
              />
              <span>
                {isAr
                  ? `أؤكد مراجعة ${String(matchedCount)} مستلم/مستلمين ومطابقتهم للأوراق المصححة قبل التصدير`
                  : `I verified all ${String(matchedCount)} matched recipient(s) against their graded papers`}
              </span>
            </label>
            {!canConfirm && (
              <p className="field-hint text-warn" style={{ margin: '0.25rem 0 0' }}>
                {parsedMap.duplicateCodes.length > 0
                  ? isAr ? 'أزل الأكواد المكررة لتفعيل التأكيد.' : 'Remove duplicate codes to enable confirmation.'
                  : unmatchedActive.length > 0
                    ? isAr ? 'أضف الأكواد غير المطابقة للجدول أو استبعدها صراحة لتفعيل التأكيد.' : 'Match or explicitly exclude every unmatched file to enable confirmation.'
                    : isAr ? 'يجب وجود ملف مطابق واحد على الأقل للتصدير.' : 'At least one matched submission is required to export.'}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (activeTool === 'verify-scanned-split') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'عدد الطلاب الحاضرين المتوقع' : 'Expected submissions (from attendance)'}</span><input type="number" min={1} max={500} className="text-input" value={stage6.verifySplitExpectedCount} onChange={(e) => { onChange('verifySplitExpectedCount', Math.max(1, Number(e.target.value) || 1)); }} /></label>
        <label className="field"><span>{isAr ? 'عدد الصفحات المتوقع لكل ورقة اختبار' : 'Expected pages per student paper'}</span><input type="number" min={1} max={50} className="text-input" value={stage6.verifySplitExpectedPages} onChange={(e) => { onChange('verifySplitExpectedPages', Math.max(1, Number(e.target.value) || 2)); }} /></label>
        <label className="field"><span>{isAr ? 'بادئة كود الغلاف (اختياري للتحقق)' : 'Expected cover code prefix (optional)'}</span><input type="text" dir="ltr" className="text-input" value={stage6.verifySplitCodePrefix} onChange={(e) => { onChange('verifySplitCodePrefix', e.target.value); }} placeholder="ANON-" /></label>
      </div>
    );
  }

  if (activeTool === 'accessible-exam-variants') {
    const toggleVar = (v: AccessibleVariantKind): void => {
      const has = stage6.accessibleVariants.includes(v);
      const next = has ? stage6.accessibleVariants.filter((x) => x !== v) : [...stage6.accessibleVariants, v];
      onChange('accessibleVariants', next);
    };
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان الاختبار' : 'Exam title'}</span><input type="text" className="text-input" value={stage6.qbExamTitle} onChange={(e) => { onChange('qbExamTitle', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'رمز المقرر' : 'Course code'}</span><input type="text" dir="ltr" className="text-input" value={stage6.qbCourseCode} onChange={(e) => { onChange('qbCourseCode', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'خط عربي للأسئلة العربية (اختياري)' : 'Arabic font (optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <fieldset className="permissions-fieldset">
          <legend>{isAr ? 'النسخ الميسّرة المطلوبة (بنفس أرقام الأسئلة Q1, Q2...)' : 'Accessible variants (aligned Q1, Q2... IDs across all versions)'}</legend>
          <label className="checkbox-label"><input type="checkbox" checked={stage6.accessibleVariants.includes('large-type')} onChange={() => { toggleVar('large-type'); }} /><span>{isAr ? 'خط كبير (17pt Large Print)' : 'Large Print (17 pt)'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={stage6.accessibleVariants.includes('extra-spacing')} onChange={() => { toggleVar('extra-spacing'); }} /><span>{isAr ? 'تباعد أسطر واسع (2.15× Extra Spacing)' : 'Extra Line Spacing (2.15×)'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={stage6.accessibleVariants.includes('high-contrast')} onChange={() => { toggleVar('high-contrast'); }} /><span>{isAr ? 'تباين عالٍ (خلفية دافئة مريحة + حبر أسود صريح)' : 'High Contrast (soft cream + crisp black ink)'}</span></label>
        </fieldset>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? `تُستخدم الأسئلة المختارة حالياً من بنك الأسئلة (${String(stage6.qbSelectedQuestions.length)} سؤال) مع توحيد أرقام الأسئلة لتسهيل التصحيح.`
            : `Uses your ${String(stage6.qbSelectedQuestions.length)} selected Question Bank item(s), keeping Q1, Q2… IDs aligned with the standard exam.`}
        </p>
      </div>
    );
  }

  if (activeTool === 'question-bank-exam') {
    const selectedIds = new Set(stage6.qbSelectedQuestions.map((q) => q.id));
    const toggleQ = (q: SavedBankQuestion): void => {
      if (selectedIds.has(q.id)) onChange('qbSelectedQuestions', stage6.qbSelectedQuestions.filter((item) => item.id !== q.id));
      else onChange('qbSelectedQuestions', [...stage6.qbSelectedQuestions, q]);
    };
    const addQuestionToBank = (): void => {
      if (newQPrompt.trim().length === 0) return;
      const item: SavedBankQuestion = {
        id: `qb-${String(Date.now())}`,
        topic: newQTopic.trim() || 'General',
        difficulty: newQDiff,
        points: Math.max(1, newQPoints),
        promptText: newQPrompt.trim(),
        answerKey: newQAnswer.trim() || '—',
        ...(newQBlockId.trim().length > 0 ? { blockGroupId: newQBlockId.trim() } : {}),
      };
      const updated = [item, ...bankQuestions];
      setBankQuestions(updated);
      saveQuestionBank(updated);
      onChange('qbSelectedQuestions', [...stage6.qbSelectedQuestions, item]);
      setNewQPrompt('');
      setNewQAnswer('');
    };
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان الاختبار' : 'Exam title'}</span><input type="text" className="text-input" value={stage6.qbExamTitle} onChange={(e) => { onChange('qbExamTitle', e.target.value); }} placeholder="Midterm Exam" /></label>
          <label className="field"><span>{isAr ? 'رمز المقرر' : 'Course code'}</span><input type="text" dir="ltr" className="text-input" value={stage6.qbCourseCode} onChange={(e) => { onChange('qbCourseCode', e.target.value); }} placeholder="PHYS 101" /></label>
          <SegmentedControl
            label={isAr ? 'اتجاه الاختبار' : 'Exam direction'}
            value={stage6.qbDirection}
            onChange={(val) => { onChange('qbDirection', val); }}
            options={[
              { value: 'ltr' as const, label: 'English (LTR)' },
              { value: 'rtl' as const, label: 'العربية (RTL)' },
            ]}
          />
          <label className="field"><span>{isAr ? 'خط عربي للأسئلة العربية (اختياري)' : 'Arabic font (optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={stage6.qbIncludeVersionB} onChange={(e) => { onChange('qbIncludeVersionB', e.target.checked); }} />
          <span>{isAr ? 'توليد نسخة B بترتيب أسئلة مخلوط فعلياً + خريطة الإجابة A/B (ZIP)' : 'Generate Version B with truly shuffled question order + Answer Key Map (ZIP)'}</span>
        </label>

        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>+ {isAr ? 'إضافة سؤال جديد إلى بنك الأسئلة المحلي' : 'Add a new tagged question to your local Question Bank'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الموضوع' : 'Topic'}</span><input type="text" className="text-input" value={newQTopic} onChange={(e) => { setNewQTopic(e.target.value); }} placeholder="Thermodynamics" /></label>
              <label className="field"><span>{isAr ? 'الصعوبة' : 'Difficulty'}</span><select className="select-input" value={newQDiff} onChange={(e) => { setNewQDiff(e.target.value as QuestionDifficulty); }}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
              <label className="field"><span>{isAr ? 'الدرجات' : 'Points'}</span><input type="number" min={1} max={100} className="text-input" value={newQPoints} onChange={(e) => { setNewQPoints(Math.max(1, Number(e.target.value) || 5)); }} /></label>
              <label className="field"><span>{isAr ? 'رمز كتلة مقفلة (اختياري للنص+أسئلته)' : 'Locked block ID (keeps passage + follow-ups together)'}</span><input type="text" className="text-input" value={newQBlockId} onChange={(e) => { setNewQBlockId(e.target.value); }} placeholder="Block-A" /></label>
            </div>
            <label className="field"><span>{isAr ? 'نص السؤال' : 'Question prompt'}</span><textarea className="text-input" rows={2} value={newQPrompt} onChange={(e) => { setNewQPrompt(e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الإجابة النموذجية' : 'Model answer key'}</span><input type="text" className="text-input" value={newQAnswer} onChange={(e) => { setNewQAnswer(e.target.value); }} /></label>
            <button type="button" className="btn btn--sm btn--primary" disabled={newQPrompt.trim().length === 0} onClick={addQuestionToBank}>💾 {isAr ? 'حفظ في بنك الأسئلة وإضافته للاختبار' : 'Save to Bank & Add to Exam'}</button>
          </div>
        </details>

        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <span className="meta-chip">{isAr ? `الأسئلة المختارة: ${String(stage6.qbSelectedQuestions.length)} / ${String(bankQuestions.length)}` : `Selected questions: ${String(stage6.qbSelectedQuestions.length)} / ${String(bankQuestions.length)}`}</span>
          <button type="button" className="btn btn--sm" onClick={() => { onChange('qbSelectedQuestions', bankQuestions); }}>{isAr ? 'تحديد كل البنك' : 'Select all'}</button>
          <button type="button" className="btn btn--sm" onClick={() => { onChange('qbSelectedQuestions', []); }}>{isAr ? 'إلغاء التحديد' : 'Clear'}</button>
        </div>
        <ul className="doc-list">
          {bankQuestions.map((q) => (
            <li key={q.id} className="doc-item">
              <label className="checkbox-label" style={{ flex: 1 }}>
                <input type="checkbox" checked={selectedIds.has(q.id)} onChange={() => { toggleQ(q); }} />
                <span><strong>[{q.topic} · {q.difficulty} · {String(q.points)} pts{q.blockGroupId !== undefined ? ` · 🔒 ${q.blockGroupId}` : ''}]</strong> {q.promptText}</span>
              </label>
              <button type="button" className="icon-btn" aria-label="Delete question" onClick={() => {
                const updated = bankQuestions.filter((item) => item.id !== q.id);
                setBankQuestions(updated);
                saveQuestionBank(updated);
                onChange('qbSelectedQuestions', stage6.qbSelectedQuestions.filter((item) => item.id !== q.id));
              }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (activeTool === 'grade-report-pdf') {
    const preview = parseGradeReportRows(
      stage6.gradeReportCsv,
      stage6.gradeReportMaxScore,
      stage6.gradeReportScoreCol ?? undefined,
    );
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم المقرر والقسم' : 'Course & department title'}</span><input type="text" className="text-input" value={stage6.gradeReportCourse} onChange={(e) => { onChange('gradeReportCourse', e.target.value); }} placeholder="CS 201 — Midterm Report" /></label>
          <label className="field"><span>{isAr ? 'الدرجة العظمى' : 'Maximum score'}</span><input type="number" min={1} max={1000} className="text-input" value={stage6.gradeReportMaxScore} onChange={(e) => { onChange('gradeReportMaxScore', Math.max(1, Number(e.target.value) || 100)); }} /></label>
          <label className="field"><span>{isAr ? 'نسبة النجاح (%)' : 'Pass threshold (%)'}</span><input type="number" min={10} max={100} className="text-input" value={stage6.gradeReportPassPct} onChange={(e) => { onChange('gradeReportPassPct', Math.min(100, Math.max(10, Number(e.target.value) || 60))); }} /></label>
          <label className="field">
            <span>{isAr ? 'عمود الدرجة' : 'Score column'}</span>
            <select
              className="select-input"
              value={stage6.gradeReportScoreCol === null ? 'auto' : String(stage6.gradeReportScoreCol)}
              onChange={(e) => {
                const v = e.target.value;
                onChange('gradeReportScoreCol', v === 'auto' ? null : Number(v));
              }}
            >
              <option value="auto">{isAr ? `تلقائي (${preview.headers[preview.detectedScoreColumnIndex] ?? 'الأخير'})` : `Auto (${preview.headers[preview.detectedScoreColumnIndex] ?? 'last'})`}</option>
              {preview.headers.map((h, idx) => (
                <option key={`col-${String(idx)}`} value={String(idx)}>{h}</option>
              ))}
            </select>
          </label>
        </div>
        <SegmentedControl
          label={isAr ? 'معاملة الدرجات الفارغة (الغياب)' : 'Blank / missing mark handling'}
          value={stage6.gradeReportMissingPolicy}
          onChange={(val) => { onChange('gradeReportMissingPolicy', val); }}
          options={[
            { value: 'exclude-missing', label: isAr ? 'استبعاد من المتوسط والوسيط' : 'Exclude from average & pass rate' },
            { value: 'count-as-zero', label: isAr ? 'احتساب الغياب صفراً (0)' : 'Count missing as 0' },
          ]}
        />
        <label className="field">
          <span>{isAr ? 'بيانات الدرجات CSV (الاسم، الرقم، الدرجة — يدعم الأرقام العربية والفارسية)' : 'Marks CSV (Name,ID,Score — supports Arabic/Persian numerals)'}</span>
          <textarea className="text-input" rows={5} value={stage6.gradeReportCsv} onChange={(e) => { onChange('gradeReportCsv', e.target.value); }} placeholder={'Name,ID,Score\nAli,012,۹۰\nFatma,013,۸۰'} />
        </label>
        {preview.rows.length > 0 && (
          <div className="cost-preview-banner" role="region" aria-label={isAr ? 'معاينة قراءة الدرجات' : 'Parsed grade preview'}>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBlockEnd: '0.35rem' }}>
              <span className="text-safe">✓ {isAr ? `مقروء: ${String(preview.scoredCount)}` : `Scored: ${String(preview.scoredCount)}`}</span>
              {preview.missingCount > 0 && <span className="text-warn">○ {isAr ? `ناقص/غائب: ${String(preview.missingCount)}` : `Missing: ${String(preview.missingCount)}`}</span>}
              {preview.invalidCount > 0 && <span className="text-warn">⚠ {isAr ? `غير صالح: ${String(preview.invalidCount)}` : `Invalid: ${String(preview.invalidCount)}`}</span>}
            </div>
            <ul className="doc-list" style={{ margin: 0, maxBlockSize: '150px', overflowY: 'auto' }}>
              {preview.rows.slice(0, 12).map((row) => (
                <li key={`gr-${String(row.rowNumber)}`} className="doc-item" style={{ fontSize: '0.82rem', paddingBlock: '0.25rem' }}>
                  <span><strong>{row.name}</strong>{row.studentId.length > 0 ? ` (${row.studentId})` : ''}</span>
                  <span className={row.status === 'scored' ? 'text-safe' : 'text-warn'}>
                    {row.status === 'scored'
                      ? `${String(row.parsedScore ?? 0)} / ${String(stage6.gradeReportMaxScore)}`
                      : row.status === 'missing'
                        ? (isAr ? 'غائب / فارغ' : 'MISSING')
                        : (isAr ? `قيمة غير صالحة (${row.rawScoreText})` : `INVALID (${row.rawScoreText})`)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  if (activeTool === 'attendance-from-scan') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'اتجاه كشف التوقيع' : 'Sign-in sheet direction'}
            value={stage6.attendScanDirection}
            onChange={(val) => { onChange('attendScanDirection', val); }}
            options={[
              { value: 'ltr' as const, label: 'English (Right signature col)' },
              { value: 'rtl' as const, label: 'العربية (عمود التوقيع يساراً)' },
            ]}
          />
          <label className="field"><span>{isAr ? 'عدد الصفوف في كل صفحة' : 'Student rows per page'}</span><input type="number" min={5} max={40} className="text-input" value={stage6.attendScanRowsPerPage} onChange={(e) => { onChange('attendScanRowsPerPage', Math.min(40, Math.max(5, Number(e.target.value) || 24))); }} /></label>
        </div>
        <label className="field">
          <span>{isAr ? 'قائمة الطلاب المطابقة لترتيب الكشف (الاسم، الرقم)' : 'Class roster matching sheet order (Name,ID)'}</span>
          <textarea className="text-input" rows={5} value={stage6.attendScanRoster} onChange={(e) => { onChange('attendScanRoster', e.target.value); }} placeholder={'Name,ID\nAhmed,104201\nFatima,104202'} />
        </label>
      </div>
    );
  }

  if (activeTool === 'report-card-merge') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم المدرسة / الكلية' : 'School / institution name'}</span><input type="text" className="text-input" value={stage6.reportCardSchool} onChange={(e) => { onChange('reportCardSchool', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'الفصل الدراسي' : 'Academic term'}</span><input type="text" className="text-input" value={stage6.reportCardTerm} onChange={(e) => { onChange('reportCardTerm', e.target.value); }} placeholder="Term 1 — 2026" /></label>
          <SegmentedControl
            label={isAr ? 'لغة التقرير' : 'Report language'}
            value={stage6.reportCardLang}
            onChange={(val) => { onChange('reportCardLang', val); }}
            options={[
              { value: 'ar' as const, label: 'العربية (RTL)' },
              { value: 'en' as const, label: 'English (LTR)' },
            ]}
          />
          <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic font (.ttf / .otf)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <label className="field"><span>{isAr ? 'نص المقدمة (اختياري)' : 'Intro message (optional)'}</span><input type="text" className="text-input" value={stage6.reportCardIntro} onChange={(e) => { onChange('reportCardIntro', e.target.value); }} /></label>
        <label className="field">
          <span>{isAr ? 'بيانات الطلاب CSV (الاسم، الرقم، الدرجة، الملاحظة)' : 'Students CSV (Name,ID,Mark,Comment)'}</span>
          <textarea className="text-input" rows={6} value={stage6.reportCardCsv} onChange={(e) => { onChange('reportCardCsv', e.target.value); }} placeholder={'Name,ID,Mark,Comment\nAhmed,101,94% (A),Excellent participation\nFatima,102,86% (B+),Strong analytical skills'} />
        </label>
      </div>
    );
  }

  if (activeTool === 'ministry-plan-template') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'نوع النموذج التربوي' : 'Ministry form type'}
            value={stage6.ministryPlanKind}
            onChange={(val) => { onChange('ministryPlanKind', val); }}
            options={[
              { value: 'weekly-plan', label: isAr ? 'خطة أسبوعية' : 'Weekly plan' },
              { value: 'lesson-plan', label: isAr ? 'تحضير درس يومي' : 'Daily lesson plan' },
            ]}
          />
          <SegmentedControl
            label={isAr ? 'اللغة' : 'Language'}
            value={stage6.ministryPlanLang}
            onChange={(val) => { onChange('ministryPlanLang', val); }}
            options={[
              { value: 'ar' as const, label: 'العربية (RTL)' },
              { value: 'en' as const, label: 'English (LTR)' },
            ]}
          />
        </div>
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'المدرسة' : 'School'}</span><input type="text" className="text-input" value={stage6.ministrySchool} onChange={(e) => { onChange('ministrySchool', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'اسم المعلم' : 'Teacher name'}</span><input type="text" className="text-input" value={stage6.ministryTeacher} onChange={(e) => { onChange('ministryTeacher', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'المادة' : 'Subject'}</span><input type="text" className="text-input" value={stage6.ministrySubject} onChange={(e) => { onChange('ministrySubject', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'الصف' : 'Grade'}</span><input type="text" className="text-input" value={stage6.ministryGrade} onChange={(e) => { onChange('ministryGrade', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'الوحدة / الأسبوع' : 'Unit / week'}</span><input type="text" className="text-input" value={stage6.ministryUnitOrWeek} onChange={(e) => { onChange('ministryUnitOrWeek', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic font (.ttf / .otf)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
        </div>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={() => {
            onChange('ministryRows', [
              ...stage6.ministryRows,
              { id: `mp-${String(Date.now())}`, dayOrPhase: isAr ? 'حصة جديدة' : 'New row', topic: '', objectives: '', activities: '', assessment: '' },
            ]);
          }}>+ {isAr ? 'إضافة صف للجدول' : 'Add table row'}</button>
        </div>
        <ul className="doc-list">
          {stage6.ministryRows.map((row, idx) => (
            <li key={row.id} className="doc-item" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              <input type="text" className="text-input" style={{ inlineSize: '110px' }} value={row.dayOrPhase} placeholder={isAr ? 'اليوم/المرحلة' : 'Day/Phase'} onChange={(e) => { onChange('ministryRows', stage6.ministryRows.map((r, i) => (i === idx ? { ...r, dayOrPhase: e.target.value } : r))); }} />
              <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '120px' }} value={row.topic} placeholder={isAr ? 'الموضوع' : 'Topic'} onChange={(e) => { onChange('ministryRows', stage6.ministryRows.map((r, i) => (i === idx ? { ...r, topic: e.target.value } : r))); }} />
              <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '140px' }} value={row.objectives} placeholder={isAr ? 'الأهداف' : 'Objectives'} onChange={(e) => { onChange('ministryRows', stage6.ministryRows.map((r, i) => (i === idx ? { ...r, objectives: e.target.value } : r))); }} />
              <input type="text" className="text-input" style={{ flex: 1, minInlineSize: '140px' }} value={row.activities} placeholder={isAr ? 'الأنشطة' : 'Activities'} onChange={(e) => { onChange('ministryRows', stage6.ministryRows.map((r, i) => (i === idx ? { ...r, activities: e.target.value } : r))); }} />
              <input type="text" className="text-input" style={{ inlineSize: '120px' }} value={row.assessment} placeholder={isAr ? 'التقويم' : 'Assessment'} onChange={(e) => { onChange('ministryRows', stage6.ministryRows.map((r, i) => (i === idx ? { ...r, assessment: e.target.value } : r))); }} />
              <button type="button" className="icon-btn" onClick={() => { onChange('ministryRows', stage6.ministryRows.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          ))}
        </ul>
        <label className="field"><span>{isAr ? 'الواجب المنزلي / ملاحظات إضافية' : 'Homework / notes'}</span><input type="text" className="text-input" value={stage6.ministryHomework} onChange={(e) => { onChange('ministryHomework', e.target.value); }} /></label>
      </div>
    );
  }

  return (
    <div className="tool-panel">
      <p className="field-hint">
        {isAr
          ? 'ضع ورقة بيضاء فارغة بين أوراق كل طالب أثناء المسح الضوئي، وستقوم الأداة بفصل كل طالب في ملف PDF مستقل داخل ZIP.'
          : 'Insert a blank separator sheet between each student during scanning — this tool cuts the stack into one PDF per student inside a ZIP.'}
      </p>
      <label className="checkbox-label">
        <input type="checkbox" checked={stage6.splitDropSeparators} onChange={(e) => { onChange('splitDropSeparators', e.target.checked); }} />
        <span>{isAr ? 'حذف الأوراق الفارغة الفاصلة من ملفات الطلاب الناتجة' : 'Drop blank separator sheets from exported student PDFs'}</span>
      </label>
    </div>
  );
}
