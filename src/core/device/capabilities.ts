import type { DeviceCapabilities } from '../types';

function detectIOSSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const isWebKit = /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIOS && isWebKit;
}

function detectMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

function detectOPFSSupport(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'storage' in navigator &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

export function getDeviceCapabilities(): DeviceCapabilities {
  const isMobile = detectMobile();
  const isIOSSafari = detectIOSSafari();
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 2;

  const maxWorkers = isMobile ? 1 : Math.max(1, Math.min(4, hardwareConcurrency - 1));
  const opfsThresholdBytes = isMobile ? 20 * 1024 * 1024 : 50 * 1024 * 1024;
  const thumbnailCacheLimit = isIOSSafari ? 24 : isMobile ? 36 : 96;

  return {
    isMobile,
    isIOSSafari,
    hardwareConcurrency,
    maxWorkers,
    supportsOPFS: detectOPFSSupport(),
    opfsThresholdBytes,
    thumbnailCacheLimit,
  };
}
