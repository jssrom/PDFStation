# Signed test PDFs

Made for this project with pyHanko and a self-signed test certificate ("Registrar Test Signer",
"Al Nakheel University (fictional)"). The signed page is `../arabic/chrome-exam-notice.pdf`.

| File | What it tests |
| --- | --- |
| `signed-self-signed.pdf` | One signature covering the whole file; reason in Arabic |
| `signed-then-changed.pdf` | The same file with an incremental update added after signing |
| `signed-content-altered.pdf` | One byte inside the signed range changed, so the digest no longer matches |
| `signed-hash-forged.pdf` | The page was changed and the hash inside the signature rewritten to match, without the key |
| `signed-rsa-chain.pdf` | RSA, certificate issued by a made-up authority; `/Name` says "A Bank Inc", the certificate says "Aisha Signer" |
| `signed-rsa-pss.pdf` | RSA-PSS with SHA-512 |
| `signed-ecdsa-pades.pdf` | ECDSA P-256, PAdES |
