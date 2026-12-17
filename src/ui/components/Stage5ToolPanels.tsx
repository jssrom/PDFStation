import type { ChangeEvent } from 'react';
import type { BookmarkNodeInput, FrontMatterStyle } from '@core/types.campus';
import type { BrowserBatchAction } from '@core/types.stage5';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';

export interface Stage5OptionsState {
  // Browser Batch
  readonly batchAction: BrowserBatchAction;
  readonly batchNamePattern: string;
  // Collate Duplex
  readonly collateReverseBacks: boolean;
  // Group Project Merge
  readonly groupProjectTitle: string;
  readonly groupContinuousNumbers: boolean;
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
  readonly thesisIncludeToc: boolean;
  readonly thesisChapters: readonly BookmarkNodeInput[];
  readonly thesisFrontStyle: FrontMatterStyle;
  readonly thesisMainDigits: 'arabic-indic' | 'western';
}

export interface Stage5ToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly stage5: Stage5OptionsState;
  readonly onChange: <K extends keyof Stage5OptionsState>(key: K, value: Stage5OptionsState[K]) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly totalDocsCount: number;
}

export function Stage5ToolPanels({
  activeTool,
  stage5,
  onChange,
  arabicFontName,
  onSelectArabicFont,
  totalDocsCount,
}: Stage5ToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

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
      </div>
    );
  }

  if (activeTool === 'lms-submission-check') {
    return (
      <div className="tool-panel">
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
      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        <button type="button" className="btn btn--sm" onClick={exportThesisTemplateJson}>
          ⬇ {isAr ? 'تصدير قالب الجامعة (JSON)' : 'Export University Template (JSON)'}
        </button>
        <label className="btn btn--sm">
          <span>⬆ {isAr ? 'استيراد قالب (JSON)' : 'Import Template (JSON)'}</span>
          <input type="file" accept="application/json,.json" onChange={importThesisTemplateJson} style={{ display: 'none' }} />
        </label>
      </div>

      <div className="form-grid">
        <label className="field"><span>{isAr ? 'الاتجاه' : 'Direction'}</span><select className="select-input" value={stage5.thesisDirection} onChange={(e) => { onChange('thesisDirection', e.target.value as 'rtl' | 'ltr'); }}><option value="ltr">English (LTR)</option><option value="rtl">العربية (RTL)</option></select></label>
        <label className="field"><span>{isAr ? 'قالب الغلاف' : 'Cover Template'}</span><select className="select-input" value={stage5.thesisTemplate} onChange={(e) => { onChange('thesisTemplate', e.target.value as 'classic' | 'modern' | 'calligraphic'); }}><option value="classic">{isAr ? 'كلاسيكي' : 'Classic'}</option><option value="modern">{isAr ? 'عصري' : 'Modern'}</option><option value="calligraphic">{isAr ? 'زخرفي' : 'Calligraphic'}</option></select></label>
        <label className="field"><span>{isAr ? 'اللون' : 'Accent'}</span><input type="color" className="text-input" value={stage5.thesisAccentColor} onChange={(e) => { onChange('thesisAccentColor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الجامعة' : 'University'}</span><input type="text" className="text-input" value={stage5.thesisUniversity} onChange={(e) => { onChange('thesisUniversity', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'القسم' : 'Department'}</span><input type="text" className="text-input" value={stage5.thesisDepartment} onChange={(e) => { onChange('thesisDepartment', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'عنوان الرسالة / المشروع' : 'Thesis / Project Title'}</span><input type="text" className="text-input" value={stage5.thesisTitle} onChange={(e) => { onChange('thesisTitle', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'اسم الطالب' : 'Student Name'}</span><input type="text" className="text-input" value={stage5.thesisStudentName} onChange={(e) => { onChange('thesisStudentName', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الرقم الجامعي' : 'Student ID'}</span><input type="text" className="text-input" value={stage5.thesisStudentId} onChange={(e) => { onChange('thesisStudentId', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'المشرف' : 'Supervisor'}</span><input type="text" className="text-input" value={stage5.thesisSupervisor} onChange={(e) => { onChange('thesisSupervisor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span><input type="file" accept=".ttf,.otf" onChange={handleFont} />{arabicFontName !== null && <small className="text-safe">✓ {arabicFontName}</small>}</label>
      </div>

      <label className="checkbox-label">
        <input type="checkbox" checked={stage5.thesisIncludeDeclaration} onChange={(e) => { onChange('thesisIncludeDeclaration', e.target.checked); }} />
        <span>{isAr ? 'إضافة صفحة إقرار الأمانة العلمية' : 'Include Declaration of Originality page'}</span>
      </label>
      {stage5.thesisIncludeDeclaration && (
        <textarea className="text-input" rows={2} value={stage5.thesisDeclarationText} onChange={(e) => { onChange('thesisDeclarationText', e.target.value); }} placeholder={isAr ? 'أقر بأن هذا العمل من إعدادي الشخصي...' : 'I hereby declare that this work is my own...'} />
      )}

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
    </div>
  );
}
