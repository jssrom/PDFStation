import { PdfToolboxDomainError } from '../../errors';

/**
 * Feature 10: Pure TypeScript, zero-dependency, 100% offline ISO/IEC 18004 QR Code encoder
 * (Byte mode, Error Correction Level L, Versions 1–5 supporting up to 106 UTF-8 bytes).
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly eccCodewords: number;
  readonly alignmentCenters: readonly number[];
}

// Single-block ECC-L specs for Versions 1-5 (up to 106 UTF-8 bytes)
const QR_SPECS: readonly QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, eccCodewords: 7, alignmentCenters: [] },
  { version: 2, size: 25, dataCodewords: 34, eccCodewords: 10, alignmentCenters: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, eccCodewords: 15, alignmentCenters: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, eccCodewords: 20, alignmentCenters: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, eccCodewords: 26, alignmentCenters: [6, 30] },
];

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, root);
    }
    poly = next;
  }
  return poly;
}

function computeReedSolomon(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = buildRsGenerator(eccLen);
  const msg = new Uint8Array(data.length + eccLen);
  msg.set(data);

  for (let i = 0; i < data.length; i += 1) {
    const factor = msg[i] ?? 0;
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      msg[i + j] = (msg[i + j] ?? 0) ^ gfMul(gen[j] ?? 0, factor);
    }
  }
  return msg.slice(data.length);
}

function selectSpec(byteLength: number): QrVersionSpec {
  // Byte mode overhead: 4 bits mode + 8 bits count + 4 bits terminator = 2 bytes
  for (const spec of QR_SPECS) {
    if (byteLength + 2 <= spec.dataCodewords) {
      return spec;
    }
  }
  throw new PdfToolboxDomainError(
    'UNKNOWN_PROCESSING_ERROR',
    `QR payload is too long (${String(byteLength)} bytes; max 106 UTF-8 bytes). Shorten the link or text.`,
  );
}

function encodeDataBits(payloadBytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const maxPayload = spec.dataCodewords - 2;
  const trimmed = payloadBytes.slice(0, maxPayload);
  const bits: number[] = [];

  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode 0100 (Byte mode) + 8-bit length + UTF-8 bytes
  pushBits(0b0100, 4);
  pushBits(trimmed.length, 8);
  for (const byte of trimmed) {
    pushBits(byte, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.dataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length && byteIdx < spec.dataCodewords; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k += 1) {
      b = (b << 1) | (bits[i + k] ?? 0);
    }
    codewords[byteIdx] = b;
    byteIdx += 1;
  }

  const padBytes = [0xec, 0x11] as const;
  let padIdx = 0;
  while (byteIdx < spec.dataCodewords) {
    codewords[byteIdx] = padBytes[padIdx % 2] ?? 0xec;
    byteIdx += 1;
    padIdx += 1;
  }

  return codewords;
}

export interface QrMatrix {
  readonly size: number;
  readonly modules: readonly (readonly boolean[])[];
}

export function generateQrMatrix(text: string): QrMatrix {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Enter a URL or text to encode as a QR code.');
  }
  const rawBytes = new TextEncoder().encode(trimmed);
  const spec = selectSpec(rawBytes.byteLength);
  const dataCodewords = encodeDataBits(rawBytes, spec);
  const eccCodewords = computeReedSolomon(dataCodewords, spec.eccCodewords);

  const allCodewords = new Uint8Array(dataCodewords.length + eccCodewords.length);
  allCodewords.set(dataCodewords, 0);
  allCodewords.set(eccCodewords, dataCodewords.length);

  const n = spec.size;
  const grid: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const reserved: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setModule = (row: number, col: number, dark: boolean, isFunction: boolean): void => {
    const r = grid[row];
    const rr = reserved[row];
    if (r === undefined || rr === undefined || col < 0 || col >= n) return;
    r[col] = dark;
    if (isFunction) rr[col] = true;
  };

  const placeFinder = (top: number, left: number): void => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const r = top + dy;
        const c = left + dx;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const onBorder = dy === 0 || dy === 6 || dx === 0 || dx === 6;
        const inCenter = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        setModule(r, c, inOuter && (onBorder || inCenter), true);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i += 1) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns (Version >= 2)
  for (const rCenter of spec.alignmentCenters) {
    for (const cCenter of spec.alignmentCenters) {
      if (reserved[rCenter]?.[cCenter] === true) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dy), Math.abs(dx));
          setModule(rCenter + dy, cCenter + dx, dist !== 1, true);
        }
      }
    }
  }

  // Reserve format info strips + dark module
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      setModule(8, i, false, true);
      setModule(i, 8, false, true);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setModule(8, n - 1 - i, false, true);
    setModule(n - 1 - i, 8, false, true);
  }
  setModule(n - 8, 8, true, true);

  // Place data bits in zig-zag columns with Mask 0 ((row + col) % 2 === 0)
  const bitStream: boolean[] = [];
  for (const byte of allCodewords) {
    for (let b = 7; b >= 0; b -= 1) {
      bitStream.push(((byte >> b) & 1) === 1);
    }
  }

  let bitIdx = 0;
  let upward = true;
  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol -= 1;
    for (let step = 0; step < n; step += 1) {
      const row = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const col = rightCol - dx;
        if (reserved[row]?.[col] === true) continue;
        const rawBit = bitStream[bitIdx] ?? false;
        bitIdx += 1;
        const masked = (row + col) % 2 === 0 ? !rawBit : rawBit;
        setModule(row, col, masked, false);
      }
    }
    upward = !upward;
  }

  // Format info for ECC-L (01) + Mask 0 (000) => precomputed 15-bit BCH + XOR 0x5412 = 0x77C4
  const formatBits = 0x77c4;
  const getFmt = (i: number): boolean => ((formatBits >> i) & 1) === 1;

  for (let i = 0; i <= 5; i += 1) setModule(8, i, getFmt(14 - i), true);
  setModule(8, 7, getFmt(8), true);
  setModule(8, 8, getFmt(7), true);
  setModule(7, 8, getFmt(6), true);
  for (let i = 0; i <= 5; i += 1) setModule(5 - i, 8, getFmt(5 - i), true);

  for (let i = 0; i < 8; i += 1) setModule(8, n - 8 + i, getFmt(7 - i), true);
  for (let i = 0; i < 7; i += 1) setModule(n - 1 - i, 8, getFmt(14 - i), true);

  return { size: n, modules: grid };
}
