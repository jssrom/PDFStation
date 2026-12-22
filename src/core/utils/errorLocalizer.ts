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
  const lowerRaw = rawMsg.toLowerCase();

  if (code === 'INVALID_PAGE_RANGE') {
    return isAr
      ? 'نطاق الصفحات غير صالح. تأكد من أن الأرقام ضمن عدد صفحات الملف (مثال: 1-3، 5، 8-آخر).'
      : `Invalid page range (${rawMsg}). Make sure numbers are within the document page count (e.g. 1-3, 5, 8-end).`;
  }
  if (code === 'EMPTY_PAGE_SELECTION') {
    if (lowerRaw.includes('0 matches') || lowerRaw.includes('no matching text')) {
      return isAr
        ? 'لم يُعثر على أي مطابقة في طبقة النص. تحقق من الإملاء، أو شغّل أداة «التعرّف الضوئي (OCR)» أولاً إذا كان الملف مصوّراً أو طبقة النص فيه متقطعة.'
        : '0 matches found for your search term(s). Check spelling or run Offline OCR first if this PDF is scanned or has a fragmented text layer.';
    }
    return isAr
      ? 'لا توجد صفحات أو عناصر محددة للمعالجة بعد. أضف ملفاً أو حدد صفحة واحدة على الأقل ثم أعد المحاولة.'
      : `Nothing selected to process (${rawMsg}). Add at least one item or page and try again.`;
  }
  if (code === 'ENCRYPTED_PDF_REQUIRES_PASSWORD') {
    return isAr
      ? 'هذا الملف محمي بكلمة مرور أو أن كلمة المرور غير صحيحة. افتح أداة «إزالة كلمة المرور» وأدخل كلمة المرور الصحيحة أولاً.'
      : 'This PDF is password-protected or the password is incorrect. Use Unlock PDF with the correct password first.';
  }
  if (code === 'MEMORY_LIMIT_EXCEEDED') {
    return isAr
      ? 'حجم الملف يتجاوز مساحة الذاكرة المتاحة على جهازك. جرّب تقسيم الملف أولاً أو إغلاق التبويبات الأخرى.'
      : 'File size exceeds available device memory. Try splitting the PDF first or closing other tabs.';
  }
  if (code === 'ARABIC_FONT_REQUIRED') {
    return isAr
      ? 'تم رصد نص عربي ولكن لم يتوفر خط عربي صالح. أرفق ملف خط عربي (.ttf / .otf) حتى يظهر النص العربي بشكل سليم دون تغيير خطوط ملفك الأصلي.'
      : 'Arabic text was detected, but no Arabic TTF/OTF font was available. Attach an Arabic font file in the tool options so Arabic letters render cleanly.';
  }
  if (code === 'OCR_MODELS_NOT_INSTALLED') {
    return isAr
      ? 'حزمة لغة التعرّف الضوئي (OCR) غير محفوظة على جهازك بعد. فعّل خيار «تنزيل حزمة اللغة لمرة واحدة (حتى 20.9 MB)» أعلاه لحفظها والعمل لاحقاً بدون إنترنت.'
      : 'Offline OCR language pack is not cached on this device yet. Enable the one-time download option (up to 20.9 MB from jsDelivr, Wi-Fi recommended) above to save it locally.';
  }
  if (code === 'NETWORK_UNAVAILABLE') {
    return isAr
      ? 'لا يوجد اتصال بالإنترنت. ملفك سليم، لكن هذه الخطوة تحتاج إلى تنزيل حزمة اللغة مرة واحدة. اتصل بالإنترنت ثم أعد المحاولة، وبعدها تعمل دون إنترنت.'
      : 'No internet connection. Your file is fine, but this step needs to download the language pack once. Connect and try again; after that it works offline.';
  }
  if (code === 'CORRUPTED_PDF_STRUCTURE') {
    return isAr
      ? 'هذا الملف تالف أو لم يكتمل تنزيله، ولا يمكن قراءة صفحاته. نزّله مرة أخرى من مصدره، أو جرّب أداة «إصلاح ملف PDF تالف».'
      : 'This file is damaged or was not fully downloaded, so its pages can’t be read. Download it again from where you got it, or try Repair PDF.';
  }
  if (code === 'WASM_MODULE_LOAD_FAILED') {
    return isAr
      ? 'تعذر تشغيل محرك المعالجة المحلي. تأكد من تحديث المتصفح أو أعد تحميل الصفحة ثم حاول مجدداً.'
      : `Local processing engine failed to start (${rawMsg}). Refresh the page or update your browser.`;
  }
  if (code === 'ALREADY_UNLOCKED') {
    return isAr
      ? 'هذا الملف غير محمي بكلمة مرور ومفتوح بالفعل — لا حاجة لإزالة الحماية.'
      : 'This PDF is already unlocked and unencrypted — no password removal is needed.';
  }
  if (code === 'ZIP_LIMIT_EXCEEDED') {
    return isAr
      ? 'تجاوز الأرشيف حدود الأمان المسموحة للحجم أو عدد الملفات.'
      : `Archive exceeded safe extraction limits (${rawMsg}).`;
  }
  if (code === 'JOB_CANCELLED') {
    return isAr ? 'تم إلغاء العملية بناءً على طلبك.' : 'Operation was cancelled.';
  }
  // A tool's code file could not be loaded (Chrome / Safari / Firefox wording): usually the device
  // went offline before the app finished saving itself for offline use.
  if (/dynamically imported module|Importing a module script failed|Failed to load module script|ChunkLoadError/i.test(rawMsg)) {
    return isAr
      ? 'لم يكتمل تنزيل هذه الأداة للعمل بدون إنترنت بعد. اتصل بالإنترنت مرة واحدة وانتظر قليلاً، ثم أعد المحاولة.'
      : 'This tool has not finished downloading for offline use yet. Connect to the internet once, wait a moment, then try again.';
  }
  if (!isAr && rawMsg.length > 0) {
    return rawMsg;
  }
  return isAr
    ? 'تعذّر إكمال المعالجة المحلية لهذا الملف. تحقّق من سلامة الملف أو جرّب أداة «إصلاح ملف PDF تالف».'
    : 'An unexpected error occurred during local processing. Please try again.';
}

const KNOWN_CODES: ReadonlySet<string> = new Set<PdfToolboxErrorCode>([
  'UNSUPPORTED_FILE_TYPE', 'ENCRYPTED_PDF_REQUIRES_PASSWORD', 'CORRUPTED_PDF_STRUCTURE', 'INVALID_PAGE_RANGE',
  'EMPTY_PAGE_SELECTION', 'MEMORY_LIMIT_EXCEEDED', 'OPFS_NOT_AVAILABLE', 'WASM_MODULE_LOAD_FAILED',
  'OCR_MODELS_NOT_INSTALLED', 'ARABIC_FONT_REQUIRED', 'ALREADY_UNLOCKED', 'ZIP_LIMIT_EXCEEDED',
  'JOB_CANCELLED', 'NO_TEXT_LAYER', 'NETWORK_UNAVAILABLE', 'UNKNOWN_PROCESSING_ERROR',
]);

/** The error's type, when the worker or an engine gave one (used to pick a fix button). */
export function toolboxErrorCodeOf(err: unknown): PdfToolboxErrorCode | null {
  if (typeof err !== 'object' || err === null) return null;
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' && KNOWN_CODES.has(code) ? (code as PdfToolboxErrorCode) : null;
}
