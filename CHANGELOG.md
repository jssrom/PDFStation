# Changelog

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
