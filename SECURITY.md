# Security Policy

## Privacy & Zero-Network Guarantee
PDFToolbox-WASM is architected so user documents never leave the device:
- Production builds enforce `Content-Security-Policy: connect-src 'none'`.
- All parsing, rendering, compression, and sanitization execute inside isolated Web Workers.
- Original file buffers are cloned before transfer and never mutated.

## Threat Model for Untrusted PDFs
- Every opened file is scanned via a zero-allocation chunked byte scanner for `/Sig`, `/ByteRange`, `/JS`, `/JavaScript`, `/OpenAction`, `/AA`, and `/Encrypt`.
- Explicit warnings appear before modifying digitally signed documents or files containing embedded scripts.

## Reporting a Vulnerability
Please report security issues privately via GitHub Security Advisories (`Security → Advisories → Report a vulnerability`).
