# PDF Studio (`PDFToolbox-WASM`) — Complete Feature Directory

All **78 registered tools** run 100% locally in WebAssembly and JavaScript with zero server uploads. Near-duplicate workflows are folded into shared mode tabs (**65 clean sidebar entries**) organized into 7 job-based groups with **All / Everyday / Student / Teacher** role filters.

## 1. Combine & Split
- **Merge PDFs:** Preserves remapped source chapter bookmarks and `/AcroForm` fillable fields.
- **Split PDF (2 Modes):** Split by forgiving Arabic/English page ranges (`١–٣، ٥، آخر`) with live file count preview, or **Split by Max Size** (e.g. `< 10 MB` for email/portals) naming every file with its page range.
- **Organize & Rotate Pages (2 Modes):** Visual virtualized page grid with drag-reorder, selection tracking, Undo toast, or **Auto-Straighten Sideways Pages** detecting rotated text baselines automatically.
- **Replace Single Page:** Swaps one page in place while remapping chapter bookmarks pointing to it.
- **Reverse Page Order:** Reverses page sequence in place while preserving bookmarks and metadata.
- **Collate One-Sided Scans:** Interleaves simplex Fronts and Backs PDFs into proper duplex order.
- **Remove Blank Pages:** Detects white or grey scanned blank pages using opaque white MuPDF rasterization.
- **Insert Note Pages:** Adds blank, ruled, grid, or dot-grid note sheets in place.
- **Merge Group Project:** Inserts Arabic/English member divider pages, bookmarks, and continuous numbering.
- **Split Scanned Submissions:** Cuts a scanned class stack into one PDF per student at blank separator sheets.

## 2. Make Smaller & Print
- **Compress PDF (2 Modes):** Quality presets (`Web / Balanced / Print`) with size estimates, or **Target Size Compress** (decimal MB limits, honest `targetMet` reporting).
- **Convert to Grayscale / Whiten Dark Slides:** Ink-saving print modes powered by MuPDF WASM.
- **Normalize Page Sizes:** Uniform A4 or Letter scaling.
- **Combine Slides per Page (N-up):** 2–6 slides per sheet with Arabic RTL slide ordering, slide numbers, top-bar trim, and note lines.
- **Create Printable Booklet:** Saddle-stitch imposition with padded blank-page notices and duplex short-edge print guidance.
- **Crop Margins & Headers (2 Modes):** Smart Auto-Crop (with uniform-crop mode) and Header/Footer trimming.
- **Print, Colour & Font Preflight (3 Modes):**
  - *Print Readiness:* Content-stream `cm/Do` placed image DPI check, font check, and size uniformity.
  - *Colour Spaces:* Per-page RGB, CMYK, Grayscale, and Spot/Separation audit with RGB print warnings.
  - *Font Inspector:* Lists every font with Embedded vs. Not Embedded, Subset vs. Full (`ABCDEF+`), and encoding.
- **Add Bleed & Crop Marks:** Adds configurable print bleed (3 mm default), corner crop marks, registration targets, and real PDF `/TrimBox` and `/BleedBox`.
- **Step-and-Repeat Imposition:** Tiles business cards or labels onto A4 or SRA3 with optimal orientation and cut crop marks.
- **Create Large-Print Handout:** Scales to A3 or genuinely magnifies to 150% by splitting each page across two landscape A4 sheets.

## 3. Sign, Stamp & Fill
- **Sign PDF by Hand:** Draw or upload signature with local date stamp and RTL-aware placement.
- **Type, Fill & Fix Typos (2 Modes):** Click-to-place text/checkmarks/circles with **Saved Reusable Form Layouts**, or **Fix a Typo in Place** using white-paper masking and matching fonts.
- **Apply Official Stamp:** Gulf-style official round seal with local date or classic tilted box stamp.
- **Add Watermark & Page Numbers:** Centered diagonal/horizontal watermarks and BiDi-safe Arabic/English numbering.
- **Add QR Codes (2 Modes):** Single QR code or per-page QR list from line-by-line URLs (strict 106-byte UTF-8 check).
- **Combine ID Card Front & Back / Bind Receipts & Expenses:** Real ISO ID-1 scale cards, EXIF auto-upright photos, 3-decimal multi-currency receipt totals (`OMR`, `KWD`, `BHD`, `USD`, `SAR`, Arabic-Indic digits), and CSV export.

## 4. Convert, Scan & Extract
- **Convert Images to PDF:** Per-image reorder, rotate, and JPEG EXIF orientation normalization.
- **Export PDF to Images or SVG (2 Modes):** High-DPI PNG/JPG pages, or **Vector SVG** (Figma/Illustrator) and **Transparent-Background PNG** via MuPDF.
- **Scan Paper with Camera:** Document/whiteboard filters plus **Auto-Capture Burst Mode** for fast notebook scanning.
- **Make Scanned PDF Searchable (OCR):** Opt-in local-cached OCR with optional Unicode Arabic text layer.
- **Extract Embedded Images / Tables to CSV / Page Colour Palette:** Pull JPEG/JP2/PNG (with PNG predictors & ICCBased), RTL-ordered Excel-safe CSV tables, or dominant Hex swatches + CSS variables + Swatch Card PDF.
- **Convert Markdown to PDF:** Lab-report templates, tables, lists, links, and indented code blocks.
- **Batch Process PDFs (2 Modes):** Multi-file browser ZIP batch or Tauri 2 desktop folder batch.

## 5. Clean & Protect
- **Redact Sensitive Info (2 Modes):** Manual box redaction or **Redact by Search** (words & `/regex/`, `convertToViewportRectangle` rotation/CropBox accuracy, and mandatory post-redaction text verification).
- **Protect with Password / Unlock PDF / Session Password Memory:** AES-256 encryption with accessibility preserved, clean unencrypted Unlock, and tab-scoped RAM password unlock.
- **Repair Damaged PDF:** Rebuilds broken cross-reference tables locally via MuPDF.
- **Lock Edits & Remove Hidden Code / Edit or Wipe File Details / Remove Clickable Links / Prepare Share-Safe Copy / Compare Two PDF Drafts (LCS alignment) / Run Automated Pipeline.**

## 6. Arabic Documents (BayanPDF Studio)
- **Repair & Export Arabic PDF (2 Modes):** Interactive 5-stage Arabic text repair pipeline (invisible-char stripping, spaced-letter rejoining, heuristic auto-direction, BiDi-safe grapheme reversal, NFKC Presentation Forms, smart paragraph merging, coordinate PDF extraction, live diagnostics, and one-click *Fix → Edit → Export*) paired with a native RTL Markdown → Crisp Vector A4 PDF studio (Unicode math, callouts, `[TOC]`, LTR code blocks, clipboard image paste).

## 7. Study & Teach
- **Student Tools:** Thesis-Ready Wizard (Cover + Declaration + Side-by-Side Bilingual Abstract + Auto-Paginated TOC + Mixed Numbering + `/PageLabels` + Bookmarks + JSON templates), Portal Submission Checker (Moodle/Blackboard), Academic Cover, Mixed Numbering, Bookmarks Editor, Highlighted Pages, Study Notes & Anki CSV + **Fill-in-the-Blank Quiz Generator**, **BibTeX/RIS Offline References (APA/IEEE)**, **Chapter Word Count vs. Limit**, and **Read Page Aloud** in the Quick Viewer.
- **Teacher Tools:** Exam Builder (genuinely shuffled Version B + Answer Key Map), Class-List Personalizer (RFC-4180 CSV + QR), Tap-to-Grade Marks (**Comment Bank + Tap-to-Fill Rubric Stamp + Export Marks back to Roster CSV**), Bubble Answer Sheets (Arabic & English titles), **Anonymous Marking (blind codes + name-restore CSV)**, **Practice & Graph Paper Generator (Arabic handwriting, 5 mm maths, 1 mm graph in A4/A3)**, **Exam Room Desk Labels & Seating Plan**, and Attendance Sign-In Sheets.
