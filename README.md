# PDF Station · محطة PDF

**Private PDF tools in Arabic and English. They run inside your browser, so your files never leave your device.**

### [Open PDF Station →](https://jssrom.github.io/PDFStation/)

No sign-up, no upload, no limits, no watermark. [اقرأ بالعربية](#بالعربية)

![PDF Station on a phone: the home page in English and in Arabic, and Check Redaction warning about hidden text in a file](./docs/images/phones.png)

## What you can do with it

- **Everyday:** merge, split, compress, organise pages, sign, fill in, convert to Word, Excel, PowerPoint or pictures.
- **Before you send a file:** [Check Redaction](https://jssrom.github.io/PDFStation/?tool=check-redaction) tells you whether text is still there under the black boxes, and removes it for good.
- **Arabic that works:** text comes out in the right order, broken letters are repaired, pages that start on the left are put right, and scanned Arabic pages become searchable.
- **Study, teaching and print:** handouts, exam sheets, marking, booklets, and checks for print shops.

There are more than 130 tools. It works on phones and computers, and also offline after the first visit.

## Is it really private?

You don't have to take our word for it:

1. Open a tool, switch off your internet connection, and use it. It still works.
2. Or open your browser's network view while a tool runs. No file goes out.
3. The page itself tells the browser not to connect anywhere else ([see the rule](./vite.config.ts)), and the code is all here.

There is one download, and only if you ask for it: reading text in scans needs language files, which are fetched once from jsDelivr. Your file is not sent anywhere for that either. [Privacy policy](./PRIVACY.md) · [Security](./SECURITY.md)

## Run it yourself

```bash
git clone https://github.com/jssrom/PDFStation.git
cd PDFStation
npm ci
npm run dev
```

For your school, office or home server, there is a Docker image with strict security headers: see [Hosting it yourself](./docs/SELF_HOSTING.md).

## Help build it

- [Starter tasks](./docs/STARTER_TASKS.md): small jobs, each with the files to look at
- [Add a tool](./docs/ADDING_A_TOOL.md): the way from an idea to a working tool
- [How it is built](./docs/ARCHITECTURE.md) · [Contributing](./CONTRIBUTING.md) · [Code of conduct](./CODE_OF_CONDUCT.md)

Built with React, TypeScript, [MuPDF](https://mupdf.com), [pdf-lib](https://pdf-lib.js.org), [PDF.js](https://mozilla.github.io/pdf.js/) and [Tesseract](https://github.com/naptha/tesseract.js), all inside Web Workers.

## Licence

The code in this repository is under the [MIT licence](./LICENSE). The finished app also contains MuPDF, which is under the AGPL, and that matters if you want to publish your own version: read [the licence notes](./docs/LICENCES.md).

---

<div dir="rtl">

## بالعربية

**أدوات PDF خاصة بالعربية والإنجليزية، تعمل داخل متصفحك، فلا تغادر ملفاتك جهازك.**

### [افتح محطة PDF ←](https://jssrom.github.io/PDFStation/)

بلا تسجيل، ولا رفع للملفات، ولا حدود، ولا علامة مائية.

- **كل يوم:** دمج وتقسيم وضغط وترتيب الصفحات وتوقيع وتعبئة، وتحويل إلى وورد أو صور.
- **قبل أن ترسل ملفاً:** [فحص الطمس](https://jssrom.github.io/PDFStation/?tool=check-redaction) يخبرك هل ما زال النص موجوداً تحت المربعات السوداء، ويحذفه نهائياً.
- **عربية سليمة:** يخرج النص بترتيبه الصحيح، وتُصلَح الحروف المقطّعة، وتعود الصفحات التي تبدأ من اليسار إلى اليمين، وتصبح الصفحات الممسوحة قابلة للبحث.
- **للدراسة والتدريس والطباعة:** ملخصات وأوراق اختبار وتصحيح وكتيبات.

فيها أكثر من 130 أداة، وتعمل على الهاتف والحاسوب، وحتى دون إنترنت بعد أول زيارة.

</div>
