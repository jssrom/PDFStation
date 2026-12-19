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

export interface NativeOsBridgeStatus {
  readonly runtime: 'tauri-native' | 'web-pwa';
  readonly supportsFilesRotateAction: boolean;
  readonly supportsAndroidSharedBatch: boolean;
  readonly supportsProtectedTempCleanup: boolean;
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
