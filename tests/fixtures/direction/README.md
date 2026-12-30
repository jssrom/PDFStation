# Files for "Fix Arabic Direction"

Used by `tests/unit/arabicDirection.test.ts` and `tests/unit/arabicNewWords.test.ts`. All names, numbers and addresses are made up.

| File | Where it comes from | What it tests |
| --- | --- | --- |
| `cases.json` | [Fixer's rules](https://github.com/jssrom/fixer/tree/main/rules) by Jalal Al-Rashdi, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), unchanged | The rules for Arabic text, with the expected answers |
| `chrome-rules.pdf` | Three lists from `cases.json` printed with Chrome, one page each: marks before the sentence, reversed brackets, signs before numbers | The same answers, read from a page |
| `libreoffice-slides-from-the-left.pdf` | Fixer's sample presentation, saved as PDF with LibreOffice 24.2 | Titles, bullets, a card beside a picture, and a table whose cells are painted one after another |
| `libreoffice-minutes-from-the-left.pdf` | Fixer's sample Word file, saved as PDF with LibreOffice 24.2 | A letter with a list, a centred heading, an English line and a ruled table |
| `libreoffice-everything-at-once.pdf`, `libreoffice-english-odd-text.pdf` | Two of Fixer's made-up test presentations (`tests/make_decks.py`, numbers 10 and 19), saved as PDF with LibreOffice 24.2 | Many problems on one slide with an English line between them; and an English file with odd brackets and signs, which must not change |
| `chrome-guide-from-the-left.pdf` | `chrome-guide.html` printed with Chrome (IBM Plex Sans Arabic, SIL OFL 1.1) | Links, underlines, a quotation bar, numbered lists, columns, tables. The third page is right as it is and must not change |
| `libreoffice-design-from-the-left.pdf` | Three slides drawn for these tests with python-pptx (DejaVu Sans), saved as PDF with LibreOffice 24.2 | Turning the design around: a picture beside text, steps with arrows and shadows, two columns with a line between them |
| `chrome-notes-from-the-left.pdf` | `chrome-notes-from-the-left.html` printed with Chrome (IBM Plex Sans Arabic, SIL OFL 1.1) | What came up in real files: a bold heading that Chrome draws as shapes, a table with uneven columns, words in a frame that cuts them off, an English paragraph that begins with an Arabic word |
| `chrome-two-fonts.pdf` | `chrome-two-fonts.html` printed with Chrome (Tajawal and Amiri, SIL OFL 1.1) | Words in a second font, digits in both styles, hamza mistakes, and "انشاء الله" |
| `chrome-spelling.pdf` | `chrome-spelling.html` printed with Chrome (Tajawal, SIL OFL 1.1) | Everyday spelling mistakes, English commas in Arabic sentences, "مدرسه" in both meanings. Also used for changing paragraphs |
| `libreoffice-years-and-digits.pdf` | A page written for these tests with python-docx, saved as PDF with LibreOffice 24.2 (Amiri, SIL OFL 1.1) | Years that stand the wrong way round, and digits that the file has no signs for |
| `reportlab-broken-letters.pdf` | Drawn for these tests with reportlab (DejaVu Sans) | Page 1: letters that are not joined, from left to right. Page 2: joined, but from left to right. Page 3: Arabic read as Western text, with a French line that must stay |
| `../../../public/samples/arabic-sample.pdf` | `arabic-sample.html` printed with Chrome (Tajawal and Amiri, both OFL), and page 1 of `reportlab-broken-letters.pdf` | What "Try it with a sample file" opens in the Arabic tools: one of each mistake |
| `chrome-right-as-it-is.pdf` | `chrome-right-as-it-is.html` printed with Chrome (DejaVu Sans) | What came up in real files and must stay: numbered headings, a contents list with dots, "U-Net", percentages, a row of single letters. On the second page only the numbers of two headings are wrong |
