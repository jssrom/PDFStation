# خطوتان لا يستطيع أحد غيرك إتمامهما

## 1. تسجيل الموقع في Google

الهدف: أن تظهر صفحات الموقع في بحث Google، وأن ترى ما يبحث عنه الناس. تحتاج نحو عشر دقائق ومتصفحاً فقط.

1. افتح <https://search.google.com/search-console> وسجّل الدخول بحسابك في Google.
2. اختر **URL prefix** (بادئة عنوان URL)، واكتب هذا العنوان كما هو، مع الشرطة الأخيرة:
   `https://jssrom.github.io/PDFStation/`
   لا تختر Domain، لأن النطاق `github.io` ليس ملكك.
3. اختر طريقة التحقق **HTML file**، ونزّل الملف الذي يبدأ اسمه بـ `google`.
4. في GitHub افتح المجلد `public` في المشروع، ثم **Add file** ثم **Upload files**، وارفع الملف كما هو دون تغيير اسمه.
5. انتظر دقائق حتى يُنشر الموقع، ثم اضغط **Verify** في صفحة Google. لا تحذف الملف بعد ذلك.
6. من القائمة اختر **Sitemaps**، واكتب `sitemap.xml` واضغط **Submit**.
7. من **URL inspection** (فحص عنوان URL) الصق هذه العناوين واحداً بعد الآخر، واضغط **Request indexing**:
   - `https://jssrom.github.io/PDFStation/ar/`
   - `https://jssrom.github.io/PDFStation/ar/answers/`
   - `https://jssrom.github.io/PDFStation/ar/answers/arabic-reversed-in-pdf/`
   - `https://jssrom.github.io/PDFStation/ar/answers/pdf-under-2-mb/`

قد يمر من أيام إلى أسابيع قبل أن تظهر الصفحات. ولا يضمن أحد ترتيبها.

الملف ليس سراً، فلا بأس أن يكون في مشروع مفتوح.

## 2. مفتاح تطبيق أندرويد

التطبيق جاهز ومجرّب، ويظهر في قائمة «مشاركة» على الهاتف. ينقصه توقيعك فقط: لا يثبّت أندرويد تطبيقاً بلا توقيع.

### إن كان عندك المفتاح الذي صُنع في 24 ديسمبر 2026

انتقل إلى «أضف السرّين إلى GitHub».

### إن لم يكن عندك

اصنع مفتاحاً على حاسوبك. تحتاج Java، وعلى Windows افتح Git Bash:

```sh
scripts/make-android-key.sh
```

يصنع هذا مجلداً اسمه `pdf-station-key` فيه أربعة ملفات. انسخ محتوى `signing-certificate.sha256` إلى الملف `android/signing-certificate.sha256` في المشروع. لم يُنشر أي تطبيق بعد، فلا ضرر من تغيير المفتاح الآن. بعد أول نشر لا تغيّره أبداً.

### أضف السرّين إلى GitHub

1. افتح المشروع في GitHub، ثم **Settings** ثم **Secrets and variables** ثم **Actions**.
2. اضغط **New repository secret** وأضف:

   | الاسم | المحتوى |
   | --- | --- |
   | `ANDROID_KEYSTORE_BASE64` | محتوى الملف `ANDROID_KEYSTORE_BASE64.txt` |
   | `ANDROID_KEYSTORE_PASSWORD` | محتوى الملف `ANDROID_KEYSTORE_PASSWORD.txt` |

3. احفظ `key.p12` وكلمة المرور في مكان آمن خارج الحاسوب. إن ضاعا فلن تستطيع تحديث التطبيق.

لا ترسل المفتاح ولا كلمة المرور في محادثة أو بريد، ولا تضعهما في المشروع.

بعد ذلك يحمل كل إصدار جديد ملفاً اسمه `PDF-Station-Android.apk` في صفحة **Releases**.

### هل أنشره في Google Play؟

هذا قرار آخر. يحتاج حساب مطوّر مدفوعاً باسمك. ويستعمل المشروع مكتبة MuPDF برخصة AGPL، فاقرأ `docs/LICENCES.md` قبل أن تقرر.
