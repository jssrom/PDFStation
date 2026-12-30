import { getToolEntry } from '@core/registry/toolRegistry';
import { resolveToolCardStatus } from '@core/utils/workspaceUxUtils';
import { useState } from 'react';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { Icon, type IconName } from './Icon';

interface IntentCardSpec {
  readonly tool: ActiveWorkspaceTool;
  readonly icon: IconName;
  readonly titleAr: string;
  readonly descAr: string;
  readonly titleEn: string;
  readonly descEn: string;
}

const INTENT_CARDS: readonly IntentCardSpec[] = [
  { tool: 'merge', icon: 'merge', titleAr: 'دمج الملفات', descAr: 'اجمع عدة ملفات في مستند واحد', titleEn: 'Merge PDFs', descEn: 'Combine documents in order' },
  { tool: 'compress', icon: 'compress', titleAr: 'ضغط الملف', descAr: 'قلّل حجم المستند', titleEn: 'Compress', descEn: 'Reduce PDF size' },
  { tool: 'split', icon: 'split', titleAr: 'تقسيم الملف', descAr: 'استخرج صفحات أو قسّم المستند', titleEn: 'Split PDF', descEn: 'Split by range or interval' },
  { tool: 'sign-handwritten', icon: 'pen', titleAr: 'توقيع مستند', descAr: 'ارسم توقيعك أو أضفه كصورة', titleEn: 'Sign a PDF', descEn: 'Draw or import your signature' },
  { tool: 'pdf-to-word', icon: 'form', titleAr: 'تحويل إلى Word', descAr: 'عدّل النص في برنامج Word', titleEn: 'PDF to Word', descEn: 'Edit the text in Word' },
  { tool: 'check-redaction', icon: 'shield', titleAr: 'فحص الطمس', descAr: 'هل ما زال النص تحت المربعات السوداء؟', titleEn: 'Check Redaction', descEn: 'Is the text still there under the black boxes?' },
  { tool: 'organize', icon: 'layout-grid', titleAr: 'ترتيب الصفحات', descAr: 'أعد ترتيب الصفحات أو تدويرها', titleEn: 'Organize pages', descEn: 'Reorder or rotate pages' },
  { tool: 'pdf-to-images', icon: 'photo', titleAr: 'تحويل إلى صور', descAr: 'احفظ كل صفحة كصورة', titleEn: 'PDF to images', descEn: 'Export pages as images' },
];

/** The Arabic start page leads with this tool. In English, where the redaction check leads, it takes that card's place. */
const ARABIC_CARD: IntentCardSpec = { tool: 'fix-arabic-direction', icon: 'from-right', titleAr: 'إصلاح العربية', descAr: 'الاتجاه والحروف والخط والأرقام والإملاء', titleEn: 'Fix Arabic', descEn: 'Direction, letters, fonts, numbers and spelling' };
const ENGLISH_CARDS = INTENT_CARDS.map((card) => (card.tool === 'check-redaction' ? ARABIC_CARD : card));

const COLLECTIONS = [
  INTENT_CARDS,
  [
    {"tool": "nup-handout", "icon": "slides", "titleAr": "طباعة الشرائح", "descAr": "شرائح مع مساحة للملاحظات", "titleEn": "Print slides", "descEn": "Leave room for notes"},
    {"tool": "highlights-to-notes", "icon": "pen", "titleAr": "ملخص التظليل", "descAr": "اجمع المقاطع المظللة", "titleEn": "Collect highlights", "descEn": "Turn selections into notes"},
    {"tool": "bayan-arabic-studio", "icon": "form", "titleAr": "بيان للنص العربي", "descAr": "راجع ترتيب النص المنسوخ", "titleEn": "Arabic text studio", "descEn": "Review copied Arabic text"},
    {"tool": "past-paper-selftest", "icon": "eye", "titleAr": "اختبار ذاتي", "descAr": "أخفِ الإجابات قبل المراجعة", "titleEn": "Practice test", "descEn": "Hide the answers on a copy"},
    {"tool": "cheat-sheet-builder", "icon": "file", "titleAr": "ورقة القوانين", "descAr": "جمّع مقتطفات للمراجعة", "titleEn": "Formula sheet", "descEn": "Collect equations on one page"},
    {"tool": "thesis-wizard", "icon": "stamp", "titleAr": "تجهيز الرسالة", "descAr": "غلاف وترقيم وفهرس", "titleEn": "Prepare a thesis", "descEn": "Cover, numbering and contents"},
    {"tool": "bibtex-references", "icon": "sliders", "titleAr": "ترتيب المراجع", "descAr": "نسّق قائمة المراجع وراجعها", "titleEn": "Format references", "descEn": "Tidy and check your sources"},
    {"tool": "lms-submission-check", "icon": "check", "titleAr": "فحص التسليم", "descAr": "راجع الملف قبل رفعه", "titleEn": "Check submission", "descEn": "Verify the file before upload"},
  ],
  [
    {"tool": "exam-builder", "icon": "form", "titleAr": "إعداد اختبار", "descAr": "جهّز نسخًا لطلابك", "titleEn": "Build an exam", "descEn": "Prepare alternative versions"},
    {"tool": "bubble-answer-sheet", "icon": "file", "titleAr": "ورقة إجابة", "descAr": "أنشئ نموذجًا قابلًا للتصحيح", "titleEn": "Answer sheet", "descEn": "Print a bubble form"},
    {"tool": "tap-to-grade", "icon": "pen", "titleAr": "تصحيح باللمس", "descAr": "أضف الدرجات على الورقة", "titleEn": "Mark papers", "descEn": "Tap to assign points"},
    {"tool": "anonymous-marking", "icon": "shield", "titleAr": "تصحيح مجهول", "descAr": "استخدم رموزًا بدل الأسماء", "titleEn": "Blind marking", "descEn": "Use codes for student names"},
    {"tool": "signin-sheet-generator", "icon": "receipt", "titleAr": "كشف الحضور", "descAr": "صمّم جدولًا للتوقيعات", "titleEn": "Attendance", "descEn": "Prepare a sign-in sheet"},
    {"tool": "class-list-personalize", "icon": "add-page", "titleAr": "نسخة لكل طالب", "descAr": "اسم كل طالب على ورقته", "titleEn": "A copy for each student", "descEn": "Each name on its own paper"},
    {"tool": "split-submissions", "icon": "split", "titleAr": "فصل أوراق الطلاب", "descAr": "ملف واحد ممسوح إلى ملف لكل طالب", "titleEn": "Split scanned papers", "descEn": "One scan into a file per student"},
    {"tool": "exam-room-labels", "icon": "id-card", "titleAr": "مقاعد الاختبار", "descAr": "خطّط القاعة وبطاقات الطلاب", "titleEn": "Seat plans", "descEn": "Arrange desks and labels"},
  ],
] as const satisfies readonly (readonly IntentCardSpec[])[];

export interface IntentHomeProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSelectTool: (tool: ActiveWorkspaceTool) => void;
  readonly activeIsRunning?: boolean;
  readonly activeNeedsInput?: boolean;
  readonly totalToolsCount: number;
  readonly pinnedTools?: readonly ActiveWorkspaceTool[];
  readonly recentTools?: readonly ActiveWorkspaceTool[];
  readonly onSwitchToAdvanced: () => void;
}

export function IntentHome({ activeTool, totalToolsCount, pinnedTools = [], recentTools = [], onSelectTool, onSwitchToAdvanced, activeIsRunning = false, activeNeedsInput = false }: IntentHomeProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [collection, setCollection] = useState(0);
  const labels = isAr ? ['يومية', 'الدراسة', 'التدريس', 'أدواتي'] : ['Everyday', 'Study', 'Teach', 'My Tools'];

  const myToolsCards: readonly IntentCardSpec[] = (() => {
    const mergedIds = Array.from(new Set<ActiveWorkspaceTool>([...pinnedTools, ...recentTools.slice(0, 3)])).slice(0, 8);
    return mergedIds.map((id) => {
      const entry = getToolEntry(id);
      return {
        tool: id,
        icon: 'sparkles',
        titleAr: entry.nameAr,
        descAr: entry.purposeAr,
        titleEn: entry.nameEn,
        descEn: entry.purposeEn,
      };
    });
  })();

  return (
    <section className="intent-home" aria-label={isAr ? 'أدوات سريعة' : 'Quick tools'}>
      <div className="intent-header">
        <div>
          <h2 className="intent-title">{isAr ? 'أدوات سريعة' : 'Quick tools'}</h2>
        </div>
        <button type="button" className="btn btn--sm" onClick={onSwitchToAdvanced}>
          <Icon name="sliders" size={16} />
          <span>{dict.app.allToolsMode} <b>{String(totalToolsCount)}</b></span>
        </button>
      </div>

      <div className="collection-tabs" role="group" aria-label={isAr ? 'مجموعة الأدوات' : 'Tool collection'}>
        {labels.map((label, index) => (
          <button type="button" key={index} aria-pressed={collection === index} onClick={() => { setCollection(index); }}>{label}</button>
        ))}
      </div>
      <div className="intent-grid">
        {(collection === 3 ? (myToolsCards.length > 0 ? myToolsCards : INTENT_CARDS.slice(0, 4)) : collection === 0 && !isAr ? ENGLISH_CARDS : (COLLECTIONS[collection] ?? INTENT_CARDS)).map((card) => {
          const st = resolveToolCardStatus(activeTool === card.tool, activeIsRunning, activeNeedsInput);
          return (
          <button
            key={card.tool}
            type="button"
            data-task={card.tool}
            title={isAr ? card.descAr : card.descEn}
            className={activeTool === card.tool ? 'intent-card intent-card--active' : 'intent-card'}
            onClick={() => { onSelectTool(card.tool); }}
          >
            <span className="intent-icon-badge">
              <Icon name={card.icon} size={22} />
            </span>
            <svg aria-hidden="true" className="studio-arrow" width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14 14 4M5 4h9v9"/></svg>
            <strong className="intent-card-title">{isAr ? card.titleAr : card.titleEn}</strong>
            {activeTool === card.tool && (activeIsRunning || activeNeedsInput) && <span className={`tool-status-chip tool-status-chip--${st.status}`}>{isAr ? st.labelAr : st.labelEn}</span>}
          </button>
          );
        })}
      </div>
    </section>
  );
}
