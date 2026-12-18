import type { DeviceCapabilities } from '../types';

function detectIPad(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function detectIOSSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || detectIPad();
  const isWebKit = /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIOS && isWebKit;
}

function detectMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || detectIPad();
}

function detectOPFSSupport(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'storage' in navigator &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

/**
 * Caps requested rasterization DPI on mobile/older iPhones so the ~10.4 MB MuPDF WASM heap
 * plus page pixel buffers stay safely within iOS WebKit memory ceilings.
 */
export function clampRenderDpiForDevice(requestedDpi: number, caps: Pick<DeviceCapabilities, 'maxRenderDpi'>): number {
  const safeReq = Number.isFinite(requestedDpi) && requestedDpi > 0 ? requestedDpi : 150;
  return Math.min(safeReq, caps.maxRenderDpi);
}

export function getDeviceCapabilities(): DeviceCapabilities {
  const isIpad = detectIPad();
  const isMobile = detectMobile();
  const isIOSSafari = detectIOSSafari();
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 2;

  const maxWorkers = isMobile ? 1 : Math.max(1, Math.min(4, hardwareConcurrency - 1));
  const opfsThresholdBytes = isMobile ? 20 * 1024 * 1024 : 50 * 1024 * 1024;
  const thumbnailCacheLimit = isIOSSafari ? 24 : isMobile ? 36 : 96;
  const maxRenderDpi = isIOSSafari && !isIpad ? 150 : isMobile ? 200 : 300;

  return {
    isMobile,
    isIOSSafari,
    isIpad,
    hardwareConcurrency,
    maxWorkers,
    maxRenderDpi,
    supportsOPFS: detectOPFSSupport(),
    opfsThresholdBytes,
    thumbnailCacheLimit,
  };
}
