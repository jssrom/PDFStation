# Privacy Policy — PDF Studio (`PDFToolbox-WASM`)

**Effective Date:** December 18, 2026  
**Summary:** **Data Not Collected.** PDF Studio processes all PDFs, images, Office files, signatures, grades, and rosters **100% locally on your device** inside WebAssembly and browser Web Workers.

## 1. Zero Document Uploads
- Your files are **never uploaded** to any server owned by us or any third party.
- There are **no user accounts, no analytics trackers, no ads, and no telemetry SDKs**.
- Optional session recovery and saved preferences (such as theme, language, pinned tools, or local Question Bank) are stored strictly in your own device storage (`localStorage` / OPFS) and can be wiped instantly using **Panic Clear**.

## 2. Optional One-Time OCR Language Download
- By default, PDF Studio makes **0 external network requests**.
- If you explicitly opt in to **OCR (Searchable PDF / Photo to Text)**, the app downloads the requested Tesseract language pack once and caches it locally on your device so subsequent OCR runs work offline. Your images and PDFs are still never uploaded.

## 3. Private Problem Reports
- If you click **Report Problem**, the link opens a GitHub issue draft containing only the app version, active tool name, browser user agent, and sanitized error message (filenames are automatically redacted). You review and choose whether to submit it.

---

# سياسة الخصوصية — استوديو PDF (`PDFToolbox-WASM`)

**ملخص السياسة:** **لا يتم جمع أي بيانات.** تتم جميع عمليات معالجة ملفات PDF والصور وملفات Office والتوقيعات والدرجات **محلياً بنسبة 100% داخل جهازك** عبر WebAssembly دون رفع أي ملف لأي خادم.

- **دون رفع للملفات:** لا تغادر ملفاتك جهازك أبداً، ولا توجد حسابات أو أدوات تتبع أو إعلانات.
- **تحميل حزمة OCR الاختياري:** يتم فقط عند موافقتك الصريحة لمرة واحدة لتشغيل التعرّف الضوئي محلياً وحفظه للعمل دون اتصال، دون إرسال أي صورة أو مستند.
- **زر المسح الفوري (Panic Clear):** يحذف جميع الإعدادات والملفات المؤقتة المحفوظة محلياً على جهازك بضغطة واحدة.
