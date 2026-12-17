import { useState, type ChangeEvent } from 'react';
import type { FormFillOverlayItem } from '@core/types.everyday';
import { restoreNamesToAnonymousMarksCsv } from '@core/engines/teacher/teacherExpansionEngine';
import type { GradeMarkItem, PracticePaperKind, RubricRowInput } from '@core/types.teacher';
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
}

export interface TeacherToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly stage6: Stage6OptionsState;
  readonly onChange: <K extends keyof Stage6OptionsState>(key: K, value: Stage6OptionsState[K]) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly activeDocKey: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
}

export function TeacherToolPanels({
  activeTool,
  stage6,
  onChange,
  arabicFontName,
  onSelectArabicFont,
  activeDocKey,
  loadActivePdfBuffer,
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
              { value: 'arabic-handwriting' as PracticePaperKind, label: isAr ? 'خط عربي مسطّر ومنقط' : 'Arabic Handwriting' },
              { value: 'squared-math' as PracticePaperKind, label: isAr ? 'رياضيات مربّع (5 مم)' : 'Squared Maths (5 mm)' },
              { value: 'millimeter-graph' as PracticePaperKind, label: isAr ? 'ورق بياني مليمتري' : 'Millimeter Graph' },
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
          <label className="field"><span>{isAr ? 'خط عربي لأحرف التدريب المنقّطة (اختياري)' : 'Arabic Font for Traceable Letters (Optional)'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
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
