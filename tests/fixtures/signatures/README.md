# Signed test PDFs

Made for this project with pyHanko and a self-signed test certificate ("Registrar Test Signer",
"Al Nakheel University (fictional)"). The signed page is `../arabic/chrome-exam-notice.pdf`.

| File | What it tests |
| --- | --- |
| `signed-self-signed.pdf` | One signature covering the whole file; reason in Arabic |
| `signed-then-changed.pdf` | The same file with an incremental update added after signing |
| `signed-content-altered.pdf` | One byte inside the signed range changed, so the digest no longer matches |
