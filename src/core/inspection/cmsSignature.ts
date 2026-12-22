/**
 * Checks the cryptographic signature inside a PDF signature (CMS / PKCS#7 SignedData, RFC 5652)
 * with the browser's own WebCrypto.
 *
 * Comparing the file's hash with the hash written in the signature is not enough: whoever changes the
 * file can write the new hash there too. The hash list is itself signed with the signer's private key,
 * so that signature has to be verified with the public key in the certificate.
 */

export type CmsVerdict = 'valid' | 'invalid' | 'unsupported';

export interface CmsCheck {
  readonly verdict: CmsVerdict;
  /** Hash used over the file, e.g. "SHA-256". */
  readonly digestAlgorithm: string | null;
  /** Common name in the signer's certificate. */
  readonly signerName: string | null;
  /** The signer issued the certificate to themselves, so anyone could have made it. */
  readonly selfIssued: boolean | null;
}

interface DerNode {
  readonly tag: number;
  /** Whole element, header included. */
  readonly raw: Uint8Array;
  readonly body: Uint8Array;
}

class UnsupportedCms extends Error {}

function readNode(der: Uint8Array, at: number): { readonly node: DerNode; readonly next: number } {
  const tag = der[at];
  const first = der[at + 1];
  if (tag === undefined || first === undefined || (tag & 0x1f) === 0x1f) throw new UnsupportedCms('tag');
  let length = first;
  let header = 2;
  if (first === 0x80) throw new UnsupportedCms('indefinite length');
  if (first > 0x80) {
    const n = first & 0x7f;
    if (n > 4) throw new UnsupportedCms('length');
    length = 0;
    for (let i = 0; i < n; i += 1) length = length * 256 + (der[at + 2 + i] ?? 0);
    header = 2 + n;
  }
  const end = at + header + length;
  if (end > der.length) throw new UnsupportedCms('truncated');
  return { node: { tag, raw: der.subarray(at, end), body: der.subarray(at + header, end) }, next: end };
}

function children(node: DerNode): readonly DerNode[] {
  const out: DerNode[] = [];
  let at = 0;
  while (at < node.body.length) {
    const { node: child, next } = readNode(node.body, at);
    out.push(child);
    at = next;
  }
  return out;
}

function need(node: DerNode | undefined, tag?: number): DerNode {
  if (node === undefined || (tag !== undefined && node.tag !== tag)) throw new UnsupportedCms('structure');
  return node;
}

function oidOf(node: DerNode | undefined): string {
  const body = need(node, 0x06).body;
  const first = body[0] ?? 0;
  const parts = [Math.min(2, Math.floor(first / 40)), first >= 80 ? first - 80 : first % 40];
  let value = 0;
  for (const byte of body.subarray(1)) {
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join('.');
}

const HASH_BY_OID: Readonly<Record<string, string>> = {
  '1.3.14.3.2.26': 'SHA-1',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
};
const RSA_WITH_HASH: Readonly<Record<string, string>> = {
  '1.2.840.113549.1.1.5': 'SHA-1',
  '1.2.840.113549.1.1.11': 'SHA-256',
  '1.2.840.113549.1.1.12': 'SHA-384',
  '1.2.840.113549.1.1.13': 'SHA-512',
};
const ECDSA_WITH_HASH: Readonly<Record<string, string>> = {
  '1.2.840.10045.4.1': 'SHA-1',
  '1.2.840.10045.4.3.2': 'SHA-256',
  '1.2.840.10045.4.3.3': 'SHA-384',
  '1.2.840.10045.4.3.4': 'SHA-512',
};
const CURVES: Readonly<Record<string, { readonly name: string; readonly bytes: number }>> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', bytes: 32 },
  '1.3.132.0.34': { name: 'P-384', bytes: 48 },
  '1.3.132.0.35': { name: 'P-521', bytes: 66 },
};
const OID = {
  signedData: '1.2.840.113549.1.7.2',
  messageDigest: '1.2.840.113549.1.9.4',
  timestampInfo: '1.2.840.113549.1.9.16.1.4',
  rsa: '1.2.840.113549.1.1.1',
  rsaPss: '1.2.840.113549.1.1.10',
  ecKey: '1.2.840.10045.2.1',
  subjectKeyId: '2.5.29.14',
  commonName: '2.5.4.3',
} as const;

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** An own copy, because WebCrypto does not accept views on a shared buffer. */
function own(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

const hash = async (algorithm: string, data: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest(algorithm, own(data)));

interface Certificate {
  readonly issuer: DerNode;
  readonly serial: DerNode;
  readonly subject: DerNode;
  readonly publicKey: DerNode;
  readonly keyId: Uint8Array | null;
}

function parseCertificate(node: DerNode): Certificate {
  const tbs = children(need(children(node)[0], 0x30));
  const shift = tbs[0]?.tag === 0xa0 ? 1 : 0; // explicit version
  let keyId: Uint8Array | null = null;
  const extensions = tbs.find((n) => n.tag === 0xa3);
  if (extensions !== undefined) {
    for (const ext of children(need(children(extensions)[0], 0x30))) {
      const parts = children(ext);
      if (oidOf(parts[0]) === OID.subjectKeyId) keyId = readNode(need(parts.at(-1), 0x04).body, 0).node.body;
    }
  }
  return {
    serial: need(tbs[shift], 0x02),
    issuer: need(tbs[shift + 2], 0x30),
    subject: need(tbs[shift + 4], 0x30),
    publicKey: need(tbs[shift + 5], 0x30),
    keyId,
  };
}

function commonNameOf(name: DerNode): string | null {
  for (const set of children(name)) {
    for (const pair of children(set)) {
      const [type, value] = children(pair);
      if (value === undefined || oidOf(type) !== OID.commonName) continue;
      const encoding = value.tag === 0x1e ? 'utf-16be' : value.tag === 0x14 ? 'latin1' : 'utf-8';
      const text = new TextDecoder(encoding).decode(own(value.body)).trim();
      if (text.length > 0) return text;
    }
  }
  return null;
}

/** ECDSA signatures are stored as two numbers; WebCrypto wants them padded and joined. */
function joinEcdsaNumbers(signature: Uint8Array, size: number): Uint8Array {
  const [r, s] = children(readNode(signature, 0).node);
  const out = new Uint8Array(size * 2);
  [r, s].forEach((num, i) => {
    let v = need(num, 0x02).body;
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    if (v.length > size) throw new UnsupportedCms('ecdsa number');
    out.set(v, size * (i + 1) - v.length);
  });
  return out;
}

async function verifyWithKey(publicKey: DerNode, algorithm: DerNode, digestName: string, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  const [algOid, params] = children(algorithm);
  const alg = oidOf(algOid);
  const spki = own(publicKey.raw);

  if (alg === OID.rsa || alg in RSA_WITH_HASH) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: RSA_WITH_HASH[alg] ?? digestName }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, own(signature), own(data));
  }
  if (alg === OID.rsaPss) {
    let hashName = 'SHA-1';
    let saltLength = 20;
    for (const part of params?.tag === 0x30 ? children(params) : []) {
      if (part.tag === 0xa0) hashName = HASH_BY_OID[oidOf(children(need(children(part)[0], 0x30))[0])] ?? '';
      if (part.tag === 0xa2) saltLength = need(children(part)[0], 0x02).body.reduce((n, b) => n * 256 + b, 0);
    }
    if (hashName === '') throw new UnsupportedCms('pss hash');
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSA-PSS', hash: hashName }, false, ['verify']);
    return crypto.subtle.verify({ name: 'RSA-PSS', saltLength }, key, own(signature), own(data));
  }
  if (alg === OID.ecKey || alg in ECDSA_WITH_HASH) {
    const curve = CURVES[oidOf(children(need(children(publicKey)[0], 0x30))[1])];
    if (curve === undefined) throw new UnsupportedCms('curve');
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: curve.name }, false, ['verify']);
    const joined = joinEcdsaNumbers(signature, curve.bytes);
    return crypto.subtle.verify({ name: 'ECDSA', hash: ECDSA_WITH_HASH[alg] ?? digestName }, key, own(joined), own(data));
  }
  throw new UnsupportedCms('algorithm');
}

/** `signedBytes` is the part of the file the signature covers. */
export async function checkCmsSignature(der: Uint8Array, signedBytes: Uint8Array): Promise<CmsCheck> {
  let digestAlgorithm: string | null = null;
  let signerName: string | null = null;
  let selfIssued: boolean | null = null;
  const result = (verdict: CmsVerdict): CmsCheck => ({ verdict, digestAlgorithm, signerName, selfIssued });

  try {
    const [contentType, wrapped] = children(readNode(der, 0).node);
    if (oidOf(contentType) !== OID.signedData) return result('unsupported');
    const parts = children(need(children(need(wrapped, 0xa0))[0], 0x30));
    const content = children(need(parts[2], 0x30));
    const certificates = parts.filter((p) => p.tag === 0xa0).flatMap(children).filter((n) => n.tag === 0x30).map(parseCertificate);
    const signer = children(need(children(need(parts.at(-1), 0x31))[0], 0x30));

    const sid = need(signer[1]);
    const certificate = certificates.find((c) => {
      if (sid.tag === 0x80) return c.keyId !== null && same(c.keyId, sid.body);
      const [issuer, serial] = children(sid);
      return issuer !== undefined && serial !== undefined && same(issuer.raw, c.issuer.raw) && same(serial.raw, c.serial.raw);
    });
    if (certificate === undefined) return result('unsupported');
    signerName = commonNameOf(certificate.subject);
    selfIssued = same(certificate.issuer.raw, certificate.subject.raw);

    const digestName = HASH_BY_OID[oidOf(children(need(signer[2], 0x30))[0])];
    if (digestName === undefined) return result('unsupported');
    digestAlgorithm = digestName;

    // Usually the file itself is what was signed. Older signatures and time stamps sign a small
    // record that holds the file's hash, so check that hash and go on with the record.
    let signedContent = signedBytes;
    const embedded = content[1] !== undefined ? need(children(content[1])[0], 0x04).body : null;
    if (embedded !== null && embedded.length > 0) {
      if (oidOf(content[0]) === OID.timestampInfo) {
        const imprint = children(need(children(readNode(embedded, 0).node)[2], 0x30));
        const imprintHash = HASH_BY_OID[oidOf(children(need(imprint[0], 0x30))[0])];
        if (imprintHash === undefined) return result('unsupported');
        if (!same(await hash(imprintHash, signedBytes), need(imprint[1], 0x04).body)) return result('invalid');
      } else if (!same(await hash('SHA-1', signedBytes), embedded)) {
        return result('invalid');
      }
      signedContent = embedded;
    }

    const attributes = signer[3]?.tag === 0xa0 ? signer[3] : undefined;
    const algorithm = need(signer[attributes === undefined ? 3 : 4], 0x30);
    const signature = need(signer[attributes === undefined ? 4 : 5], 0x04).body;
    let signedData = signedContent;
    if (attributes !== undefined) {
      const digestAttribute = children(attributes).map(children).find((a) => oidOf(a[0]) === OID.messageDigest);
      const written = need(children(need(digestAttribute?.[1], 0x31))[0], 0x04).body;
      if (!same(await hash(digestName, signedContent), written)) return result('invalid');
      // The list is signed as a plain SET, not with the tag it has inside the signature.
      signedData = own(attributes.raw);
      signedData[0] = 0x31;
    }
    return result((await verifyWithKey(certificate.publicKey, algorithm, digestName, signature, signedData)) ? 'valid' : 'invalid');
  } catch {
    // Not a form this checker reads (or an algorithm the browser lacks): say so, never guess.
    return result('unsupported');
  }
}
