import type { PdfToolboxErrorCode } from '../types';

export function localizeToolboxError(
  err: unknown,
  locale: 'ar' | 'en',
): string {
  const isAr = locale === 'ar';
  const payload = err as { readonly code?: PdfToolboxErrorCode; readonly message?: string };
  const code = payload.code;
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof payload.message === 'string'
        ? payload.message
        : '';

  if (code === 'INVALID_PAGE_RANGE') {
    return isAr
      ? `نطاق الصفحات غير صالح (${rawMsg}). تأكد من أن الأرقام ضمن عدد صفحات الملف (مثال: 1-3، 5، 8-آخر).`
      : `Invalid page range (${rawMsg}). Make sure numbers are within the document page count (e.g. 1-3, 5, 8-end).`;
  }
  if (code === 'EMPTY_PAGE_SELECTION') {
    return isAr
      ? `لا توجد عناصر أو صفحات محددة للمعالجة (${rawMsg}). أضف عنصراً واحداً على الأقل ثم أعد المحاولة.`
      : `Nothing selected to process (${rawMsg}). Add at least one item or page and try again.`;
  }
  if (code === 'ENCRYPTED_PDF_REQUIRES_PASSWORD') {
    return isAr
      ? 'هذا الملف محمي بكلمة مرور أو أن كلمة المرور غير صحيحة. افتح أداة «فك قفل PDF» وأدخل كلمة المرور الصحيحة أولاً.'
      : 'This PDF is password-protected or the password is incorrect. Use Unlock PDF with the correct password first.';
  }
  if (code === 'MEMORY_LIMIT_EXCEEDED') {
    return isAr
      ? 'حجم الملف يتجاوز مساحة الذاكرة المتاحة على جهازك. جرّب تقسيم الملف أولاً أو إغلاق التبويبات الأخرى.'
      : 'File size exceeds available device memory. Try splitting the PDF first or closing other tabs.';
  }
  if (code === 'ARABIC_FONT_REQUIRED') {
    return isAr
      ? 'تم رصد نص عربي ولكن لم يتم إرفاق خط عربي (.ttf / .otf). أرفق خطاً عربياً في خيارات الأداة حتى لا تختفي الحروف العربية من ملف PDF الناتج.'
      : 'Arabic text was detected, but no Arabic TTF/OTF font was attached. Please select an Arabic font file in the tool options so Arabic letters are not omitted.';
  }
  if (code === 'OCR_MODELS_NOT_INSTALLED') {
    return isAr
      ? 'حزمة التعرّف الضوئي (OCR) غير محمّلة على جهازك بعد. فعّل خيار «تنزيل حزمة OCR لمرة واحدة (~12 MB)» أعلاه ليتم حفظها محلياً والعمل بدون إنترنت لاحقاً.'
      : 'Offline OCR language pack is not cached on this device yet. Enable the one-time "Download & cache OCR pack (~12 MB)" option above to save it locally for offline use.';
  }
  if (code === 'WASM_MODULE_LOAD_FAILED') {
    return isAr
      ? `تعذر تشغيل محرك المعالجة المحلي (${rawMsg}). تأكد من تحديث المتصفح أو إعادة تحميل الصفحة.`
      : `Local processing engine failed to start (${rawMsg}). Refresh the page or update your browser.`;
  }
  if (code === 'ALREADY_UNLOCKED') {
    return isAr
      ? 'هذا الملف غير محمي بكلمة مرور ومفتوح بالفعل — لا حاجة لإزالة الحماية.'
      : 'This PDF is already unlocked and unencrypted — no password removal is needed.';
  }
  if (code === 'ZIP_LIMIT_EXCEEDED') {
    return isAr
      ? `تجاوز الأرشيف حدود الأمان المسموحة للحجم أو عدد الملفات (${rawMsg}).`
      : `Archive exceeded safe extraction limits (${rawMsg}).`;
  }
  if (code === 'JOB_CANCELLED') {
    return isAr ? 'تم إلغاء العملية بناءً على طلبك.' : 'Operation was cancelled.';
  }
  if (rawMsg.length > 0) {
    return rawMsg;
  }
  return isAr
    ? 'حدث خطأ غير متوقع أثناء المعالجة المحلية. جرّب ملفاً آخر أو أعد تحميل الصفحة.'
    : 'An unexpected error occurred during local processing. Please try again.';
}
