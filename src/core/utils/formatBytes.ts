/**
 * The one way the app writes a file size. 1 MB is 1,000,000 bytes, as on phones, Macs and in the
 * limits of websites ("up to 2 MB"), so the same file never shows two different sizes.
 */
export function formatBytes(bytes: number): string {
  const n = Math.max(0, bytes);
  if (n < 1000) return `${String(Math.round(n))} B`;
  if (n < 999_500) return `${n < 9950 ? String(Number((n / 1000).toFixed(1))) : String(Math.round(n / 1000))} KB`;
  return `${String(Number((n / 1_000_000).toFixed(n < 99_500_000 ? 2 : 0)))} MB`;
}
