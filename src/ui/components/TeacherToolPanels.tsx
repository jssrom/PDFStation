import { useState, type ChangeEvent } from 'react';
import type { FormFillOverlayItem } from '@core/types.everyday';
import type { GradeMarkItem } from '@core/types.stage6';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { InteractivePageCanvas } from './InteractivePageCanvas';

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
            <label className="field"><span>{isAr ? 'نص الملاحظة السريعة' : 'Quick Comment'}</span><input type="text" className="text-input" value={gradeQuickComment} onChange={(e) => { setGradeQuickComment(e.target.value); }} placeholder={isAr ? 'أحسنت! خطوات واضحة' : 'Great work!'} /></label>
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
      </div>
    );
  }

  if (activeTool === 'accessible-handout') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'وضع التكبير وإمكانية الوصول' : 'Accessible Large-Print Mode'}</span>
          <select className="select-input" value={stage6.accessibleMode} onChange={(e) => { onChange('accessibleMode', e.target.value as 'a3-large-print' | 'zoom-150'); }}>
            <option value="a3-large-print">{isAr ? 'تكبير على ورق A3 للطباعة الكبيرة' : 'Scale to A3 Large Print'}</option>
            <option value="zoom-150">{isAr ? 'تكبير 150% لجميع الصفحات' : 'Zoom All Pages to 150%'}</option>
          </select>
        </label>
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
