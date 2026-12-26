# Files for "Fix Arabic Direction"

Used by `tests/unit/arabicDirection.test.ts`. All names, numbers and addresses are made up.

| File | Where it comes from | What it tests |
| --- | --- | --- |
| `cases.json` | [Fixer's rules](https://github.com/jssrom/fixer/tree/main/rules) by Jalal Al-Rashdi, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), unchanged | The rules for Arabic text, with the expected answers |
| `chrome-rules.pdf` | Three lists from `cases.json` printed with Chrome, one page each: marks before the sentence, reversed brackets, signs before numbers | The same answers, read from a page |
| `libreoffice-slides-from-the-left.pdf` | Fixer's sample presentation, saved as PDF with LibreOffice 24.2 | Titles, bullets, a card beside a picture, and a table whose cells are painted one after another |
| `libreoffice-minutes-from-the-left.pdf` | Fixer's sample Word file, saved as PDF with LibreOffice 24.2 | A letter with a list, a centred heading, an English line and a ruled table |
| `libreoffice-everything-at-once.pdf`, `libreoffice-english-odd-text.pdf` | Two of Fixer's made-up test presentations (`tests/make_decks.py`, numbers 10 and 19), saved as PDF with LibreOffice 24.2 | Many problems on one slide with an English line between them; and an English file with odd brackets and signs, which must not change |
| `chrome-guide-from-the-left.pdf` | `chrome-guide.html` printed with Chrome (IBM Plex Sans Arabic, SIL OFL 1.1) | Links, underlines, a quotation bar, numbered lists, columns, tables. The third page is right as it is and must not change |
