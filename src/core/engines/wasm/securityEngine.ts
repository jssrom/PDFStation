import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { PdfPermissions, SecurityOperation } from '../../types.v2';
import { generateSecureRandomPassword } from '../../utils/securityUtils';
import { loadMuPdfWasm } from './wasmLoader';

function toIndependentArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getSourceBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buffer = sourceBuffers[docId];
  if (buffer === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing source buffer for document: ${docId}`);
  return new Uint8Array(buffer);
}

function encodePermissionsBitmask(perms: PdfPermissions): number {
  let mask = 0;
  if (perms.allowPrinting) mask |= 1 << 2;
  if (perms.allowModifying) mask |= 1 << 3;
  if (perms.allowCopying) mask |= 1 << 4;
  if (perms.allowAnnotations) mask |= 1 << 5;
  return mask;
}

function validatePasswordCharacters(password: string, fieldLabel: string): string {
  if (/[,=]/.test(password)) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `${fieldLabel} cannot contain ',' or '=' characters.`);
  }
  return password;
}

export async function executeSecurityOperation(
  operation: SecurityOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
): Promise<readonly OutputArtifact[]> {
  const mupdf = await loadMuPdfWasm();
  const originalBytes = getSourceBytes(sourceBuffers, operation.documentId);
  const doc = mupdf.PDFDocument.openDocument(originalBytes, 'application/pdf');

  try {
    if (operation.tool === 'encrypt') {
      if (doc.needsPassword()) {
        throw new PdfToolboxDomainError('ENCRYPTED_PDF_REQUIRES_PASSWORD', 'Document is already password-protected.');
      }

      const userPw = validatePasswordCharacters(operation.userPassword, 'User password');
      const ownerPw =
        operation.ownerPassword.trim().length > 0
          ? validatePasswordCharacters(operation.ownerPassword, 'Owner password')
          : generateSecureRandomPassword(24);
      const permMask = encodePermissionsBitmask(operation.permissions);

      const options = [
        'encrypt=aes-256',
        `user-password=${userPw}`,
        `owner-password=${ownerPw}`,
        `permissions=${String(permMask)}`,
        'garbage=4',
        'compress',
      ].join(',');

      const out = doc.saveToBuffer(options).asUint8Array();
      return [{ fileName: operation.outputFileName, mimeType: 'application/pdf', byteLength: out.byteLength, buffer: toIndependentArrayBuffer(out) }];
    }

    if (doc.needsPassword()) {
      const authenticated = doc.authenticatePassword(operation.password);
      if (!authenticated) {
        throw new PdfToolboxDomainError('ENCRYPTED_PDF_REQUIRES_PASSWORD', 'Incorrect password provided.');
      }
    }

    const unlocked = doc.saveToBuffer('decrypt,garbage=4,compress').asUint8Array();
    return [{ fileName: operation.outputFileName, mimeType: 'application/pdf', byteLength: unlocked.byteLength, buffer: toIndependentArrayBuffer(unlocked) }];
  } finally {
    doc.destroy();
  }
}
