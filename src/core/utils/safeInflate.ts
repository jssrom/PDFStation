import { Unzlib } from 'fflate';

export const MAX_SAFE_CONTENT_STREAM_BYTES = 16 * 1024 * 1024;
export const MAX_SAFE_IMAGE_DEFLATE_BYTES = 64 * 1024 * 1024;

/**
 * Bounded streaming zlib decompression that aborts cleanly if a malicious FlateDecode PDF
 * stream attempts a decompression bomb beyond `maxOutputBytes`.
 */
export function safeUnzlibSync(
  compressed: Uint8Array,
  maxOutputBytes = MAX_SAFE_CONTENT_STREAM_BYTES,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  // Held in an object so TypeScript does not narrow it to `false`: the callback sets it.
  const state = { overflowed: false };

  const inflator = new Unzlib((chunk) => {
    total += chunk.byteLength;
    if (total > maxOutputBytes) {
      state.overflowed = true;
      return;
    }
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    chunks.push(copy);
  });

  inflator.push(compressed, true);
  if (state.overflowed) {
    throw new Error(`Decompressed PDF stream exceeded safety ceiling (${String(maxOutputBytes)} bytes).`);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
