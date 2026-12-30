# Real Arabic PDF fixtures

Real Arabic PDFs, each made by a different producer, used by `tests/unit/arabicRealFiles.test.ts`.

Every other test builds its PDFs in code with pdf-lib. Real producers write Arabic text layers in
very different, often broken, ways: split letters, presentation forms, visual order, ligatures,
missing dots, or no text layer at all. These files keep the Arabic tools honest against them.

All people, institutions, IDs, phone numbers and e-mail addresses in the files made for this
project are fictional.

## Files made for this project (MIT, like the rest of the repository)

| File | Producer | What it tests |
| --- | --- | --- |
| `libreoffice-report-3-pages.pdf` | LibreOffice 24.2 (Noto Naskh Arabic), from a `.docx` | 3 pages, bookmarks, a table, Latin and Arabic-Indic digits; its text layer splits Arabic letters |
| `libreoffice-report.docx` | The Word file the report above was exported from | Two hard page breaks before chapters 2 and 3 (Word to PDF tests) |
| `libreoffice-fully-vowelled.pdf` | LibreOffice 24.2 | Fully vowelled sentences (shadda, tanween) |
| `chrome-exam-notice.pdf` | Chrome 158 print to PDF (Skia/PDF) | Exam notice with a table; dots are missing from much of the text layer |
| `chrome-exam-notice-v2.pdf` | Chrome 158 | Same notice with the date 2026/12/21 → 2026/12/28 and COMP2101 → COMP2102 (for Visual Diff) |
| `chrome-exam-notice-highlighted.pdf` | Chrome 158 + PyMuPDF | The notice with one highlight annotation and an Arabic note |
| `chrome-two-columns.pdf` | Chrome 158 (Noto Naskh Arabic) | Title, two justified columns, then a table; MuPDF returns each line's last letter apart from its word |
| `chrome-mixed-lines.pdf` | Chrome 158 (DejaVu Sans) | 28 lines with known text: numbers, units, brackets, links, English and vowels inside Arabic; pdf.js returns it one letter at a time |
| `chrome-table-with-marks.pdf` | Chrome 158 (DejaVu Sans) | A table and lines with tanween and shadda beside English words; pdf.js hands the marks over apart from their words |
| `chrome-loose-letters.pdf` | Chrome 158 (Noto Kufi Arabic, a variable font) | Lines in loose letters where only pieces such as "ت وا" hold several |
| `libreoffice-mixed-lines.pdf` | LibreOffice 24.2 (DejaVu Sans) | The same 28 lines; dots and hamzas are separate glyphs, and `لا` is named `لًا` in the font |
| `scanned-report-page-1.pdf` | Page 1 of the LibreOffice report, rendered at 150 dpi, rotated 1.5°, noise, JPEG | Image-only scan (no text layer), for OCR and scan detection |

## Third-party files

| File | Original name and source | Licence |
| --- | --- | --- |
| `weasyprint-habibi.pdf` | `015-arabic/habibi.pdf`, [py-pdf/sample-files](https://github.com/py-pdf/sample-files) (WeasyPrint 54.1) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `weasyprint-habibi-rotated.pdf` | `015-arabic/habibi-rotated.pdf`, same repository; pages rotated 0°, 90°, 180°, 270° | CC BY-SA 4.0 |
| `apple-quartz-bidi-sample.pdf` | `pdfbox/src/test/resources/org/apache/pdfbox/text/BidiSample.pdf`, [apache/pdfbox](https://github.com/apache/pdfbox) (macOS Quartz) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) |
| `apache-fop-glyph-layout.pdf` | `pdfbox-layout-awt/src/test/resources/pdf/GlyphLayoutBidi.pdf`, apache/pdfbox | Apache-2.0 |
| `apache-fop-glyph-layout-actualtext.pdf` | `pdfbox-layout-awt/src/test/resources/pdf/GlyphLayoutBidi_ActualText.pdf`, apache/pdfbox; same page with `/ActualText` spans | Apache-2.0 |
| `apple-pstopdf-cid-truetype.pdf` | `test/pdfs/ArabicCIDTrueType.pdf`, [mozilla/pdf.js](https://github.com/mozilla/pdf.js) (Apple pstopdffilter, CID TrueType, ligatures) | Apache-2.0 |
| `presentation-forms-visual-and-logical.pdf` | `test/pdfs/arabic_rtl_logical_order.pdf`, mozilla/pdf.js (presentation forms, visual and logical lines) | Apache-2.0 |

The third-party files are copied unchanged and keep their own licences. The Apache PDFBox files are
Copyright The Apache Software Foundation. The `habibi` files are by the py-pdf/sample-files
contributors.

## Adding a file

1. Add the PDF here with a name that starts with its producer.
2. Add it to `ALL_FIXTURES` in `tests/unit/arabicRealFiles.test.ts` (a test fails if you forget).
3. Add a row to the right table above, with its licence. Only add files you made yourself or that
   have an open licence, and never real personal data.

`libreoffice-justified.pdf`, `libreoffice-lists.pdf` and `chrome-noto-naskh.pdf` were written for this project
(LibreOffice 24 and Chrome). The first has filler strokes in its justified lines, under the names of other
letters; the second has two lists and bold words; the third names the dots of its letters after other letters.
