export type LocaleCode = 'ar' | 'en';

export interface DomainLocaleBundle {
  readonly ux: {
    readonly stepAddFile: string;
    readonly stepAdjustRun: string;
    readonly stepSaveResult: string;
    readonly originalStaysSafe: string;
    readonly moreToolsForTask: string;
    readonly loadExample: string;
    readonly clearFields: string;
    readonly nextBestStep: string;
    readonly plainLanguageToggle: string;
  };
  readonly prepress: {
    readonly missingGlyphsTitle: string;
    readonly whiteOverprintTitle: string;
    readonly dielineAuditTitle: string;
    readonly complianceRemediateBtn: string;
    readonly dualPdfLogoMeasureBtn: string;
    readonly physicalSignOffTitle: string;
  };
  readonly academic: {
    readonly vivaBriefTitle: string;
    readonly labReportAuditTitle: string;
    readonly moderationSampleTitle: string;
    readonly assessmentLoadTitle: string;
    readonly courseReaderTraceTitle: string;
    readonly revisedSubmissionsTitle: string;
  };
}

export const DOMAIN_LOCALES: Readonly<Record<LocaleCode, DomainLocaleBundle>> = {
  en: {
    ux: {
      stepAddFile: 'Add file',
      stepAdjustRun: 'Adjust & run',
      stepSaveResult: 'Save result',
      originalStaysSafe: 'Your original file is never modified — this creates a new copy.',
      moreToolsForTask: 'More tools for this task',
      loadExample: 'Load example',
      clearFields: 'Clear',
      nextBestStep: 'Next best step',
      plainLanguageToggle: 'Plain language mode (swap PDF jargon for clear terms)',
    },
    prepress: {
      missingGlyphsTitle: 'Map Missing Glyphs (/ToUnicode vs Printed)',
      whiteOverprintTitle: 'Inspect White Overprint & Plate Context',
      dielineAuditTitle: 'Audit Dieline Cutting Paths',
      complianceRemediateBtn: 'Export Remediated Compliant Copy',
      dualPdfLogoMeasureBtn: 'Measure Dual-PDF Vector Paths',
      physicalSignOffTitle: 'Record Physical Print Sign-Off Folder',
    },
    academic: {
      vivaBriefTitle: 'Build a Viva Brief (Examiner + Candidate)',
      labReportAuditTitle: 'Audit a Lab Report (Units, Uncertainty, Calibration)',
      moderationSampleTitle: 'Draw Repeatable Blind Moderation Sample',
      assessmentLoadTitle: 'Check Cohort Assessment Load & Deadline Clusters',
      courseReaderTraceTitle: 'Trace Course Reader Permissions & Expiry',
      revisedSubmissionsTitle: 'Track Revised Submissions',
    },
  },
  ar: {
    ux: {
      stepAddFile: 'أضف الملف',
      stepAdjustRun: 'اضبط ونفّذ',
      stepSaveResult: 'احفظ النتيجة',
      originalStaysSafe: 'ملفك الأصلي يبقى آمناً دون تعديل — هذه الأداة تنشئ نسخة جديدة.',
      moreToolsForTask: 'أدوات إضافية لهذه المهمة',
      loadExample: 'تعبئة بمثال',
      clearFields: 'مسح',
      nextBestStep: 'الخطوة التالية',
      plainLanguageToggle: 'لغة مبسّطة بدون مصطلحات تقنية في الوضع السهل',
    },
    prepress: {
      missingGlyphsTitle: 'خريطة الحروف المفقودة (/ToUnicode مقابل الطباعة)',
      whiteOverprintTitle: 'فحص العناصر البيضاء بالطباعة الفوقية وسياق الألواح',
      dielineAuditTitle: 'تدقيق مسارات القص Dieline',
      complianceRemediateBtn: 'تصدير نسخة مطابقة للمعيار',
      dualPdfLogoMeasureBtn: 'قياس مسارات الشعار من ملفي PDF',
      physicalSignOffTitle: 'توثيق الاعتماد الورقي الفعلي',
    },
    academic: {
      vivaBriefTitle: 'إعداد ملف المناقشة الشفهية (ممتحن + طالب)',
      labReportAuditTitle: 'تدقيق تقرير المختبر (الوحدات واللايقين والمعايرة)',
      moderationSampleTitle: 'سحب عينة معايرة مجهولة قابلة للتكرار',
      assessmentLoadTitle: 'فحص عبء التقييم وتكدّس المواعيد للدفعة',
      courseReaderTraceTitle: 'تتبع أذونات القراءة وتواريخ الانتهاء',
      revisedSubmissionsTitle: 'متابعة التسليمات المعدّلة',
    },
  },
};

export function getDomainLocale(locale: LocaleCode): DomainLocaleBundle {
  return DOMAIN_LOCALES[locale];
}

export function verifyDomainLocaleKeyParity(): { readonly valid: boolean; readonly missingKeys: readonly string[] } {
  const missingKeys: string[] = [];
  const sections = ['ux', 'prepress', 'academic'] as const;
  for (const sec of sections) {
    const enKeys = Object.keys(DOMAIN_LOCALES.en[sec]);
    const arKeys = Object.keys(DOMAIN_LOCALES.ar[sec]);
    for (const k of enKeys) {
      if (!arKeys.includes(k)) missingKeys.push(`ar.${sec}.${k}`);
    }
    for (const k of arKeys) {
      if (!enKeys.includes(k)) missingKeys.push(`en.${sec}.${k}`);
    }
  }
  return { valid: missingKeys.length === 0, missingKeys };
}
