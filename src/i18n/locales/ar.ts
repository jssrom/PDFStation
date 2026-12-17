import type { TranslationDictionary } from '../types';

export const arDictionary: TranslationDictionary = {
  app: {
    title: 'PDFToolbox-WASM',
    subtitle: 'معالجة ملفات PDF محلياً بنسبة 100% داخل متصفحك دون رفع أي ملف',
    privacyBadge: 'محلي 100% • صفر طلبات شبكة',
    offlineReady: 'جاهز للعمل دون اتصال',
    offlineActive: 'وضع الطيران نشط — يعمل محلياً',
    switchLanguage: 'English',
    toggleTheme: 'تبديل المظهر',
    dropHint: 'اسحب ملفات PDF أو الصور هنا، أو اضغط للاختيار (لا يُرفع أي ملف للإنترنت)',
    pagesLabel: 'صفحة',
    readyResultTitle: 'اكتملت المعالجة محلياً',
  },
  tools: {
    merge: 'دمج الملفات',
    split: 'تقسيم واستخراج',
    organize: 'تنظيم وتدوير',
    compress: 'ضغط حقيقي',
    flatten: 'قفل التعديل وحذف الأكواد المخفية',
    metadata: 'مسح وتعديل خصائص الملف',
    imagesToPdf: 'صور إلى PDF',
    pdfToImages: 'PDF إلى صور',
  },
  warnings: {
    digitalSignatureTitle: 'تنبيه: الملف يحتوي على توقيع رقمي',
    digitalSignatureBody:
      'تعديل هذا المستند سيؤدي إلى إبطال التوقيع الرقمي في النسخة الناتجة. لن يتم المساس بالملف الأصلي.',
    embeddedScriptsTitle: 'تحذير أمني: سكريبتات مضمّنة',
    embeddedScriptsBody:
      'تم رصد أوامر برمجية داخل الملف (/JS أو /OpenAction). يُنصح باستخدام أداة التسطيح والتعقيم.',
    encryptedTitle: 'ملف مشفّر',
    encryptedBody: 'هذا المستند محمي بكلمة مرور ولا يمكن تعديل بنيته قبل فك القفل.',
    corruptedTitle: 'تلف جزئي في بنية الملف',
    corruptedBody: 'بعض كائنات PDF غير قياسية؛ قد تختلف النتيجة بعد إعادة البناء.',
  },
  compression: {
    webPreset: 'ويب (96 DPI) — أصغر حجم',
    balancedPreset: 'متوازن (150 DPI) — موصى به',
    printPreset: 'طباعة (300 DPI) — أعلى دقة',
    noSavingsNotice: 'لم يحقق الضغط توفيراً حقيقياً في الحجم، تم الاحتفاظ بالملف الأصلي تلقائياً.',
    savedPrefix: 'تم توفير',
  },
  actions: {
    selectFiles: 'اختر ملفات',
    process: 'بدء المعالجة',
    cancel: 'إلغاء',
    download: 'تنزيل الملف',
    clearAll: 'مسح مساحة العمل',
    wipeMetadataForPrivacy: 'مسح الكل للخصوصية',
  },
  errors: {
    invalidPageRange: 'صيغة نطاق الصفحات غير صالحة. مثال صحيح: 1-3, 7, 10-end',
    memoryLimitExceeded: 'حجم الملف يتجاوز الذاكرة المتاحة على هذا الجهاز.',
    wasmLoadFailed: 'تعذر تحميل وحدة المعالجة المتقدمة (WASM). تأكد من تحديث المتصفح.',
    unknownError: 'حدث خطأ غير متوقع أثناء المعالجة المحلية.',
  },
};
