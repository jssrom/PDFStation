# Changelog

All notable changes to **PDF Studio (`PDFToolbox-WASM`)** are documented here.

## [3.0.0] — 2026-12-17

### Critical Reliability & Accuracy Fixes (Stage 1)
- **Fixed white-paper rasterization (`alpha = false`):** Resolved transparent-black paper reads in MuPDF across Invert Dark Slides, Remove Blanks, Visual Diff, Split Submissions, Auto-Crop, and True Redaction.
- **Fixed mixed-direction Arabic/digit/English PDF drawing (`bidiPdfDraw.ts`):** Numbers, dates, student IDs, and English words inside Arabic runs now render in proper reading order across all engines.
- **Fixed rotated-page geometry (`pageGeometry.ts`):** Corrected 90° and 270° corner coordinate transforms with CropBox offsets.
- **Hardened Redact by Search:** Mapped exact character sub-spans via `viewport.convertToViewportRectangle()` and added mandatory post-redaction text verification.
- **Restored True Offline PWA Mode:** Workbox now precaches `.wasm`, `.mjs`, and app workers (`35 MB` limit) with a Playwright offline E2E check.
- **Upgraded OCR, Receipt Totals & Exam Builder:** Added opt-in cached OCR + Unicode Arabic layer, 3-decimal/Arabic-Indic multi-currency receipt totals (`OMR`, `KWD`, `BHD`), and genuine seeded Version B exam page shuffling with an Answer Key Map.

### 22 Bug Fixes & 9 Logical Improvements (Stage 2)
- Merge preserves remapped chapter bookmarks and `/AcroForm` fillable fields; Replace Page remaps bookmarks.
- Print Preflight parses content streams (`q/Q/cm/Do`) for real placed-image DPI; Visual Diff header matches row statuses.
- RTL alignment on generated Group Dividers, Thesis Declaration, paginated Thesis TOC, and Sign-In sheets; RFC-4180 CSV parser; `/QuadPoints` highlight text extraction; full XMP PDF/A check; real 2-sheet landscape A4 magnification for 150% Large Print; `<bdi>` filenames; legacy backup migration.

### Architecture, WCAG Contrast & UX Polish (Stages 3–4)
- Replaced monolithic sidebar arrays with modular `toolRegistry.ts`, job-based `ToolSidebar` with role filters, `UnifiedToolFrame` mode tabs, domain-named folders (`arabic`, `student`, `teacher`, `raster`, `designer`), expanded `ar.ts`/`en.ts` locales, and CSS `@layer` cascade files.
- Upgraded colour palette to WCAG AA/AAA contrast (`#0369a1` at `5.93:1`, visible `3.16:1+` borders, `>= 4.5:1` status sets, quiet group hue dots), added `BrandLogo`, `og-preview.png`, `AppFooter` + About modal, private Report-a-Problem builder, `#styleguide`, segmented controls, action-named buttons, Replace-vs-Keep chaining, `beforeunload` guard, and persisted tool settings.

### New Feature Suites (Stages 5–7)
- **Normal User (8):** Web Share Target + `file_handlers`, Split by Size, Repair Damaged PDF, Auto-Straighten Sideways Pages, Session-Scoped Password Memory, Repeat Last Job, Fix Typo in Place, and Saved Reusable Form Layouts.
- **Student & Teacher (12):** Offline BibTeX/RIS References (APA/IEEE), Chapter Word Count vs. Limit, Side-by-Side Bilingual Abstract, Highlight-to-Quiz Sheet, Camera Auto-Capture Burst, Read Page Aloud, Marks Back to Roster CSV, Tap-to-Fill Rubric Stamp, Comment Bank, Anonymous Marking + Name Restore, Arabic/Maths/Graph Practice Paper, and Exam Room Desk Labels & Seating Plan.
- **Designer Print Studio (6):** 3 mm Bleed & Crop Marks (`/TrimBox`/`/BleedBox`), RGB/CMYK/Spot Colour Preflight, Font Inspector, Export to SVG & Transparent PNG, Step-and-Repeat Imposition (A4/SRA3), and Page Colour Palette Extractor (Hex + CSS + Swatch Card PDF).

---
### ملخص التحديث (العربية — الإصدار 3.0.0)
- إصلاح جميع الأخطاء الحرجة الثمانية (العمل دون اتصال، عرض الأرقام والإنجليزية داخل العربية، إحداثيات الصفحات المدوّرة 90°/270°، دقة الطمس بالبحث والتحقق منه، مجموع العملات بـ 3 خانات عشرية للريال العماني، وخلط صفحات نسخة الاختبار B مع خريطة الإجابة).
- إعادة هيكلة المشروع بسجل أدوات موحّد وتصنيف حسب المهمة مع فلاتر الأدوار (الكل / يومي / طالب / معلم) وتحسين تباين الألوان وفق WCAG.
- إضافة 26 أداة وميزة جديدة للمستخدم اليومي والطلاب والمعلمين ومصممي الطباعة (إصلاح الملفات التالفة، التقسيم بالحجم، تصحيح الأخطاء المطبعية، المراجع من BibTeX/RIS، حساب كلمات الفصول، التصحيح المجهول، ورق الخط العربي والبياني، هوامش القص 3 مم، فحص ألوان CMYK/RGB والخطوط، تصدير SVG/PNG شفاف، وتكرار البطاقات على A4/SRA3).

## [2.1.0] — 2026-12-17
- Integrated the 5-stage **BayanPDF Arabic Repair & Native RTL Vector PDF Export Studio**.

## [2.0.0] — 2026-12-17
- Expanded suite with Student Academic tools, Teacher Classroom batch suite, and Everyday quick flows.

## [1.0.0] — 2026-12-16
- Initial offline-first WebAssembly PDF utility release (Merge, Split, Organize, Compress, AES-256, Arabic Watermarks, and Tauri 2 Desktop Pro).
