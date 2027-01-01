# Changelog

## [5.14.1] — 2027-01-01

### Fixes

- Class lists find names and numbers by the first row, and names with a comma when pasted from a spreadsheet
- Leave two Arabic verbs alone that only look misspelled
- Photos from a phone stand or lie as chosen in Images to PDF
- Number boxes keep what is typed until the person is done
- Edit Text keeps the rows of a table together, and links and highlights over changed words

---

## [5.14.0] — 2026-12-30

### New

- Change the words of a paragraph in place, in the font of the file
- Correct everyday Arabic spelling mistakes and English punctuation in Arabic sentences

---

## [5.13.0] — 2026-12-30

### New

- Persian and Urdu files: their own digits, full stop, font and picture reading, and no Arabic spelling rules
- Photos and scans are made straight and white before their text is read
- Word files from Arabic PDFs keep lists, bold words and even edges, and letters come out right
- Ten pages that answer common questions about PDF files, in Arabic and English
- A menu of 42 tools, one tool for exams and marking, and the rest in a group for specialists
- Plain names for the files of a batch
- Say what stayed unrepaired and why, score the Arabic of a file, repair many files at once

### Fixes

- Read justified Arabic from LibreOffice without the filler strokes, and dots by the letter under them
- Keep Arabic titles, captions and names in every small tool

---

## [5.12.0] — 2026-12-28

### New

- Open any file from the start page, see how its Arabic is doing, and fix it with one button
- Compress asks what the file is for, and shows a size you can count on
- Plain names for the tools, and a search that knows everyday words

---

## [5.11.0] — 2026-12-28

### New

- One font, one kind of digits, hamza mistakes, and letters nobody could read

### Fixes

- Offer a kind of digits only when nearly all numbers can change
- Keep Arabic typed into forms, and keep words apart when text is read
- PDF.js 6 shows flows of colour and scans as they are, and reads Arabic with better spaces

---

## [5.10.0] — 2026-12-27

### New

- Fix Arabic Direction turns tables with uneven columns, shared parts and whole page designs, and leaves right pages alone
- Fix Arabic Direction puts PDFs that start on the left right again, with every page shown before and after
- PDF to Word, Excel and PowerPoint keep tables and pictures
- Files come back after the page was closed, with their pages in order, if you want that
- Fix a Scan in One Tap straightens, whitens, drops blank pages and makes it searchable
- Make a Fillable Form finds the empty places by itself, in Arabic and English
- Highlight & Comment marks words and adds notes that every PDF reader shows
- Every release brings the Android app, signed with the project's own key
- Share a file straight to PDF Station on Android, in an app that cannot reach the internet
- A page for every tool in Arabic and in English, with drawings, questions and link pictures
- Plain tool names, a search that sets things up, install, paste, share and Save as
- Calmer look, and phone screens with one menu, one row of modes and one wide button
- Check Redaction takes several files, looks for names and reads words in pictures
- Share-safe copy looks for hidden text first and deletes it
- Redaction deletes only what is covered, so the rest of the page stays searchable

### Fixes

- The first page loads 30 KB less
- No download notes in the Android app, and a guide for building it
- Hand the share-safe steps only the one file they work on
- Letters behind a redacted word keep their place, and vowel marks go with their letter

---

## [5.9.0] — 2026-12-23

### New

- Arabic text comes out of PDFs in the right order, with numbers and English in place
- Check Redaction finds text left under boxes, removes it for good and checks again
- The page jumps to the result, phones show two pages in a row, and the menu has three tabs
- Shorter tool page and result card, everyday-word search, fixes on the file itself
- Start from the file, and a clearer result screen
- Tidier tool page and sidebar, a tools sheet on phones, Undo, and buttons that fix common problems
- One-row header with a menu, a bottom bar on phones and simpler sidebar rows
- PDF to Word, with Arabic paragraphs from right to left
- Check Digital Signatures: who signed, when, and whether the file changed afterwards
- High-accuracy OCR models, a link that carries your settings, and a page for each tool
- Persian and Urdu letters are recognised in text repair, search and word count
- Fewer, better tools in the sidebar, and a filter for designers

### Fixes

- Layers that are switched off stay off after splitting, joining or redacting a file
- Phones no longer show the wide page grid for a moment before two pages in a row
- The watermark preview keeps the page's exact proportions
- The mode tabs and the page counter no longer cover each other while scrolling
- Pages with their own rotation are shown upright, and added text has no gap after fi or fl
- Removed pages no longer stay inside redacted, split and merged files, and Redact covers comments, forms and links
- Clear messages for damaged files and no internet, and high-accuracy OCR works on every visit
- Clear All and auto-clear empty every form, files load once, Undo keeps page edits, links cannot give consent
- Share-safe copy removes hidden scripts, program links, comments and reviewers' names
- PDF to Word starts Arabic at the right and reads columns one after the other
- Signature check verifies the signature itself, so a rewritten hash no longer passes
- Nine Arabic problems found by testing real files in the app

---

## [5.8.3] — 2026-12-20 (Deep Security & Logic Audit Remediation — 15 Fixes)

- **Security — CSV Formula / DDE Bypass (`securityUtils.ts`):** Blocked disguised formula/DDE payloads (`- cmd|' /C calc'!A0`, `- SUM(...)`, `+1(2-3)`) in `neutralizeCsvFormula` while preserving plain numbers, international phone numbers, and prose bullets.
- **Security — FlateDecode Decompression Bomb Guard (`safeInflate.ts` + 9 engines):** Added streaming bounded `safeUnzlibSync()` (16 MB content-stream cap, 64 MB image cap) across all 13 `unzlibSync` call sites while keeping the main entry bundle strictly React-only.
- **Security — Rust Tauri IPC Hardening (`src-tauri/src/lib.rs`):** Enforced `approved_by_native_dialog` on `read_local_file_bytes` and `write_local_file_bytes`, rejected symlink components BEFORE `fs::create_dir_all`, switched destination checks to `symlink_metadata` (blocking dangling-symlink writes), validated `destination_copy_name` in `rotate_pages_files_action`, and prevented symlink deletion in `cleanup_protected_temp_files`.
- **Security — Non-Link Spoof Detection & Complete Double-Blind Scrub (`everydayCampusPhase5Engine.ts`, `Phase5CampusDrawers.tsx`):** Inspected `/A /URI` actions across ALL annotation subtypes (`/Widget`, `/Screen`, `/Link`) with case-insensitive `HTTP://` spoof detection; switched Double-Blind Prep to `purgeAllMetadataObjectsFromDoc`, scrubbed `/StrikeOut`/`/Caret`/`/Ink`/`/Stamp` and kept-annotation `/T` author keys, and preserved true page numbers when scanning >250-page manuscripts.
- **Bug — `.docx` Header/Footer Regex (`officeToPdfEngine.ts`):** Fixed single-backslash escape bug (`\d*\.`) so `word/header1.xml` and `word/footer1.xml` are actually extracted.
- **Logic — 9 Algorithmic & Domain Fixes (`everydayCampusPhase5Engine.ts`, `designerPhase5Engine.ts`, `Phase5DesignerDrawers.tsx`, `reviewPrivacyEngine.ts`):** Fixed RFC 5545 `.ics` export (removed illegal BOM, added `DTSTAMP`, fixed midnight `DTEND` day rollover, validated dates/times), fixed OMR psychometric flag precedence (`too-easy`/`too-hard` before `poor-discrimination` + dynamic options including `E` & Arabic `أ/ب/ج/د`), fixed vocalized Arabic search snippet offset mapping, fixed portrait A4 aspect-ratio squishing in Client Mockups, added inverted light-on-dark polarity & invalid-hex checks to QR/Barcode print audit, excluded URLs from Arabic punctuation lint, fixed RTL/LTR Tri-Fold press labels & defaults, added Form XObject spot-colour traversal, skipped transparent pixels in colour-page quotes, and excluded `/SMask` streams + respected `/Rotate` in Print Preflight.

---

## [5.8.2] — 2026-12-20 (224-Page Bilingual Charts, Pictures & Graphs Stress-Test Bug Fixes)

- **PNG Predictor-15 Compression (`imageDownsampler.ts`):** Added PNG row-filter unfiltering (`Predictor 10–15`) and 1-element `/Filter` array support so **Compress PDF** and **Compress to Target Size** compress embedded PNG charts, graphs, and screenshots instead of skipping them, while still skipping `/SMask` transparent objects safely.
- **Transparent `/SMask` Image Extraction (`extractionEngine.ts`):** Filtered out `/SMask` & `/Mask` indirect streams so alpha masks are no longer dumped as standalone grayscale ghost images, composited matching `/SMask` channels directly into PNG alpha, and added safe array `/Filter` & `/DecodeParms` lookup.
- **Exact Flipped/Rotated Image BBox & Form XObject Inspection (`designerPrepressEngine.ts`):** Transformed all 4 unit-square corners through the CTM in **Low-Res Image Map** so negative-Y flipped WeasyPrint/Chrome/Acrobat charts align accurately, recursed into `/Subtype /Form` XObjects for both **Low-Res Image Map** and **Transparency Report**, and switched to `normalizedEntries().Resources` for inherited resources.
- **Single-Root Bookmark Split (`everydayV5Engine.ts`):** Automatically descends one level when a PDF wraps all chapters under a single root bookmark and deduplicates same-page entries.
- **Faster Large-PDF Split by Size (`normalUserToolsEngine.ts`):** Added a proportional first-probe step to cut binary-search PDF saves by >50% on 200+ page image-heavy PDFs.

---

## [5.8.1] — 2026-12-20 (200+ Page Real Arabic PDF Stress-Test Bug Fixes)

- **Named-Destination Outline Crash (`outlineBuilder.ts`):** Fixed `UnexpectedObjectTypeError` crashes when 200+ page Word/LibreOffice/LaTeX/WeasyPrint PDFs store `/Dest` or `/A /D` as named strings/names instead of arrays; added `/Catalog /Names /Dests` & `/Catalog /Dests` resolution and raised outline cap from 500 to 2,000 nodes.
- **Inherited `/Resources` Preservation (`bidiPdfDraw.ts`, `ocrEngine.ts`, `pdfInspector.ts`):** Cloned inherited `/Pages` `/Resources` before adding `/Properties` `/ActualText` tags so Watermark, Numbering, Stamp, and Fix a Typo never shadow or erase original fonts/images on large optimized PDFs.
- **Image Extraction ColorSpace Crash (`extractionEngine.ts`):** Replaced unsafe `lookupMaybe(..., PDFArray)` on `/ColorSpace` with safe `context.lookup` + `instanceof PDFArray` checks so `/Pattern` or named `/CS1` images never crash extraction.
- **Visual Diff 220× Speedup (`reviewPrivacyEngine.ts`):** Pre-tokenized page word sets once ($O(M + N)$ instead of $O(M \times N)$ = 96,800 Set allocations on 220-page PDFs) and eliminated the duplicate 220-page `pdf.js` re-parse for reference-section auditing.
- **200+ Page Memory & Truncation Fixes (`studentExpansionEngine.ts`, `studentV5Engine.ts`, `designerV5Engine.ts`, `Phase5CampusDrawers.tsx`, `ToolPanel.tsx`, `arabicWatermarkEngine.ts`, `pdfToImagesEngine.ts`):** Streamed Chapter Word Count without retaining 220 pages of raw `PdfJsTextItem[]`, lifted silent 40-page scan caps to 250 pages (and head+tail scanning for Double-Blind), wired bundled default Arabic font into Arabic Tech Glossary, added paginated 60-page windows to Split page-picker chips so pages 61–220+ are selectable, added watermark progress callbacks, dynamic 4+ digit image padding, and auto-ZIP above 25 rendered pages.

---

## [5.8.0] — 2026-12-20 (Phase 6: Native Apple App Store & Google Play Readiness — Final Roadmap Release)

- **Apple App Store #1 — Guideline 2.5.2 Self-Contained OCR (`scripts/bundle-native-ocr.mjs`, `vite.config.ts`, `ocrAssetCache.ts`):** Added `npm run bundle:native-ocr` and build-time SHA-256 hashing of bundled `ara`/`eng` traineddata alongside self-hosted worker/WASM in `dist/ocr/integrity.json`, so native store builds run OCR offline from first launch with zero external code or model downloads.
- **Apple App Store #2 — iOS 18+ Apple Vision Bridge (`src-tauri/ios/AppleVisionOcrBridge.swift`, `src-tauri/src/lib.rs`, `nativeOsBridge.ts`, `ocrEngine.ts`):** Added runtime `RecognizeTextRequest` Arabic language detection (`check_apple_vision_ocr_capabilities`, `selectOptimalOcrBackend`) with automatic fallback to bundled Tesseract WASM on older iOS versions, Android, and Web.
- **Google Play #1 — Arabic Pre-Launch Report Gate (`store/google-play-prelaunch-checklist.json`, `docs/PHYSICAL_DEVICE_CHECKLIST.md`):** Formalized mandatory Arabic-locale (`ar-SA` / `ar-OM`) Google Play Pre-Launch Report verification covering TalkBack labels, contrast, touch targets, low-RAM stability, and 16 KB ELF alignment.
- **Google Play #2 — Custom Store Listings (`store/google-play-custom-listings.json`, `store/app-store-metadata.json`):** Added 3 tailored Arabic Google Play Custom Store Listings for Oman & GCC (`OM, AE, SA, QA, BH, KW`) plus high-intent search keyword listings for `دمج PDF` and `ضغط PDF`.

---

## [5.7.0] — 2026-12-20 (Phase 5: 18 High-Value Role-Based Tools Across Everyday, Student, Teacher, Lecturer & Designer)

- **Everyday Users (2):** Added **"Is This PDF Safe to Open?"** traffic-light auditor (real URI link inspection, spoofed visible-vs-target link detection, scripts, auto-actions, attachments) and **Multi-PDF Arabic-Aware Search** (diacritic/tatweel/Alef/Yeh/Ta-Marbuta/Presentation-Form normalized search across multiple files).
- **Students (2):** Added **Exam Timetable → `.ics` Calendar Exporter** (RFC 5545 events with 24-hour `-P1D` alarms) and **Teacher Rubric → Interactive Pre-Submission Checklist Receipt**.
- **Teachers (2):** Added **Arabic Handwriting Tracing Sheet PDF Generator** (dotted/baseline guides with all 4 contextual letter forms in Naskh or Ruq’ah) and **Arabic Passage Reading-Level Meter** (sentence/word length, rare words, Easy/Medium/Hard grade bands).
- **University Lecturers (2):** Added **Double-Blind Manuscript Preparation** (strips metadata & comments, flags author/affiliation/acknowledgement lines & self-citations) and **Post-OMR Psychometric Item Analysis** (difficulty index p, upper/lower 27% discrimination index D, distractor breakdown, CSV + Markdown report).
- **Designers & Prepress (10):** Added **Arabic Punctuation/Digits/Tatweel/Brackets Linter**, **Spot Colour Inventory & Duplicate Merger** (`PANTONE C ↔ CV`), **Dieline / CutContour Safe-Zone Proximity Check**, **QR & Barcode Print Quality Audit** (module width, quiet zone, WCAG contrast), **Colour-Blind Simulation** (Protanopia/Deuteranopia/Tritanopia), **Client Approval Mockup Exporter** (Desk A4 / Book Cover / Wall Poster / Phone), **Social Media Presets** (`1080×1350`, `1080×1920`, `1080×1080` + safe guides), **Tri-Fold & Z-Fold Brochure Audit**, **True Colour vs. Grayscale Page Quote Counter**, and **Book Spine Width & Dimensioned Cover Template PDF Generator**.

---

## [5.6.1] — 2026-12-20 (Phase 4: Unified Brand Colour, Print Studio Sidebar, UI Clarity & Arabic Friendliness)

- **Look, Colour & Organization (10/10):** Unified brand violet accent across active tabs, buttons, and step rail (green reserved strictly for success); replaced header/sidebar/frame chrome emojis with SVG line icons; moved Tool Name & Purpose above the drop zone; split press tools into a dedicated **Print Studio** group collapsed by default; regrouped Visual Diff, Saved Pipelines, OCR, and Arabic Glossary cleanly; widened desktop sidebar to `280 px` with single independent full-height scroll; removed duplicate empty-tool notices and sidebar counts; aligned drop-zone copy to accepted file types; added compact single-line `🛡 محلي` / `Local` Privacy badge on `≤ 600 px` screens.
- **UI Clarity (5/5):** Added live placement preview for Watermark & Page Numbers (`LiveLayoutDiagram`), header Arabic Font status chip (`الخط العربي: مدمج`), pre-upload capability facts chips, `PDF → CSV` / `Photo → PDF` I/O badges on sidebar rows & headers, and a global Arabic-Indic (`١٢٣`) vs Western (`123`) digit-style toggle.
- **Arabic User-Friendliness (8/8):** Removed bracketed English from Arabic error messages and gave 0-match searches a dedicated Arabic message; translated screen-reader ARIA labels (`Pin tool`, `Toggle help guide`); renamed helper panel to `الموقع رفض ملفك؟ احصل على حل`; added `لا نغير خطوط ملفك — يُستخدم هذا الخط للنص الذي تضيفه فقط` near font pickers; added OCR duration estimates, proactive mobile memory warnings, Gulf/Omani search terms (`أبغى بي دي اف`, `أبي أدمج`, `أصغر الملف`, `بدي اف`), and a clear `جاهز للعمل بدون إنترنت` readiness indicator.

---

## [5.6.0] — 2026-12-20 (Real-Arabic PDF Reliability, Security Hardening & Unified CI Gate — 131 Registered Tools)

### Phase 1 — Shared Arabic Text Core & Default Embedded Font
- Built `src/core/engines/arabic/arabicTextCore.ts` unifying control-character stripping, NFKC Presentation Form normalization, split single-letter rejoining, Apple ligature repair, accurate word counting, text-layer health detection, and visual chapter-heading detection across Redact by Search, Tables CSV, Highlights to Notes, Chapter Word Count, and Arabic Text Fixer.
- Bundled a 102 KB full Arabic + Latin TrueType subset (`public/fonts/DejaVuSans-ArabicLatin.ttf`) precached offline and loaded automatically across Fix a Typo, Quick Stamp, Mixed Numbering, Watermark, Markdown → PDF, Office → PDF, and Share-Safe, plus persistent user font storage (cleared by Panic Clear).
- Added honest Redact by Search per-term hit counts, red `0 found` badges, amber **Partly Done** confirmation gate, independent MuPDF pixel-coverage verification, all-or-nothing Fix a Typo preflight, Arabic `/P` `/PageLabels`, and centered diagonal watermark auto-fit.

### Phase 2 — Inspector, Cluster Visual Diff, Logical OCR & Security Integrity
- Fixed LibreOffice false corruption in `pdfInspector.ts` by accepting both `PDFDict` and `PDFArray` `/OpenAction` entries and isolating every optional inspection check.
- Upgraded Visual Diff with 8-connected 12×12 localized pixel-cluster detection and normalized Arabic/Latin text diffing so tiny exam-date and course-code edits are always flagged.
- Upgraded Offline OCR to emit intact RTL BiDi runs wrapped in `/ActualText` logical spans, added build-time self-hosted OCR runtime (`dist/ocr/` + `integrity.json` SHA-256 manifest), pinned `naptha/tessdata` to immutable commit `f3b43dc`, added `public/sw-worker-csp.js` Web Worker CSP header injection, honest 20.9 MB OCR telemetry in `PrivacyBadge`, and content-hashed 40-entry true-LRU reading positions.

### Phase 3 — Unified CI/E2E Deploy Gate, Desktop Security & Engine Polish
- Fixed failing Playwright E2E selectors (`visual-and-themes.spec.ts` & `zero-network-privacy.spec.ts`) and unified GitHub Pages deployment behind one full blocking gate (`typecheck`, `lint`, `test:unit`, `check:bundle`, and Chromium+WebKit E2E).
- Upgraded GitHub Actions workflows to Node 22 LTS, pinned all third-party actions to full commit SHAs, and upgraded `vitest` to `^3.2.4`.
- Hardened `src-tauri/src/lib.rs` so `scan_pdf_folder` requires Rust-owned native-picker-approved directory roots (`get_approved_batch_scope`, `clear_approved_batch_scope`) and refuses arbitrary webview path overrides.
- Added configurable local profile auto-expiry (session-only / 7 days / 30 days) in `personalProfileStore.ts` and documented retention in `PRIVACY.md`.
- Upgraded `.docx` → PDF conversion (`officeToPdfEngine.ts`) to preserve bordered `<w:tbl>` tables, render `word/header*.xml` & `word/footer*.xml`, and stop injecting raw filenames as fake titles.
- Fixed APA 7 & IEEE citations (`studentExpansionEngine.ts`): retained URLs on authorless web entries, switched page ranges to en dash (`–`), and fixed Arabic/Latin APA 7 author punctuation.
- Injected `__APP_VERSION__` from `package.json` via Vite `define`, removed stale `"New in 5.2"` labels, and synchronized all manifests and tool counts (`139` registered tools) to `v5.6.0` (`50600`).

---

## [5.5.0] — 2026-12-19 (UX Polish, Architecture, Performance & Release Hardening — 65 Upgrades)

### Batch 1 — UX & Navigation Core (`#2–#12`, `#18`, `#21`)
- Indexed all 30 nested Stage 3–5 drawers in Command Search with auto-expand and scroll (`NESTED_DRAWER_DIRECTORY`, `openIndexedDrawerById`).
- Added 3-step visual progress rail (`UnifiedToolFrame.tsx`), `SecondaryToolsGroup` clean panel default, inline `EditableCsvTable` with `.csv` import & **Load example / Clear**, plain-language toggle, 4th **My Tools / أدواتي** home tab, concrete 1-line job summary, Smart File-Type Drop Assistant, 4 guided multi-step **Errand Recipes**, actionable 2-part **Error Rescue Cards**, 3-chip File Health Readout, and **Original Stays Safe** reassurance + compact outcome pill.

### Batch 2 — Interactive Visuals, Controls & Mobile Ergonomics (`#13–#29`)
- Added `LiveLayoutDiagram` (N-Up, ID Card, Quick Stamp), Smart Output Naming Chips, Contextual **Next Best Step** chain bar, global `Ctrl+V` clipboard paste, inline Thumbnail Duplicate (`⧉`), mobile bottom sticky dock with safe-area insets, bilingual Gregorian/Hijri `DateQuickPicker`, `1:1` `ReadabilityLoupeModal`, 3-step first-visit spotlight, 1-click Workspace Profiles, 1-tap Visual Range Chips, **Before You Print** sheet/ink readout, Auto-Straighten Sideways Pages, `TapToPlaceGrid` (`3×3` + `2 mm` nudge), and plain-language Protect PDF Security Presets.

### Batch 3 — Workflow Accelerators & Power Controls (`#30–#35`, `#59–#63`, `#65–#68`)
- Added live Compression Size Meter, Proportional File-Stack Bars + Quick-Sort, Page-1 Title Auto-Suggestion, Per-Page Progress Counter (`Page X of Y`), instant `A− / A / A+` & High-Contrast bar, Duplicate & Blank-Back Cleanup Prompt, `BookmarkVisualEditor`, Digital Signature Integrity Guard, Desktop Folder-Save (`showDirectoryPicker`), `VisualCropHandles`, `StorageCacheManager`, `TwoDocPageComposer`, Power Keyboard Shortcuts (`R`, `Del`, `Space`, `Ctrl+Enter`, `Ctrl+Z`), Live Zero-Network Log inside `PrivacyBadge`, and One-Click **Portal & Legal Cleanroom** export with SHA-256 receipt.

### Batch 4 — Architecture, Performance, WASM & Engines (`#37–#42`, `#44`, `#49–#52`, `#57`, `#64`)
- Converted all 5 persona panels to `React.lazy` + `<Suspense>` chunks and extracted `useA11yDisplay`, `useClipboardIngest`, and `usePowerShortcuts` hooks.
- Made `pdf.worker.ts` 100% lazy across all domains, added `src/i18n/domains/` typed bundles with automated key-parity checks, organized `src/core/domains/{forms,exams,prepress,ocr}/` barrels, added `isMuPdfWasmLoaded()`, bounded streaming page windows (`streamingWindow.ts`), zero-copy transferable dedup & OPFS handoff descriptors, on-demand local Arabic vector font loader, real Dual-PDF vector logo path comparator, native Tauri 2 OS bridge commands (`src-tauri/src/lib.rs`), one-click **PDF/A-2b & PDF/X-4 Compliance Remediation**, multi-core parallel page chunk runner (`executeParallelPageChunks`), and deskew + shadow-removal scan cleanup.

### Batch 5 — Testing, Security, CI & Release Hardening (`#43`, `#45–#48`, `#53–#56`)
- Added `scripts/check-bundle-budget.mjs` + CI treemap artifact upload, `.github/workflows/release.yml` automated tag release + `SHA256SUMS.txt` pipeline, `scripts/bump-version.mjs` single-command version sync, `recoverInterruptedOcrCache`, responsive `320px/390px/768px/1280px` AR/EN Light/Dark Playwright overflow audits, real-PDF golden regression suite (`v55GoldenRegression.test.ts`), malformed-PDF/ZIP fuzz hardening suite (`v55FuzzHardening.test.ts`), `docs/ARCHITECTURE.md`, refreshed `README.md`, and `docs/PHYSICAL_DEVICE_CHECKLIST.md`.

---

## [5.4.0] — 2026-12-19 (Clip + Draft Edition — Full 7-Stage Release)

### Brand & UI Identity (Stage 1)
- Adopted the **Clip + Draft** visual system (`#6835DF` Violet, `#FF641C` Orange, `#274ADF` Cobalt, `#10132B` Ink), self-hosted `DM Sans` + `Alexandria` `.woff2` fonts cached offline, new studio hero, and 3-tab home (`Quick` / `Study` / `Teach`).

### Deep Audit, Security & Review Bug Fixes (v5.3.0 + Stage 2)
- Fixed all 13 deep audit & security findings: Chromium/Skia Arabic `NFKC` + visual-RTL heading order + `U+3000` + reversed Arabic-Indic years (`٦٢٠٢` → `٢٠٢٦`), wired all orphaned engines (`Family Packets ZIP`, `Weekly Reading Packet PDF`, Press Spec / Font License / Arabic Glyph UI), fixed Form B balance comparison & parent roster peer-leak guard, added `initialPage` jumps in `QuickViewerModal`, nested Form XObject text detection, TOFU `X-PDFStation-SHA256` OCR cache verification, 3-path scoped `cdn.jsdelivr.net` CSP, closed the final 6 University Lab Mode `localStorage` leaks, PII scrubbing in diagnostics, and safe `/PieceInfo` metadata purge.
- Fixed all 9 Clip + Draft live review findings: logical-order Arabic OCR token emission (`splitLogicalOcrEmissionTokens`), `.notdef` glyph ID `0` check in `officeToPdfEngine.ts`, Arabic/Persian numeral normalization + strict integer validation + localized `aria-label`s in `NumericUnitField.tsx`, Photo-to-Text low-res warning, Designer simulator label + Press Spec JSON error banner, qualified thesis tolerance closing verdict, and 15 s Vitest timeout budget.

### Top 10 Upgrades + Complete 79-Item Roadmap (Stages 3–7)
- **Top 10 High-Impact Upgrades:** Collapsible upload strip, preflight one-click fix bridges, auto-split under MB cap, incremental PowerPoint slide reveal collapse, multi-receipt VAT totals & CSV, OMR remedial worksheet auto-generator, true K-only `DeviceGray` grayscale, multi-file order strip, folded sub-tool breadcrumbs, and GSM book spine calculator.
- **Stage 3 (#01–#10):** Safe Form Renewal, Phone Wallet Copy, Ambiguous Receipt Date Sorter, Signed Copy Draft Finder, Step-by-Step Solution Replay, Formula Index with Equation Crops, Lecture Note Refresh, Returned Script Reconciliation, Misleading Distractor Review, and Marking Change Preview + Dated Correction Sheet.
- **Stage 4 (#11–#16):** Repeatable Seeded Blind Moderation Sampler, Lab Report Audit (Units/Uncertainty/Calibration), Dual Viva Brief (Private Examiner + Clean Candidate PDFs), Revised Submission Tracker, Cohort Assessment Load Cluster Check, and Course Reader Permission Expiry Trace.
- **Stage 5 (#17–#31):** Missing Glyph Map (`/ToUnicode` vs printed), White Overprint Inspector, Dieline Closedness/Duplicate Auditor, Finishing Clearance & Tightest Point, Barcode Geometry at Scale, Transparency Backdrops, Wide-Display Tile Seam Shifter, Paper Tint Swatch Approximation, Book Jacket Spread + Dimensioned Overlay PDF, Repeated Artwork Contact Sheet, Variable Data Reconciliation, Braille Fold/Trim Check, Alternate-Language Anchor Sync, Numbered Press Correction Pins PDF, and Separate Physical Sign-Off Job Folder ZIP.
- **Stage 6 (#32–#56):** Anchored Filtered Selection Count, Override Source Badges, Paired Ratio-Lock Dimension Field, Provenance Tags, Aspect-Ratio Preview Reservation, Portal Constraint Helper, Raster Capability-Loss Predictor, In-Memory Experiment Branches, Recipient/Phone Fit-Width View, Settings-Only Job Tickets, Spoken Arabic/English Ranges, Explained Roman Page Labels, Keyboard Layout Mismatch Detector, Reading Ruler, Motion Controls, Stepper Dwell Protection, Per-Doc Viewing Direction, Local Offline Voices Filter, Bad Scan & Missing Reverse Audit, Per-Page Auto-Crop Restore, Presentation Mode Privacy Mask, Reopen & Verify Saved Copy, and Bundled Captioned Guided Help Clips.
- **Stage 7 (#57–#79):** Apple `PrivacyInfo.xcprivacy`, iPad multi-window (`UIApplicationSupportsMultipleScenes`), Files Rotate Action (`Save a Copy`), protected storage (`NSFileProtectionCompleteUntilFirstUserAuthentication`), VoiceOver/Dynamic Type/Voice Control listing checklist, Android shared batches, process-death dedup recovery, foldable hinge-aware CSS, signed two-stage offline OCR verification, proportional thumbnails, revision bars, proof strip, blank-vs-no-text sheet distinction, single-layer warning overlays, tabular numerals, grouped export variants, and printable task receipts omitting private filenames by default.

---

## [5.2.0] — 2026-12-19

### Stage 1 — Audit Bug Fixes & Security Hardening (Bugs 01–17)
- **Offline OCR & Cache Integrity (`01`, `12`):** Restored real `.js`-terminated pinned `corePath` for both `offline-ocr` and `photo-to-text`, added magic-byte/size asset validation, atomic cache commits with rollback, and separate runtime vs. language-pack readiness indicators.
- **CCITT Scans & Bilingual Office (`02`, `03`, `13`):** Added MuPDF WASM fallback for `CCITTFaxDecode`/`JBIG2Decode` image extraction, mixed Arabic+Latin font fallback runs for `.docx`/`.xlsx`/`.pptx`, and Central Directory ZIP bomb protection.
- **Privacy & PDF Structure (`06`, `07`, `08`, `09`, `10`):** Hard-purged orphaned XMP/`/Info` indirect objects with MuPDF `garbage=4,clean` + automated post-wipe verification; stripped embedded attachments in Share Safe Preset by default; blocked Unlock on already-open PDFs; preserved multi-level nested bookmarks on Merge; added pre-redaction match preview & selective exclusion.
- **Academic Accuracy & Mobile E2E (`04`, `05`, `14`–`17`):** Added 4 explicit Thesis compliance states + Strict Mode; prevented zero-source "consistent" verdicts; restored compact mobile `PrivacyBadge`; unified `All Tools` label; aligned OMR Reader default to 40; added early input validation & context-accurate canvas box hints.

### Stages 2–4 — Everyday, School, University & Designer Pro Features (Suggestions 01–31)
- **Everyday & School (`01`–`10`):** Dual Archive + Portal-Cap export, Family Packets duplicate-ID/hash audit, reusable empty packet templates + renewal diff, urgent single-page PNG/PDF quick share, mistake-only spaced review schedule, 2/4/6-up print budget calculator with smallest-font preview, missing-References diff alert, pre-print exam form balance audit, skill-categorized Arabic correction stickers + error tally, and single-student parent follow-up sheets excluding peer rankings.
- **University & Research (`11`–`16`):** CLO Coverage Matrix, item-level inter-rater arbitration log + CSV, weekly reading packet grouped by Week, double-blind peer-review anonymization audit + manual checklist, dated Faculty Standards JSON templates, and Figures & Tables cross-reference audit with probable page suggestions.
- **Designer Prepress & Handoff (`17`–`31`):** Print-shop spec JSON preflight, approved proof SHA-256 delivery guard, vector logo overlay comparator, spot ink alias plate consolidation, viewing-distance scaled PPI calculator, Arabic font substitution safety specimen, configurable small-text Rich-Black threshold, RTL/LTR booklet fold & 1st-signature test sheet, book spine gutter compensation, multi-platform focal-locked crop planner, custom ICC header parser + screen disclaimer, duplicate asset hash tracker, commercial font license registry (`unknown` default), OCG production layer Client vs. Press split, and multi-draft client review tracker.

### Stages 5–6 — UI Clarity, UX, Accessibility, Store Readiness & Polish (Suggestions 32–65, 68–79)
- **UX & Accessibility (`32`–`56`):** Icon+text tool status chips, mobile settings drawer toggle, stepper `mm↔pt` measurement fields, live batch summary bar, searchable Arabic shortcuts, file-guided OCR prompt, per-step pipeline disable, single-page failure retry, 1×/2×/3× compression zoom comparison, local 5-user usability log, colloquial Gulf Arabic search phrases, live Arabic range previews (`١، ٣-٥`), distinct shared-prefix filenames, drag-free "Move to #" reorder, Low-Vision 200% mode, one-handed canvas thumb dock, Undo last file removal, live remaining-pages ETA, 10-page low-RAM advisor, University Lab shared-PC mode, encrypted copy Test-Open verification, honest OS post-save guidance, and copyable size-bucket diagnostic reports.
- **Store Readiness & Non-Brand Polish (`57`–`65`, `68`–`79`, brand palette & icons locked):** Updated Apple Guideline 4.2 / App Intents / Privacy Nutrition Label / Arabic screenshot checklist & Google Play SAF / Digital Asset Links / Data Safety / low-RAM matrix; enforced 4px/12px/24px spacing rhythm, non-widow Arabic hero unit, distinct `merge` vs. `add-page` 24px icons, active sidebar category bar, two-tier primary + sub-mode counts, neutral fixed-scale paper-size thumbnails, persistent document letter + edge stroke patterns, exact byte-diff size bars, clickable quality-issue map strip, true white paper with independent document invert toggle, reduced-motion-safe insert transitions, and unified Result Hero blocks.

## [5.1.0] — 2026-12-18

Full remediation of the `v5.0.0` Product & Security Audit (`F01`–`F31`) plus `NOW` visual, Arabic, and UX upgrades (`R01`, `R27`–`R28`, `R32`–`R33`, `R37`–`R40`, `R55`–`R59`, `R62`–`R64`).

### Stage A — Classroom Identity, Grading & OMR Blockers (`F01`–`F06`, `F13`–`F20`)
- **Anonymous Marking (`F01`, `F02`):** Halts on rotated pages under default `require-review` (or guards rotated edges under `dual-edge`), fails closed with zero output on any redaction error, and includes a pure-TS PNG encoder fallback in `encodeRgbaBuffer`.
- **Private Feedback & CSVs (`F03`–`F06`):** Keys ZIP entries uniquely by `Recipient__CODE_feedback.pdf` with input/manifest/ZIP count reconciliation; binds handoff confirmation to `computeFeedbackApprovalKey` and wipes all private teacher fields on **Clear All**; switches to RFC 4180 quoting-aware `parseCsvRows`, rejecting duplicate codes and blocking unmatched files unless explicitly excluded.
- **Grade Report, Moderation, OMR & Attendance (`F13`–`F20`):** Normalizes Arabic/Persian scores while preserving leading-zero IDs, adds selectable missing-mark policy (`exclude-missing` / `count-as-zero`), fixes even-count median averaging, exports the full moderation union (`MISSING_A` / `MISSING_B`), registers OMR sheets via 4-corner fiducial homography + template/ring validation with strict `AMBIGUOUS → REVIEW` precedence, and synchronizes Sign-In Sheet & Attendance Scan cell geometry (`SIGNIN_SHEET_LAYOUT`) with 3-tier `Present / Uncertain / Absent` detection.

### Stage B — Privacy, Storage, Downloads, AcroForm & Prepress (`F07`–`F12`, `F25`–`F31`)
- **Downloads & Storage (`F07`–`F11`):** **Save again** re-downloads the exact artifact index; OPFS separates per-tab temp folders with heartbeat leases & startup orphan cleanup from opt-in backups; Panic Clear scopes strictly to owned PDF Station namespaces; Problem Report defaults to safe error codes with local draft review and Unicode/DOCX filename scrubbing; disabled unbacked `share_target` POST.
- **PDF Structure, Redaction Proof & Prepress (`F12`, `F25`–`F31`):** Separated confirmed parsed-object scripts from unverified byte matches; unified decimal MB caps and excess-byte warnings; rebuilt `/AcroForm` `/Fields` on Split and namespaced colliding field names on Merge; wired opaque redaction proof directly to the page canvas; drove Bleed preview from real TrimBox geometry; added honest sRGB ink estimate labels & strict `/GTS_PDFX` / RGB image checks; added `?tool=` deep-link routing.

### Stage C — Arabic Text, Search Redaction & Offline OCR (`F21`–`F24`)
- **Searchable Arabic OCR & Offline Cache (`F21`, `F22`):** Blocks Arabic searchable PDFs without an Arabic font, embeds logical Unicode `/ActualText` layers, and pins worker/WASM/traineddata under one Cache API store (`pdftoolbox-ocr-pack-v1`) so cold offline relaunches succeed with zero network requests.
- **Arabic Search Redaction & Text Repair (`F23`, `F24`):** Added line-indexed Arabic normalization (`arabicSearchIndex.ts`) matching split runs, Presentation Forms, diacritics, and visual-RTL text; upgraded `reconstructLinesByCoordinates` for gap-aware word boundaries, logical RTL headings, 2-column segmentation, control-code stripping, low-confidence line flags, and companion raw text exports.

### Stage D — Mobile-First Visual System & UX Polish (`R01`, `R27`–`R28`, `R32`, `R37`, `R55`–`R60`, `R62`–`R63`)
- Adopted the `#090F1D` / `#121D30` / `#69DECF` (with `#09201E` dark text) palette and `#F3F6FA` / `#00695F` light hierarchy, compressed mobile headers to 2 rows, moved **Open a file / افتح ملفاً** above compact inline role personalization, hid desktop `Ctrl+K` hints on touch devices, added file-scoped primary action labels, jump-to-field disabled helpers, and a **Paste Portal Upload Rule** parser (`parseUploadRuleText` / `evaluatePdfAgainstUploadRule`).
- Also fixed Arabic titles & traceable letters on Practice Papers, OMR Bubble Sheets, and Type & Fill via automatic 4× `OffscreenCanvas` Arabic rendering when no custom `.ttf` is uploaded.

## [5.0.0] — 2026-12-18

Built directly on top of the audit-hardened `v4.0.0` foundation (all 28 audit findings `F01`–`F28` resolved, including conservative full-run Redact by Search, multi-page Anonymous Marking, scoped Panic Clear, per-document metadata drafts, enforced password confirmation, and ESLint/Playwright CI hardening), delivering all **97 product, design, role, and mobile-store recommendations** across 6 cumulative stages.

### v5 Stage 1 — Visual Design, Structure & Document Feedback (`68`–`97`)
- Added above-the-fold `Choose files` + `Try sample` hero bar, compressed single-row header, Settings unread dot (retiring persistent top What's New banner), 2-tab Pinned/Recent shelf (4 items + More), balanced `4×2` home grid collapsing into an active-job breadcrumb, aligned file rows with extension-preserving truncation, and collapsible prior-output shelf.
- Tuned quiet light (`#F4F7FB`) & neutral dark (`#090F1D` / `#111B2E`) palettes, bilingual text scale, `1.65` Arabic line-height with zero letter-spacing, flat cards, opaque action bar, and two-ring focus indicators.
- Upgraded thumbnails with `1:1.414` paper aspect ratio, rotation badges, source-doc `A`/`B`/`C` tabs, and `→ #N` drag destination ghosts; added `SizeLimitBar`, synchronized Zoom/Pan + Side-by-Side `BeforeAfterSlider`, Visual Diff clickable shape strip, `RedactionProofView`, `PrintSheetDiagram`, real `Reading / Processing / Writing` phases, and `EmptyStateIllustration`.

### v5 Stage 2 — UI, UX & Ease of Use (`32`–`51`)
- Added accepted-format dropzone badges, explicit `Slot A / Slot B + Swap` (`PairedDocSlots`), Command Palette parent paths & Gulf Arabic / everyday question matching, `NumericUnitField` with commit validation, single-tab-stop keyboard-complete `VirtualizedThumbnailGrid` with localized Arabic/English ARIA labels, dismissible inspection routes, destructive-cost previews, 2-candidate Page 1 `CompressionProofModal`, Pipeline Dry-Run validator, tool-matched built-in sample PDFs, Western/Arabic-Indic page-range sentences, inline fix-in-place buttons, plain-language 3-tier storage guide, and honest Save-again recovery guidance.

### v5 Stage 3 — Everyday Users Pro Suite (`01`–`08`)
- Added **Application Packet Checklist Builder**, **Find & Remove Repeated Pages**, **Rescue Phone Photo** (4-corner movable 8-DOF homography warp), **Split by Bookmarks**, **Fill Real AcroForm Fields** (editable/flattened/both), **Smart Repeated Signature-Line Detection**, **Receipt Reconciliation** (tax columns, duplicate date+amount alerts, 3-decimal OMR), and **Shared-PC Local Auto-Clear Timer**.

### v5 Stage 4 — Student Pro Suite (`09`–`14`)
- Added **Source-Linked Highlight Citations** (printed `/PageLabels`, PDF index, chapter, context quotes & uncertain label flags), **Image-Occlusion Lecture Revision Cards** (PDF + Anki ZIP), **Thesis Consistency Checker** (headings vs. TOC vs. bookmarks), **Arabic Technical Glossary Builder** (auto-extraction + PDF/CSV), **WPM Reading Queue Packet Builder**, and **SHA-256 Submission Receipt + Pre-Upload Verifier**.

### v5 Stage 5 — Teacher Pro Suite (`15`–`20`)
- Added **OMR Completed Bubble-Sheet Reader** with ambiguous/double/light-mark review queue, **Locked Question-Block Shuffling** (`blockGroupId`) in Question Bank, **Cross-Teacher Rubric Moderation Comparator**, **Private Student Feedback Return** with recipient-match confirmation, **Pre-Split Scanned Stack Verification**, and **Accessible Exam Variants** (Large Print, Extra Spacing, High Contrast).

### v5 Stage 6 — Designers Pro Suite (`21`–`31`) & Mobile Store Scaffolds (`52`–`67`)
- Added **Visual Page Box Inspector**, **Actual Bleed Coverage Checker**, **CMYK Plate Separations Preview**, **Hairline Thin-Line Finder**, **Translated AR/EN Layout Comparator**, **Reusable Vector Region SVG Extractor**, **Low-Ink Booklet Imposition Proof**, **Typography & Arabic Glyph Audit**, and **Print Handoff Package ZIP**.
- Added `src-tauri/ios-shortcuts-intents.json` (iOS Files Extension & Siri Shortcuts manifest), `scripts/verify-android-16kb.sh` (Android 16 KB ELF page-size verifier), and complete App Store & Google Play release checklists.
