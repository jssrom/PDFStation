# Privacy Policy — PDF Station (`PDFStation`)

**Effective Date:** December 20, 2026  
**Summary:** **Data Not Collected.** PDF Station processes all PDFs, images, Office files, signatures, grades, and rosters **100% locally on your device** inside WebAssembly and browser Web Workers.

## 1. Zero Document Uploads
- Your files are **never uploaded** to any server owned by us or any third party.
- There are **no user accounts, no analytics trackers, no ads, and no telemetry SDKs**.

## 2. Local On-Device Storage & Automatic Expiry
- Optional convenience data stays **strictly on your own device** (`localStorage`, Cache Storage, or OPFS):
  - **Personal Profile (optional, off by default):** Name, ID number, university, department, and instructor used to prefill cover sheets. Supports configurable auto-expiry (**session-only**, **7 days**, or **30 days**).
  - **Reading Positions:** Keyed by a short **content hash** (first 4 KB + file size) rather than your file name, keeping only the 40 most recent entries.
  - **Custom Arabic Font & Preferences:** Optional uploaded `.ttf`/`.otf` font and UI preferences (theme, language, pinned tools).
  - Files kept for 24 hours, only if you turn on "Keep my files on this device temporarily": the files, the order and turns of their pages, and the tool you used. While it is off, only the fact that files were open is noted (no names), so that you can be asked once whether you want this.
- **University Lab Mode** disables persistent storage writes completely on shared lab computers.
- **Panic Clear** wipes all PDF Station local preferences, profile fields, reading hashes, cached fonts, and session caches in one click.

## 3. Optional One-Time OCR Language Download
- By default, PDF Station makes **0 external network requests** (executable OCR worker and WASM runtime are self-hosted with SHA-256 verification).
- If you explicitly opt in to **Offline OCR**, the app downloads only the pinned Tesseract language data (up to ~20.9 MB once from immutable jsDelivr commit `f3b43dc`) and caches it locally so future OCR runs work completely offline. Your images and PDFs are never uploaded.

## 4. Private Problem Reports
- Clicking **Report Problem** opens a GitHub issue draft containing only the app version, active tool name, browser user agent, and sanitized error message (filenames are automatically redacted). You review and decide whether to submit it.

---

# سياسة الخصوصية — محطة PDF (`PDFStation`)

**ملخص السياسة:** **لا يتم جمع أي بيانات.** تتم جميع عمليات معالجة ملفات PDF والصور وملفات Office والتوقيعات والدرجات **محلياً بنسبة 100% داخل جهازك** عبر WebAssembly دون رفع أي ملف لأي خادم.

- **دون رفع للملفات:** لا تغادر ملفاتك جهازك أبداً، ولا توجد حسابات أو أدوات تتبع أو إعلانات.
- **التخزين المحلي وانتهاء الصلاحية التلقائي:** يُحفظ الملف الشخصي الاختياري (الاسم والرقم الجامعي والجامعة) محلياً فقط مع انتهاء صلاحية تلقائي (جلسة واحدة / 7 أيام / 30 يوماً)، وتُحفظ مواضع القراءة ببصمة محتوى مختصرة بدلاً من اسم الملف.
- **وضع مختبر الجامعة وزر المسح الفوري (Panic Clear):** يمنع وضع مختبر الجامعة كتابة أي بيانات في التخزين المحلي، كما يمسح زر **المسح الفوري** جميع الإعدادات والملف الشخصي والخطوط المحفوظة والذاكرة المؤقتة بضغطة واحدة.
- **تحميل حزمة لغة OCR الاختياري:** يتم فقط عند موافقتك الصريحة لمرة واحدة (حتى 20.9 ميجابايت من نسخة مثبتة بـ commit محدد) للعمل لاحقاً دون اتصال، دون إرسال أي مستند.
