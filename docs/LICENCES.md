# Licence notes

These notes explain how the parts fit together. They are not legal advice.

## In short

| What | Licence |
|---|---|
| The code in this repository | [MIT](../LICENSE) |
| MuPDF, which is inside the finished app | AGPL-3.0-or-later |
| The finished app as a whole (the website, the Docker image, app packages) | Because MuPDF is in it, the terms of the AGPL apply to it as a whole |

## What that means for you

- **You use the app.** Nothing to do. The files you make with it are yours.
- **You copy some code from this repository** that does not use MuPDF. The MIT licence applies: keep the copyright notice.
- **You host the app unchanged.** Keep the link to the source code in the app.
- **You change the app and let others use it,** also over a network. The AGPL asks you to offer those people the complete source code of your version, under the same terms.
- **You want a closed product with this in it.** You need a commercial licence for MuPDF from [Artifex](https://artifex.com/licensing/), or you have to take MuPDF out. Ask a lawyer before you publish.
- **You want to put it in an app store.** The terms of some stores have been a problem for software under the GPL family. Check this first.

MuPDF does the drawing of pages, compression, encryption, redaction and the Check Redaction tool. It is loaded in `src/core/engines/wasm/wasmLoader.ts`.

## Everything that is in the app

| Part | Licence |
|---|---|
| [mupdf](https://www.npmjs.com/package/mupdf) | AGPL-3.0-or-later |
| [pdf-lib](https://www.npmjs.com/package/pdf-lib), [@pdf-lib/fontkit](https://www.npmjs.com/package/@pdf-lib/fontkit) | MIT |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) | Apache-2.0 |
| Its two decoders for scanned pictures, from [OpenJPEG](https://www.openjpeg.org/) and [PDFium](https://pdfium.googlesource.com/pdfium/) | BSD-2-Clause and BSD-3-Clause |
| [tesseract.js](https://www.npmjs.com/package/tesseract.js), tesseract.js-core and the language files | Apache-2.0 |
| [react](https://www.npmjs.com/package/react), react-dom, [fflate](https://www.npmjs.com/package/fflate) | MIT |
| DM Sans and Alexandria fonts | SIL Open Font License 1.1 |
| The rules for Arabic text in Fix Arabic Direction, from [Fixer](https://github.com/jssrom/fixer/tree/main/rules) by Jalal Al-Rashdi | CC BY 4.0 (the rules only; the code here is written for this app) |
| DejaVu Sans font | Bitstream Vera licence and public domain changes ([text](../public/fonts/DejaVuSans-LICENSE.txt)) |
| Cairo font, a smaller copy used for Urdu | SIL Open Font License 1.1 ([text](../public/fonts/Cairo-OFL.txt)) |
