import { isTauriDesktopRuntime } from './tauriBatchBridge';

export interface NativeRotateFilesActionRequest {
  readonly filePath: string;
  readonly pageRange: string;
  readonly angleDegrees: 90 | 180 | 270;
  readonly destinationCopyName: string;
}

export interface NativeSharedBatchItem {
  readonly uri: string;
  readonly displayName: string;
  readonly orderIndex0: number;
}

export interface AppleVisionOcrCapabilities {
  readonly supported: boolean;
  readonly supportsArabic: boolean;
  readonly supportedLanguages: readonly string[];
  readonly engineName: string;
}

export interface AppleVisionOcrLine {
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface NativeOsBridgeStatus {
  readonly runtime: 'tauri-native' | 'web-pwa';
  readonly supportsFilesRotateAction: boolean;
  readonly supportsAndroidSharedBatch: boolean;
  readonly supportsProtectedTempCleanup: boolean;
  readonly supportsAppleVisionBridge: boolean;
}

interface TauriInvokeGlobal {
  readonly __TAURI__?: {
    readonly core?: {
      invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
}

export function getNativeOsBridgeStatus(): NativeOsBridgeStatus {
  const native = isTauriDesktopRuntime();
  return {
    runtime: native ? 'tauri-native' : 'web-pwa',
    supportsFilesRotateAction: native,
    supportsAndroidSharedBatch: native,
    supportsProtectedTempCleanup: native,
    supportsAppleVisionBridge: native,
  };
}

export async function invokeNativeFilesRotateAction(
  req: NativeRotateFilesActionRequest,
): Promise<{ readonly accepted: boolean; readonly destinationCopyName: string }> {
  const invoke = (globalThis as unknown as TauriInvokeGlobal).__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') {
    return { accepted: false, destinationCopyName: req.destinationCopyName };
  }
  return invoke<{ readonly accepted: boolean; readonly destinationCopyName: string }>('rotate_pages_files_action', {
    request: req,
  });
}

export async function invokeNativeProtectedTempCleanup(): Promise<{ readonly removedCount: number }> {
  const invoke = (globalThis as unknown as TauriInvokeGlobal).__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') {
    return { removedCount: 0 };
  }
  return invoke<{ readonly removedCount: number }>('cleanup_protected_temp_files');
}

export async function checkAppleVisionArabicSupport(): Promise<AppleVisionOcrCapabilities> {
  const invoke = (globalThis as unknown as TauriInvokeGlobal).__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') {
    return { supported: false, supportsArabic: false, supportedLanguages: [], engineName: 'Tesseract WASM' };
  }
  try {
    return await invoke<AppleVisionOcrCapabilities>('check_apple_vision_ocr_capabilities');
  } catch {
    return { supported: false, supportsArabic: false, supportedLanguages: [], engineName: 'Tesseract WASM' };
  }
}

export function selectOptimalOcrBackend(
  language: string,
  visionCaps: AppleVisionOcrCapabilities,
): 'apple-vision' | 'tesseract-wasm' {
  if (!visionCaps.supported) return 'tesseract-wasm';
  // It reads neither Persian nor Urdu.
  if (/fas|urd/.test(language)) return 'tesseract-wasm';
  const wantsArabic = language.toLowerCase().includes('ara');
  if (wantsArabic && !visionCaps.supportsArabic) return 'tesseract-wasm';
  return 'apple-vision';
}

export async function recognizePngWithAppleVision(input: {
  readonly pngBase64: string;
  readonly imageWidthPx: number;
  readonly imageHeightPx: number;
  readonly preferredLanguages: readonly string[];
}): Promise<readonly AppleVisionOcrLine[] | null> {
  const invoke = (globalThis as unknown as TauriInvokeGlobal).__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    return await invoke<readonly AppleVisionOcrLine[]>('recognize_image_with_apple_vision', {
      request: input,
    });
  } catch {
    return null;
  }
}
