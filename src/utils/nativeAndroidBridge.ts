// Typed wrapper for FileWorks native Android bridge injected on Capacitor APK MainActivity.
// Gracefully falls back on standard Web/PWA browsers without requiring external plugins.

export interface NativeAndroidBridge {
  triggerHaptic?: (kind: string) => void;
  setStatusBarTheme?: (isDark: boolean) => void;
  saveToDownloads?: (base64Data: string, fileName: string, mimeType: string) => string;
  beginSaveDownload?: (transferId: string) => string;
  appendSaveChunk?: (transferId: string, base64Chunk: string) => string;
  finishSaveDownload?: (transferId: string, fileName: string, mimeType: string) => string;
  finishShareFile?: (transferId: string, fileName: string, mimeType: string) => string;
  shareFile?: (base64Data: string, fileName: string, mimeType: string) => string;
  exitApp?: () => void;
}

declare global {
  interface Window {
    FileWorksNative?: NativeAndroidBridge;
    __fileworksHandleBack?: () => 'handled' | 'exit';
  }
}

function getBridge(): NativeAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  return window.FileWorksNative || null;
}

export function isNativeAndroidBridgeAvailable(): boolean {
  return Boolean(getBridge());
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x6000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode.apply(null, Array.from(slice)));
  }
  return btoa(parts.join(''));
}

export function triggerNativeHaptic(kind: 'tap' | 'tick' | 'success' | 'warning' = 'tap'): void {
  try {
    const bridge = getBridge();
    if (bridge?.triggerHaptic) {
      bridge.triggerHaptic(kind);
    }
  } catch {
    // No-op on unsupported environments
  }
}

export function syncNativeSystemBars(isDark: boolean): void {
  if (typeof document !== 'undefined') {
    const themeColor = isDark ? '#0B1120' : '#F6F8FB';
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length > 0) {
      metas.forEach((m) => {
        if (!m.getAttribute('media')) {
          m.setAttribute('content', themeColor);
        }
      });
    }
  }
  try {
    const bridge = getBridge();
    if (bridge?.setStatusBarTheme) {
      bridge.setStatusBarTheme(Boolean(isDark));
    }
  } catch {
    // Ignore on web
  }
}

export function sanitizeDownloadFilename(rawName: string, fallbackName = 'fileworks_output'): string {
  const cleaned = String(rawName || '')
    .replace(/[/\\:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[._]+/, '');
  if (!cleaned) return fallbackName;
  if (cleaned.length <= 160) return cleaned;
  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx > 0 && cleaned.length - dotIdx <= 12) {
    const ext = cleaned.slice(dotIdx);
    return `${cleaned.slice(0, 160 - ext.length)}${ext}`;
  }
  return cleaned.slice(0, 160);
}

const CHUNKED_DOWNLOAD_THRESHOLD_BYTES = 450 * 1024;
const RAW_CHUNK_SIZE_BYTES = 384 * 1024; // Divisible by 3; Base64 <= 512 KB well below Android Binder 1 MB limit

async function streamChunksToAndroidBridge(
  bridge: NativeAndroidBridge,
  bytes: Uint8Array
): Promise<string | null> {
  if (!bridge.beginSaveDownload || !bridge.appendSaveChunk) return null;
  const transferId = `fw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const initRes = JSON.parse(bridge.beginSaveDownload(transferId) || '{}') as { ok?: boolean };
  if (!initRes.ok) return null;
  for (let offset = 0; offset < bytes.length; offset += RAW_CHUNK_SIZE_BYTES) {
    const chunkSlice = bytes.subarray(
      offset,
      Math.min(bytes.length, offset + RAW_CHUNK_SIZE_BYTES)
    );
    const chunkRes = JSON.parse(
      bridge.appendSaveChunk(transferId, uint8ArrayToBase64(chunkSlice)) || '{}'
    ) as { ok?: boolean };
    if (!chunkRes.ok) return null;
  }
  return transferId;
}

export async function saveBytesNativelyOrDownload(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<{ ok: boolean; savedLocation?: string; mode: 'android-downloads' | 'web-download' }> {
  const safeFileName = sanitizeDownloadFilename(fileName);
  const bridge = getBridge();
  if (
    bridge &&
    bytes.byteLength > CHUNKED_DOWNLOAD_THRESHOLD_BYTES &&
    bridge.beginSaveDownload &&
    bridge.appendSaveChunk &&
    bridge.finishSaveDownload
  ) {
    try {
      const transferId = await streamChunksToAndroidBridge(bridge, bytes);
      if (transferId) {
        const finalParsed = JSON.parse(
          bridge.finishSaveDownload(transferId, safeFileName, mimeType) || '{}'
        ) as { ok?: boolean; location?: string };
        if (finalParsed.ok) {
          triggerNativeHaptic('success');
          return {
            ok: true,
            savedLocation: finalParsed.location || `Downloads/FileWorks/${safeFileName}`,
            mode: 'android-downloads',
          };
        }
      }
    } catch {
      // Fall back to direct saveToDownloads or browser download below
    }
  }

  if (bridge?.saveToDownloads && bytes.byteLength <= CHUNKED_DOWNLOAD_THRESHOLD_BYTES) {
    try {
      const b64 = uint8ArrayToBase64(bytes);
      const rawRes = bridge.saveToDownloads(b64, safeFileName, mimeType);
      const parsed = JSON.parse(rawRes || '{}') as { ok?: boolean; location?: string };
      if (parsed.ok) {
        triggerNativeHaptic('success');
        return {
          ok: true,
          savedLocation: parsed.location || `Downloads/FileWorks/${safeFileName}`,
          mode: 'android-downloads',
        };
      }
    } catch {
      // Fall back to standard browser blob download below
    }
  }

  const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
  return { ok: true, mode: 'web-download' };
}

export async function shareFileNativelyOrWeb(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
  shareText: string
): Promise<'native-android' | 'web-files' | 'web-text' | 'unsupported' | 'aborted'> {
  const safeFileName = sanitizeDownloadFilename(fileName);
  const bridge = getBridge();
  if (
    bridge &&
    bytes.byteLength > CHUNKED_DOWNLOAD_THRESHOLD_BYTES &&
    bridge.beginSaveDownload &&
    bridge.appendSaveChunk &&
    bridge.finishShareFile
  ) {
    try {
      const transferId = await streamChunksToAndroidBridge(bridge, bytes);
      if (transferId) {
        const finalParsed = JSON.parse(
          bridge.finishShareFile(transferId, safeFileName, mimeType) || '{}'
        ) as { ok?: boolean };
        if (finalParsed.ok) {
          triggerNativeHaptic('tap');
          return 'native-android';
        }
      }
    } catch {
      // Fall back below
    }
  }

  if (bridge?.shareFile && bytes.byteLength <= CHUNKED_DOWNLOAD_THRESHOLD_BYTES) {
    try {
      const b64 = uint8ArrayToBase64(bytes);
      const rawRes = bridge.shareFile(b64, safeFileName, mimeType);
      const parsed = JSON.parse(rawRes || '{}') as { ok?: boolean };
      if (parsed.ok) {
        triggerNativeHaptic('tap');
        return 'native-android';
      }
    } catch {
      // Fallback to Web Share API
    }
  }

  try {
    const file = new File([bytes as unknown as BlobPart], safeFileName, { type: mimeType });
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: `FileWorks — ${safeFileName}`,
          text: shareText,
        });
        return 'web-files';
      }
      await navigator.share({
        title: `FileWorks — ${safeFileName}`,
        text: shareText,
      });
      return 'web-text';
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') return 'aborted';
  }
  return 'unsupported';
}
