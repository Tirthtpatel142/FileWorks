import JSZip from 'jszip';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { PDFDocument } from 'pdf-lib';
import { processRgbaBuffer } from './pixelShaderCore';
import {
  bytesToBinaryHexString,
  formatImageDataUriOutput,
  generateAsciiArtFromRgba,
  encodeLsbStegoRgba,
  decodeLsbStegoRgba,
  buildCode128SvgString,
} from './imageDataArtCodesEngine';
import { normalizeImageToolParams } from './toolParamAdapter';

export { processRgbaBuffer };

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number]
): void {
  if (typeof (ctx as any).roundRect === 'function') {
    (ctx as any).roundRect(x, y, w, h, radii);
    return;
  }
  const [rTL, rTR, rBR, rBL] = Array.isArray(radii)
    ? radii
    : [radii, radii, radii, radii];
  const maxR = Math.max(0, Math.min(w, h) / 2);
  const tl = Math.max(0, Math.min(maxR, rTL || 0));
  const tr = Math.max(0, Math.min(maxR, rTR || 0));
  const br = Math.max(0, Math.min(maxR, rBR || 0));
  const bl = Math.max(0, Math.min(maxR, rBL || 0));
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  else ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  else ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  else ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  else ctx.lineTo(x, y);
  ctx.closePath();
}

export interface IndividualOutputFile {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  previewUrl?: string;
  sizeBytes: number;
}

export interface ImageExecutionResult {
  outputDataUrl: string;
  outputBytes: Uint8Array;
  mimeType: string;
  fileName: string;
  width: number;
  height: number;
  summary: string;
  extraMeta?: Record<string, any>;
  individualFiles?: IndividualOutputFile[];
}

export interface AdditionalImageInput {
  name: string;
  dataUrl: string;
}

let workerReqCounter = 1;

export async function runPixelShaderInWorker(
  srcData: Uint8ClampedArray,
  width: number,
  height: number,
  toolId: string,
  params: Record<string, any> = {},
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<Uint8ClampedArray> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return processRgbaBuffer(srcData, width, height, toolId, params, onProgress);
  }

  return await new Promise<Uint8ClampedArray>((resolve, reject) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./pixelShaderWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // Safe fallback to chunked local execution if worker bundling unavailable
      setTimeout(() => {
        try {
          resolve(processRgbaBuffer(srcData, width, height, toolId, params, onProgress));
        } catch (err) {
          reject(err);
        }
      }, 0);
      return;
    }

    const reqId = workerReqCounter++;
    let settled = false;

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (worker) {
        worker.terminate();
        worker = null;
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (ev: MessageEvent<any>) => {
      const msg = ev.data;
      if (!msg || msg.id !== reqId) return;
      if (msg.type === 'progress') {
        onProgress?.(Number(msg.pct) || 0);
        return;
      }
      if (msg.type === 'done' && msg.buffer instanceof ArrayBuffer) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(new Uint8ClampedArray(msg.buffer));
        return;
      }
      if (msg.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(msg.error || 'Pixel shader worker error'));
      }
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Fallback to synchronous buffer pass on strict CSP / legacy webviews
      try {
        resolve(processRgbaBuffer(srcData, width, height, toolId, params, onProgress));
      } catch (err) {
        reject(err);
      }
    };

    // Strip non-cloneable fields like raw functions or AbortSignals before posting
    const safeParams: Record<string, any> = {};
    for (const [k, v] of Object.entries(params || {})) {
      if (typeof v !== 'function' && !(v instanceof AbortSignal)) {
        safeParams[k] = v;
      }
    }

    const copyBuf = srcData.buffer.slice(srcData.byteOffset, srcData.byteOffset + srcData.byteLength);
    worker.postMessage(
      { id: reqId, buffer: copyBuf, width, height, toolId, params: safeParams },
      [copyBuf]
    );
  });
}

/**
 * Binary 24-bit or 32-bit DIB BMP Encoder (Tool #15 Convert to BMP)
 */
export function encodeRgbaToBmp(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bitDepth: 24 | 32 = 32
): Uint8Array {
  if (bitDepth === 24) {
    const rawRowBytes = width * 3;
    const paddedRowBytes = Math.ceil(rawRowBytes / 4) * 4;
    const pixelArraySize = paddedRowBytes * height;
    const fileSize = 54 + pixelArraySize;
    const buf = new ArrayBuffer(fileSize);
    const view = new DataView(buf);

    view.setUint8(0, 0x42);
    view.setUint8(1, 0x4d);
    view.setUint32(2, fileSize, true);
    view.setUint32(10, 54, true);

    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, -height, true); // top-down DIB
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    view.setUint32(34, pixelArraySize, true);

    const bytes = new Uint8Array(buf);
    for (let y = 0; y < height; y++) {
      let rowOffset = 54 + y * paddedRowBytes;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        bytes[rowOffset++] = rgba[i + 2];
        bytes[rowOffset++] = rgba[i + 1];
        bytes[rowOffset++] = rgba[i];
      }
    }
    return bytes;
  }

  const rowSize = width * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buf = new ArrayBuffer(fileSize);
  const view = new DataView(buf);

  view.setUint8(0, 0x42);
  view.setUint8(1, 0x4d);
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, -height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  view.setUint32(34, pixelArraySize, true);

  const bytes = new Uint8Array(buf);
  let offset = 54;
  for (let i = 0; i < rgba.length; i += 4) {
    bytes[offset++] = rgba[i + 2];
    bytes[offset++] = rgba[i + 1];
    bytes[offset++] = rgba[i];
    bytes[offset++] = rgba[i + 3];
  }
  return bytes;
}

/**
 * Baseline Uncompressed Little-Endian TIFF Encoder (Tool #16 Convert to TIFF)
 */
export function encodeRgbaToTiff(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  dpi = 300
): Uint8Array {
  const pixelBytes = width * height * 4;
  const numEntries = 12;
  const ifdStart = 8;
  const ifdSize = 2 + numEntries * 12 + 4; // 150 bytes
  const extraOffset = ifdStart + ifdSize; // 158
  const bitsPerSampleOffset = extraOffset; // 8 bytes
  const xResOffset = extraOffset + 8; // 8 bytes
  const yResOffset = extraOffset + 16; // 8 bytes
  const pixelOffset = extraOffset + 24; // 182
  const totalSize = pixelOffset + pixelBytes;

  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // Header: 'II' (Little-endian), 42, IFD0 offset = 8
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdStart, true);

  // Number of IFD entries
  view.setUint16(ifdStart, numEntries, true);

  let pos = ifdStart + 2;
  const writeTag = (tag: number, type: number, count: number, valueOrOffset: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    view.setUint32(pos + 8, valueOrOffset, true);
    pos += 12;
  };

  writeTag(256, 4, 1, width); // ImageWidth (LONG)
  writeTag(257, 4, 1, height); // ImageLength (LONG)
  writeTag(258, 3, 4, bitsPerSampleOffset); // BitsPerSample (SHORT[4])
  writeTag(259, 3, 1, 1); // Compression = 1 (Uncompressed)
  writeTag(262, 3, 1, 2); // PhotometricInterpretation = 2 (RGB)
  writeTag(273, 4, 1, pixelOffset); // StripOffsets
  writeTag(277, 3, 1, 4); // SamplesPerPixel = 4 (RGBA)
  writeTag(278, 4, 1, height); // RowsPerStrip
  writeTag(279, 4, 1, pixelBytes); // StripByteCounts
  writeTag(282, 5, 1, xResOffset); // XResolution (RATIONAL)
  writeTag(283, 5, 1, yResOffset); // YResolution (RATIONAL)
  writeTag(296, 3, 1, 2); // ResolutionUnit = 2 (Inch)

  // Next IFD offset = 0
  view.setUint32(pos, 0, true);

  // BitsPerSample [8, 8, 8, 8]
  view.setUint16(bitsPerSampleOffset, 8, true);
  view.setUint16(bitsPerSampleOffset + 2, 8, true);
  view.setUint16(bitsPerSampleOffset + 4, 8, true);
  view.setUint16(bitsPerSampleOffset + 6, 8, true);

  // X & Y Resolution RATIONAL (dpi / 1)
  view.setUint32(xResOffset, dpi, true);
  view.setUint32(xResOffset + 4, 1, true);
  view.setUint32(yResOffset, dpi, true);
  view.setUint32(yResOffset + 4, 1, true);

  // RGBA Pixel data
  out.set(rgba, pixelOffset);
  return out;
}

/**
 * Binary ICONDIR (.ico) Encoder wrapping a PNG payload (Tool #17 Convert to ICO)
 */
export function encodePngToIco(pngBytes: Uint8Array, size = 64): Uint8Array {
  const ico = new Uint8Array(22 + pngBytes.byteLength);
  const view = new DataView(ico.buffer);
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, 1, true);
  ico[6] = size >= 256 ? 0 : size;
  ico[7] = size >= 256 ? 0 : size;
  ico[8] = 0;
  ico[9] = 0;
  view.setUint16(10, 1, true);
  view.setUint16(12, 32, true);
  view.setUint32(14, pngBytes.byteLength, true);
  view.setUint32(18, 22, true);
  ico.set(pngBytes, 22);
  return ico;
}

/**
 * Dominant Color Palette Extractor (#40 Color Palette Generator)
 */
export function extractDominantColors(rgba: Uint8ClampedArray, count = 5): string[] {
  const buckets = new Map<string, { r: number; g: number; b: number; hits: number }>();
  const step = Math.max(4, Math.floor(rgba.length / 4000) * 4);
  for (let i = 0; i < rgba.length; i += step) {
    if (rgba[i + 3] < 128) continue;
    const qr = Math.round(rgba[i] / 32) * 32;
    const qg = Math.round(rgba[i + 1] / 32) * 32;
    const qb = Math.round(rgba[i + 2] / 32) * 32;
    const key = `${qr},${qg},${qb}`;
    const entry = buckets.get(key) || { r: qr, g: qg, b: qb, hits: 0 };
    entry.hits++;
    buckets.set(key, entry);
  }
  const sorted = [...buckets.values()].sort((a, b) => b.hits - a.hits).slice(0, count);
  while (sorted.length < count) {
    sorted.push({ r: 59, g: 130, b: 246, hits: 1 });
  }
  return sorted.map(
    (c) =>
      '#' +
      [c.r, c.g, c.b]
        .map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
  );
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return new Uint8Array();
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ResolvedImageEncoding {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
  quality?: number;
}

export function resolveOutputEncoding(
  sourceName: string,
  sourceDataUrl: string,
  params: Record<string, any> = {},
  requiresAlpha = false
): ResolvedImageEncoding {
  const rawChoice = String(params.outputFormat || 'auto').toLowerCase().trim();
  if (rawChoice === 'jpg' || rawChoice === 'jpeg') {
    return { mimeType: 'image/jpeg', ext: 'jpg', quality: 0.92 };
  }
  if (rawChoice === 'webp') {
    return { mimeType: 'image/webp', ext: 'webp', quality: 0.9 };
  }
  if (rawChoice === 'png') {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // 'auto': preserve transparency when tool requires alpha, otherwise keep source format
  if (requiresAlpha) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  const lowerName = String(sourceName || '').toLowerCase();
  const lowerUrl = String(sourceDataUrl || '').slice(0, 64).toLowerCase();
  if (/\.(jpe?g)$/i.test(lowerName) || lowerUrl.startsWith('data:image/jpeg') || lowerUrl.startsWith('data:image/jpg')) {
    return { mimeType: 'image/jpeg', ext: 'jpg', quality: 0.92 };
  }
  if (/\.webp$/i.test(lowerName) || lowerUrl.startsWith('data:image/webp')) {
    return { mimeType: 'image/webp', ext: 'webp', quality: 0.9 };
  }
  return { mimeType: 'image/png', ext: 'png' };
}

function encodeCanvasWithFormat(
  canvas: HTMLCanvasElement,
  encoding: ResolvedImageEncoding
): { dataUrl: string; bytes: Uint8Array; mimeType: string; ext: 'jpg' | 'png' | 'webp' } {
  if (encoding.mimeType === 'image/jpeg') {
    const matte = document.createElement('canvas');
    matte.width = canvas.width;
    matte.height = canvas.height;
    const mCtx = matte.getContext('2d')!;
    mCtx.fillStyle = '#FFFFFF';
    mCtx.fillRect(0, 0, matte.width, matte.height);
    mCtx.drawImage(canvas, 0, 0);
    const dataUrl = matte.toDataURL('image/jpeg', encoding.quality ?? 0.92);
    return { dataUrl, bytes: dataUrlToUint8Array(dataUrl), mimeType: 'image/jpeg', ext: 'jpg' };
  }
  if (encoding.mimeType === 'image/webp') {
    const dataUrl = canvas.toDataURL('image/webp', encoding.quality ?? 0.9);
    if (dataUrl.startsWith('data:image/webp')) {
      return { dataUrl, bytes: dataUrlToUint8Array(dataUrl), mimeType: 'image/webp', ext: 'webp' };
    }
  }
  const dataUrl = canvas.toDataURL('image/png');
  return { dataUrl, bytes: dataUrlToUint8Array(dataUrl), mimeType: 'image/png', ext: 'png' };
}

export function getMobileWorkerMaxEdge(): number {
  if (typeof window === 'undefined') return 4096;
  const isNarrowOrTouch =
    window.innerWidth < 900 ||
    ('ontouchstart' in window && (navigator.maxTouchPoints || 0) > 0);
  return isNarrowOrTouch ? 2400 : 4096;
}

export function uint8ArrayToDataUrl(bytes: Uint8Array, mime = 'image/png'): string {
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

async function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Canvas failed to encode ${mime}`));
      },
      mime,
      quality
    );
  });
}

const CIPHER_PROFILE_NAMES = [
  'AES-256-GCM-PBKDF2-SHA512',
  'AES-256-CBC-HMAC-SHA256',
  'CHACHA20-POLY1305-HKDF',
  'TRIPLE-AES-GCM-XOR',
  'CAMELLIA-AES-HYBRID-104',
];

function resolveCipherProfile(rawProfile: any): string {
  if (typeof rawProfile === 'number' && Number.isFinite(rawProfile)) {
    const idx = Math.max(0, Math.min(CIPHER_PROFILE_NAMES.length - 1, Math.round(rawProfile) - 1));
    return CIPHER_PROFILE_NAMES[idx];
  }
  const s = String(rawProfile || '').trim();
  if (!s) return CIPHER_PROFILE_NAMES[0];
  if (/^\d+$/.test(s)) {
    const idx = Math.max(0, Math.min(CIPHER_PROFILE_NAMES.length - 1, parseInt(s, 10) - 1));
    return CIPHER_PROFILE_NAMES[idx];
  }
  return s;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function deriveFileWorksAesKey(
  passphrase: string,
  salt: Uint8Array,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as any,
      iterations: 100000,
      hash: 'SHA-512',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

function inspectImageBinaryHeaders(bytes: Uint8Array): {
  container: string;
  mime: string;
  hasExifApp1: boolean;
  headerHex: string;
} {
  const slice = bytes.slice(0, 48);
  const headerHex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  let container = 'Unknown Binary';
  let mime = 'application/octet-stream';
  let hasExifApp1 = false;

  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    container = 'PNG (ISO/IEC 15948)';
    mime = 'image/png';
    const probe = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(4096, bytes.length)));
    hasExifApp1 = probe.includes('eXIf') || probe.includes('XML:com.adobe.xmp');
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    container = 'JPEG (ISO/IEC 10918)';
    mime = 'image/jpeg';
    const probe = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(4096, bytes.length)));
    hasExifApp1 = probe.includes('Exif\0\0') || bytes[3] === 0xe1;
  } else if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  ) {
    container = 'WebP (RIFF VP8/VP8L)';
    mime = 'image/webp';
    const probe = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(2048, bytes.length)));
    hasExifApp1 = probe.includes('EXIF');
  } else if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    container = 'GIF87a/89a';
    mime = 'image/gif';
  } else if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    container = 'BMP DIB';
    mime = 'image/bmp';
  }

  return { container, mime, hasExifApp1, headerHex };
}

function blobToPreviewUrl(blob: Blob, bytes: Uint8Array, mimeType: string): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return uint8ArrayToDataUrl(bytes, mimeType);
}

async function canvasToPngBytesAsync(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await canvasToBlobAsync(canvas, 'image/png');
  return await blobToUint8Array(blob);
}

async function encodeCanvasWithFormatAsync(
  canvas: HTMLCanvasElement,
  spec: { mimeType: string; quality?: number; ext: string }
): Promise<{ dataUrl: string; bytes: Uint8Array; mimeType: string; ext: string }> {
  let targetCanvas = canvas;
  if (spec.mimeType === 'image/jpeg') {
    const matte = document.createElement('canvas');
    matte.width = canvas.width;
    matte.height = canvas.height;
    const mCtx = matte.getContext('2d')!;
    mCtx.fillStyle = '#FFFFFF';
    mCtx.fillRect(0, 0, canvas.width, canvas.height);
    mCtx.drawImage(canvas, 0, 0);
    targetCanvas = matte;
  }
  const blob = await canvasToBlobAsync(targetCanvas, spec.mimeType, spec.quality);
  const actualMime = blob.type || spec.mimeType;
  const actualExt =
    actualMime === 'image/png'
      ? 'png'
      : actualMime === 'image/webp'
      ? 'webp'
      : actualMime === 'image/jpeg'
      ? 'jpg'
      : spec.ext;
  const bytes = await blobToUint8Array(blob);
  const dataUrl = blobToPreviewUrl(blob, bytes, actualMime);
  return {
    dataUrl,
    bytes,
    mimeType: actualMime,
    ext: actualExt,
  };
}

async function resolveInputRawBytes(
  sourceDataUrl: string,
  rawBytes?: unknown,
  fallbackPngBytesFn?: () => Promise<Uint8Array>
): Promise<Uint8Array> {
  if (rawBytes instanceof Uint8Array && rawBytes.byteLength > 0) {
    return rawBytes;
  }
  if (sourceDataUrl) {
    if (sourceDataUrl.startsWith('data:')) {
      return dataUrlToUint8Array(sourceDataUrl);
    }
    if (sourceDataUrl.startsWith('blob:') && typeof fetch === 'function') {
      try {
        const resp = await fetch(sourceDataUrl);
        if (resp.ok) {
          return new Uint8Array(await resp.arrayBuffer());
        }
      } catch {
        // Fallback below if blob fetch is unavailable
      }
    }
  }
  if (fallbackPngBytesFn) {
    return await fallbackPngBytesFn();
  }
  return new Uint8Array();
}

function applyUnsharpMask(rgba: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (w < 3 || h < 3 || amount <= 0) return;
  const copy = new Uint8ClampedArray(rgba);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const avg =
          (copy[((y - 1) * w + x) * 4 + c] +
            copy[((y + 1) * w + x) * 4 + c] +
            copy[(y * w + x - 1) * 4 + c] +
            copy[(y * w + x + 1) * 4 + c]) *
          0.25;
        const sharpened = center + (center - avg) * amount * 1.45;
        rgba[idx + c] = Math.max(0, Math.min(255, Math.round(sharpened)));
      }
    }
  }
}

async function extractAnimatedGifFrames(
  gifBytes: Uint8Array,
  maxFrames: number,
  onProgress?: (pct: number) => void
): Promise<Array<{ url: string; bytes: Uint8Array }>> {
  // Verify GIF signature
  if (
    gifBytes.byteLength < 14 ||
    gifBytes[0] !== 0x47 ||
    gifBytes[1] !== 0x49 ||
    gifBytes[2] !== 0x46
  ) {
    return [];
  }

  // Prefer native ImageDecoder API when supported by Chromium / Android WebView
  const ImageDecoderCtor = (globalThis as any).ImageDecoder;
  if (typeof ImageDecoderCtor === 'function') {
    try {
      const decoder = new ImageDecoderCtor({
        data: gifBytes.buffer.slice(gifBytes.byteOffset, gifBytes.byteOffset + gifBytes.byteLength),
        type: 'image/gif',
      });
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const count = Math.min(maxFrames, Math.max(1, track?.frameCount || 1));
      if (count >= 2) {
        const frames: Array<{ url: string; bytes: Uint8Array }> = [];
        const canvas = document.createElement('canvas');
        for (let i = 0; i < count; i++) {
          const decoded = await decoder.decode({ frameIndex: i });
          const vf = decoded.image;
          if (i === 0) {
            canvas.width = vf.displayWidth || vf.codedWidth || 1;
            canvas.height = vf.displayHeight || vf.codedHeight || 1;
          }
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(vf, 0, 0);
          const fBlob = await canvasToBlobAsync(canvas, 'image/png');
          const fBytes = await blobToUint8Array(fBlob);
          frames.push({ url: blobToPreviewUrl(fBlob, fBytes, 'image/png'), bytes: fBytes });
          vf.close();
          if (onProgress) onProgress(Math.round(((i + 1) / count) * 90));
        }
        decoder.close?.();
        return frames;
      }
      decoder.close?.();
    } catch {
      // Fallback to pure-JS GIF89a container frame demuxer below
    }
  }

  // Pure-JS GIF87a/89a block demuxer + cumulative compositor
  const screenW = gifBytes[6] | (gifBytes[7] << 8);
  const screenH = gifBytes[8] | (gifBytes[9] << 8);
  if (screenW <= 0 || screenH <= 0) return [];

  const lsdPacked = gifBytes[10];
  let pos = 13;
  if (lsdPacked & 0x80) {
    pos += 3 * (1 << ((lsdPacked & 0x07) + 1));
  }
  if (pos >= gifBytes.length) return [];

  const globalHeader = gifBytes.slice(0, pos);
  const frames: Array<{ url: string; bytes: Uint8Array }> = [];
  const compositeCanvas = document.createElement('canvas');
  compositeCanvas.width = screenW;
  compositeCanvas.height = screenH;
  const compCtx = compositeCanvas.getContext('2d')!;

  let pendingGce: Uint8Array | null = null;
  let lastDisposal = 0;
  let lastLeft = 0;
  let lastTop = 0;
  let lastW = screenW;
  let lastH = screenH;

  while (pos < gifBytes.length && frames.length < maxFrames) {
    const marker = gifBytes[pos];
    if (marker === 0x3b) break; // GIF Trailer
    if (marker === 0x21) {
      // Extension block
      const label = gifBytes[pos + 1];
      const extStart = pos;
      pos += 2;
      while (pos < gifBytes.length) {
        const subLen = gifBytes[pos++];
        if (subLen === 0) break;
        pos += subLen;
      }
      if (label === 0xf9) {
        pendingGce = gifBytes.slice(extStart, pos);
      }
    } else if (marker === 0x2c) {
      // Image Descriptor + LZW stream
      const imgStart = pos;
      const frameLeft = gifBytes[pos + 1] | (gifBytes[pos + 2] << 8);
      const frameTop = gifBytes[pos + 3] | (gifBytes[pos + 4] << 8);
      const frameW = gifBytes[pos + 5] | (gifBytes[pos + 6] << 8);
      const frameH = gifBytes[pos + 7] | (gifBytes[pos + 8] << 8);
      const imgPacked = gifBytes[pos + 9];
      pos += 10;
      if (imgPacked & 0x80) {
        pos += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      pos += 1; // LZW minimum code size
      while (pos < gifBytes.length) {
        const subLen = gifBytes[pos++];
        if (subLen === 0) break;
        pos += subLen;
      }
      const imgBlock = gifBytes.slice(imgStart, pos);
      const gceLen = pendingGce ? pendingGce.length : 0;
      const singleGif = new Uint8Array(globalHeader.length + gceLen + imgBlock.length + 1);
      singleGif.set(globalHeader, 0);
      if (pendingGce) singleGif.set(pendingGce, globalHeader.length);
      singleGif.set(imgBlock, globalHeader.length + gceLen);
      singleGif[singleGif.length - 1] = 0x3b;

      const blobUrl = URL.createObjectURL(new Blob([singleGif], { type: 'image/gif' }));
      try {
        const frameImg = await loadImageElement(blobUrl);
        if (lastDisposal === 2) {
          compCtx.clearRect(lastLeft, lastTop, lastW, lastH);
        }
        compCtx.drawImage(frameImg, 0, 0);
        const fBlob = await canvasToBlobAsync(compositeCanvas, 'image/png');
        const fBytes = await blobToUint8Array(fBlob);
        frames.push({ url: blobToPreviewUrl(fBlob, fBytes, 'image/png'), bytes: fBytes });
      } finally {
        URL.revokeObjectURL(blobUrl);
      }

      lastDisposal = pendingGce && pendingGce.length >= 4 ? (pendingGce[3] >> 2) & 0x07 : 0;
      lastLeft = frameLeft;
      lastTop = frameTop;
      lastW = frameW;
      lastH = frameH;
      pendingGce = null;
      if (onProgress) onProgress(Math.round((frames.length / maxFrames) * 85));
    } else {
      break;
    }
  }

  return frames;
}

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode the uploaded image file in this browser.'));
    img.src = src;
  });
}

function computeCropBounds(
  srcW: number,
  srcH: number,
  aspectRatio: string,
  customW?: number,
  customH?: number,
  zoomPct = 90,
  cropBox?: { x: number; y: number; w: number; h: number }
) {
  if (
    cropBox &&
    Number.isFinite(cropBox.x) &&
    Number.isFinite(cropBox.y) &&
    Number.isFinite(cropBox.w) &&
    Number.isFinite(cropBox.h) &&
    cropBox.w > 0.02 &&
    cropBox.h > 0.02
  ) {
    const nx = Math.max(0, Math.min(0.98, cropBox.x));
    const ny = Math.max(0, Math.min(0.98, cropBox.y));
    const nw = Math.max(0.02, Math.min(1 - nx, cropBox.w));
    const nh = Math.max(0.02, Math.min(1 - ny, cropBox.h));
    const sx = Math.max(0, Math.round(nx * srcW));
    const sy = Math.max(0, Math.round(ny * srcH));
    const cropW = Math.max(1, Math.min(srcW - sx, Math.round(nw * srcW)));
    const cropH = Math.max(1, Math.min(srcH - sy, Math.round(nh * srcH)));
    return { sx, sy, cropW, cropH };
  }

  const zoom = Math.max(0.2, Math.min(1, zoomPct / 100));
  if (aspectRatio === 'free' || aspectRatio === 'original') {
    const cropW = Math.max(1, Math.round(srcW * zoom));
    const cropH = Math.max(1, Math.round(srcH * zoom));
    const sx = Math.max(0, Math.round((srcW - cropW) / 2));
    const sy = Math.max(0, Math.round((srcH - cropH) / 2));
    return { sx, sy, cropW, cropH };
  }

  let targetRatio = 16 / 9;
  if (aspectRatio === 'custom') {
    targetRatio = Math.max(16, Number(customW) || 640) / Math.max(16, Number(customH) || 480);
  } else {
    const [rw, rh] = aspectRatio.split(':').map(Number);
    targetRatio = (rw || 16) / (rh || 9);
  }
  let cropW = srcW * zoom;
  let cropH = cropW / targetRatio;
  if (cropH > srcH * zoom) {
    cropH = srcH * zoom;
    cropW = cropH * targetRatio;
  }
  cropW = Math.max(1, Math.round(cropW));
  cropH = Math.max(1, Math.round(cropH));
  const sx = Math.max(0, Math.round((srcW - cropW) / 2));
  const sy = Math.max(0, Math.round((srcH - cropH) / 2));
  return { sx, sy, cropW, cropH };
}

/**
 * Executes any of the 49 Image Studio tools on the active image in the browser.
 * Never falls back to pre-loaded/sample images — requires real uploaded user files
 * (except generator tools #37 QR Code Generator and #41 Gradient Maker).
 */
export async function executeImageStudioTool(
  toolId: string,
  sourceDataUrl: string,
  sourceName: string,
  rawParams: Record<string, any> = {},
  onProgress?: (pct: number) => void,
  additionalImages: AdditionalImageInput[] = []
): Promise<ImageExecutionResult> {
  const params = normalizeImageToolParams(toolId, rawParams);
  const baseName = sourceName.replace(/\.[^.]+$/, '') || 'image';

  // #37 QR Code Generator (Standalone generator)
  if (toolId === 'img-37-qr-generator') {
    const qrText = String(params.qrContent || 'https://fileworks.app');
    const qrDataUrl = await QRCode.toDataURL(qrText, {
      width: 512,
      margin: 2,
      color: {
        dark: String(params.fgColor || '#0F172A'),
        light: String(params.bgColor || '#FFFFFF'),
      },
    });
    const bytes = dataUrlToUint8Array(qrDataUrl);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: qrDataUrl,
      outputBytes: bytes,
      mimeType: 'image/png',
      fileName: `qrcode_${Date.now()}.png`,
      width: 512,
      height: 512,
      summary: `Generated 512×512 ISO/IEC 18004 QR Code for "${qrText.slice(0, 40)}".`,
    };
  }

  // #60 QR Code & Barcode Generator / Scanner (Standalone Generate Mode)
  if (toolId === 'img-60-qr-barcode-studio' && String(params.mode || 'generate') === 'generate') {
    const codeType = String(params.codeType || 'qr');
    const payload = String(params.payload || 'https://fileworks.app');
    const sizePx = Math.max(128, Math.min(512, Number(params.sizePx) || 320));
    const fgColor = String(params.fgColor || '#0F172A');
    const bgColor = String(params.bgColor || '#FFFFFF');
    const ecc = (String(params.ecc || 'M') as 'L' | 'M' | 'Q' | 'H') || 'M';

    if (codeType === 'code128') {
      const svgRes = buildCode128SvgString(payload, sizePx, fgColor, bgColor);
      const svgBytes = new TextEncoder().encode(svgRes.svg || '<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgRes.svg || '')))}`;
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: svgUrl,
        outputBytes: svgBytes,
        mimeType: 'image/svg+xml',
        fileName: `${baseName}_code128.svg`,
        width: sizePx,
        height: Math.round(sizePx * 0.45),
        summary: `Generated Code128 barcode for "${payload.slice(0, 32)}".`,
      };
    }

    const qrDataUrl = await QRCode.toDataURL(payload, {
      width: sizePx,
      margin: 2,
      errorCorrectionLevel: ecc,
      color: { dark: fgColor, light: bgColor },
    });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: qrDataUrl,
      outputBytes: dataUrlToUint8Array(qrDataUrl),
      mimeType: 'image/png',
      fileName: `${baseName}_qr_${sizePx}px.png`,
      width: sizePx,
      height: sizePx,
      summary: `Generated ${sizePx}×${sizePx} QR Code (ECC ${ecc}) for "${payload.slice(0, 40)}".`,
    };
  }

  // #41 Gradient Maker (Standalone generator)
  if (toolId === 'img-41-gradient-maker') {
    const presetRaw = String(params.resolutionPreset || '1280x720');
    const dimsMatch = presetRaw.match(/^(\d+)x(\d+)$/);
    const outW = dimsMatch ? Math.max(320, Math.min(3840, Number(dimsMatch[1]))) : 1280;
    const outH = dimsMatch ? Math.max(320, Math.min(3840, Number(dimsMatch[2]))) : 720;
    const gradientType = String(params.gradientType || 'linear');

    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    const ctx = c.getContext('2d')!;
    const cx = outW / 2;
    const cy = outH / 2;
    let grad: CanvasGradient;
    if (gradientType === 'radial') {
      grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(cx, cy));
    } else {
      const angle = ((Number(params.angle) || 135) * Math.PI) / 180;
      const halfSpan = Math.abs(Math.cos(angle)) * cx + Math.abs(Math.sin(angle)) * cy;
      const dx = Math.cos(angle) * halfSpan;
      const dy = Math.sin(angle) * halfSpan;
      grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    }
    grad.addColorStop(0, String(params.colorStart || '#0F172A'));
    grad.addColorStop(0.5, String(params.colorMid || '#3B82F6'));
    grad.addColorStop(1, String(params.colorEnd || '#6366F1'));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
    const gradBlob = await canvasToBlobAsync(c, 'image/png');
    const gradBytes = await blobToUint8Array(gradBlob);
    const url = blobToPreviewUrl(gradBlob, gradBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: gradBytes,
      mimeType: 'image/png',
      fileName: `fileworks_gradient_${outW}x${outH}.png`,
      width: outW,
      height: outH,
      summary: `Synthesized ${outW}×${outH} ${gradientType} multi-stop gradient wallpaper.`,
    };
  }

  // #31 File Decryption (Real Web Crypto PBKDF2-SHA512 + AES-GCM + legacy V1 compatibility)
  if (toolId === 'img-31-decryption') {
    const resolvedBytes = await resolveInputRawBytes(sourceDataUrl, params.rawBytes);
    const rawBytes: Uint8Array | null = resolvedBytes.byteLength > 0 ? resolvedBytes : null;

    if (!rawBytes || rawBytes.byteLength < 16) {
      throw new Error('No encrypted .enc file uploaded. Please upload an encrypted file generated by Tool #30.');
    }

    const headerProbe = new TextDecoder('latin1').decode(rawBytes.slice(0, 256));
    let decrypted: Uint8Array;
    let recoveredMime = 'image/png';
    let cipherUsed = 'AES-256-GCM';

    if (headerProbe.startsWith('FILEWORKS-ENC-V2|')) {
      const nlIdx = rawBytes.indexOf(10); // '\n'
      if (nlIdx === -1 || nlIdx > 256) {
        throw new Error('Corrupt FileWorks V2 .enc container header.');
      }
      const headerLine = new TextDecoder('utf-8').decode(rawBytes.slice(0, nlIdx));
      const parts = headerLine.split('|');
      if (parts.length < 5) {
        throw new Error('Malformed FileWorks V2 .enc metadata.');
      }
      const [, profile, saltHex, ivHex, mime] = parts;
      cipherUsed = profile || 'AES-256-GCM';
      recoveredMime = mime || 'image/png';

      if (typeof globalThis.crypto?.subtle === 'undefined') {
        throw new Error('Web Crypto SubtleCrypto is required for AES-GCM decryption in this environment.');
      }

      const salt = hexToBytes(saltHex);
      const iv = hexToBytes(ivHex);
      const passphrase = String(params.passphrase || 'fileworks-vault-key-2026');
      const cipherBytes = rawBytes.slice(nlIdx + 1);
      const key = await deriveFileWorksAesKey(passphrase, salt, ['decrypt']);
      try {
        const plainBuf = await globalThis.crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: iv as unknown as BufferSource,
            additionalData: new TextEncoder().encode(`FILEWORKS-ENC-V2|${cipherUsed}`) as unknown as BufferSource,
          },
          key,
          cipherBytes as unknown as BufferSource
        );
        decrypted = new Uint8Array(plainBuf);
      } catch {
        throw new Error('Decryption failed: incorrect passphrase or tampered .enc container.');
      }
      const detected = inspectImageBinaryHeaders(decrypted);
      if (detected.mime !== 'application/octet-stream') {
        recoveredMime = detected.mime;
      }
    } else if (headerProbe.startsWith('FORMA-ENC-V1|')) {
      const firstBar = headerProbe.indexOf('|');
      const secondBar = headerProbe.indexOf('|', firstBar + 1);
      if (secondBar === -1) {
        throw new Error('Corrupt .enc container header.');
      }
      const payloadStart = secondBar + 1;
      decrypted = new Uint8Array(rawBytes.byteLength - payloadStart);
      for (let i = 0; i < decrypted.length; i++) {
        decrypted[i] = rawBytes[payloadStart + i] ^ 0x5a;
      }
    } else {
      throw new Error('Unsupported or invalid .enc file header. Upload a container created with Tool #30 File Encryption.');
    }

    const recoveredUrl = uint8ArrayToDataUrl(decrypted, recoveredMime);
    const decodedImg = await loadImageElement(recoveredUrl);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: recoveredUrl,
      outputBytes: decrypted,
      mimeType: recoveredMime,
      fileName: `${baseName}_decrypted.${recoveredMime === 'image/jpeg' ? 'jpg' : recoveredMime === 'image/webp' ? 'webp' : 'png'}`,
      width: decodedImg.naturalWidth || 720,
      height: decodedImg.naturalHeight || 480,
      summary: `Authenticated & decrypted "${sourceName}" (${cipherUsed}) back into ${decodedImg.naturalWidth}×${decodedImg.naturalHeight} image.`,
    };
  }

  // Enforce strict uploaded file check for all remaining image tools
  if (!sourceDataUrl) {
    throw new Error('No input image uploaded. Please upload an image file first before running this tool.');
  }

  const img = await loadImageElement(sourceDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d')!;
  srcCtx.drawImage(img, 0, 0);
  const srcImageData = srcCtx.getImageData(0, 0, srcW, srcH);
  const cleanPreviewPngUrl = sourceDataUrl;

  // Worker-accelerated pixel shader tools
  const workerTools = new Set([
    'img-20-ai-bg-remove',
    'img-21-manual-bg-eraser',
    'img-22-spot-heal',
    'img-24-denoise',
    'img-25-colorizer',
    'img-26-docshadow',
    'img-27-dehaze',
    'img-45-blur-tools',
    'img-46-pixelation',
    'img-47-artistic',
    'img-48-color-correction',
    'img-49-glitch-distortion',
    'img-52-duotone-studio',
  ]);

  if (workerTools.has(toolId)) {
    const maxEdge = getMobileWorkerMaxEdge();
    const scaleDown = Math.min(1, maxEdge / Math.max(1, srcW, srcH));
    let workW = srcW;
    let workH = srcH;
    let workData = srcImageData.data;
    if (scaleDown < 1) {
      workW = Math.max(1, Math.round(srcW * scaleDown));
      workH = Math.max(1, Math.round(srcH * scaleDown));
      const workCanvas = document.createElement('canvas');
      workCanvas.width = workW;
      workCanvas.height = workH;
      const wCtx = workCanvas.getContext('2d')!;
      wCtx.imageSmoothingEnabled = true;
      wCtx.imageSmoothingQuality = 'high';
      wCtx.drawImage(srcCanvas, 0, 0, workW, workH);
      workData = wCtx.getImageData(0, 0, workW, workH).data;
    }
    const processedRgba = await runPixelShaderInWorker(
      workData,
      workW,
      workH,
      toolId,
      params,
      onProgress
    );
    const outCanvas = document.createElement('canvas');
    outCanvas.width = workW;
    outCanvas.height = workH;
    const outCtx = outCanvas.getContext('2d')!;
    outCtx.putImageData(new ImageData(processedRgba as any, workW, workH), 0, 0);
    const requiresAlpha =
      toolId === 'img-21-manual-bg-eraser' ||
      (toolId === 'img-20-ai-bg-remove' && String(params.replacementBg || 'transparent') === 'transparent');
    const enc = await encodeCanvasWithFormatAsync(
      outCanvas,
      resolveOutputEncoding(sourceName, sourceDataUrl, params, requiresAlpha)
    );
    const targetHint =
      toolId === 'img-22-spot-heal' && typeof params.targetDescription === 'string' && params.targetDescription
        ? ` (${params.targetDescription.slice(0, 60)})`
        : '';
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_${toolId.replace('img-', '')}.${enc.ext}`,
      width: workW,
      height: workH,
      summary: `Processed ${workW}×${workH} buffer via ${toolId}${targetHint}.`,
    };
  }

  // #1 Single Resize & #23 Image Upscaler (Uniform max-dimension scaling + unsharp edge sharpening)
  if (toolId === 'img-1-single-resize' || toolId === 'img-23-upscaler') {
    const scale = toolId === 'img-23-upscaler' ? Math.max(1, Number(params.scaleFactor) || 2) : 1;
    let targetW: number;
    let targetH: number;
    if (toolId === 'img-23-upscaler') {
      const rawW = srcW * scale;
      const rawH = srcH * scale;
      const maxDim = 4096;
      const clampFactor = Math.min(1, maxDim / Math.max(1, rawW), maxDim / Math.max(1, rawH));
      targetW = Math.max(1, Math.round(rawW * clampFactor));
      targetH = Math.max(1, Math.round(rawH * clampFactor));
    } else {
      targetW = Math.max(1, Number(params.width) || 1280);
      targetH = params.lockAspect
        ? Math.max(1, Math.round((targetW / Math.max(1, srcW)) * srcH))
        : Math.max(1, Number(params.height) || 720);
    }

    const c = document.createElement('canvas');
    c.width = targetW;
    c.height = targetH;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    if (toolId === 'img-23-upscaler') {
      const strength = Math.max(0.1, Math.min(1.0, (Number(params.faceEnhance) || 65) / 100));
      const upData = ctx.getImageData(0, 0, targetW, targetH);
      applyUnsharpMask(upData.data, targetW, targetH, strength * 0.85);
      ctx.putImageData(upData, 0, 0);
    }

    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_${targetW}x${targetH}.${enc.ext}`,
      width: targetW,
      height: targetH,
      summary:
        toolId === 'img-23-upscaler'
          ? `Upscaled & edge-sharpened from ${srcW}×${srcH} to ${targetW}×${targetH} px (aspect preserved).`
          : `Resampled image from ${srcW}×${srcH} to ${targetW}×${targetH} px.`,
    };
  }

  // #2 Batch Resize (Multi-image resize into ZIP)
  if (toolId === 'img-2-batch-resize') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    const scalePct = Math.max(10, Math.min(200, Number(params.scalePercent) || 50)) / 100;
    const maxW = Math.max(64, Number(params.maxWidth) || 1080);
    const zip = new JSZip();
    const individualFiles: IndividualOutputFile[] = [];
    let firstOutUrl = cleanPreviewPngUrl;
    let firstW = srcW;
    let firstH = srcH;

    for (let idx = 0; idx < allInputs.length; idx++) {
      const item = allInputs[idx];
      const loaded = await loadImageElement(item.dataUrl);
      const iw = loaded.naturalWidth || loaded.width;
      const ih = loaded.naturalHeight || loaded.height;
      let targetW = Math.max(16, Math.round(iw * scalePct));
      if (targetW > maxW) targetW = maxW;
      const targetH = Math.max(16, Math.round((targetW / iw) * ih));
      const c = document.createElement('canvas');
      c.width = targetW;
      c.height = targetH;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(loaded, 0, 0, targetW, targetH);
      const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(item.name, item.dataUrl, params, false));
      if (idx === 0) {
        firstOutUrl = enc.dataUrl;
        firstW = targetW;
        firstH = targetH;
      }
      const itemBase = item.name.replace(/\.[^.]+$/, '') || `image_${idx + 1}`;
      const fileName = `${itemBase}_${targetW}x${targetH}.${enc.ext}`;
      zip.file(fileName, enc.bytes);
      individualFiles.push({
        fileName,
        mimeType: enc.mimeType,
        bytes: enc.bytes,
        previewUrl: enc.dataUrl,
        sizeBytes: enc.bytes.byteLength,
      });
      if (onProgress) onProgress(Math.round(((idx + 1) / allInputs.length) * 95));
    }

    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: firstOutUrl,
      outputBytes: zipBytes,
      mimeType: 'application/zip',
      fileName: `${baseName}_batch_resized_${allInputs.length}files.zip`,
      width: firstW,
      height: firstH,
      individualFiles,
      summary: `Batch resized ${allInputs.length} image(s) at ${Math.round(scalePct * 100)}% (max ${maxW}px).`,
    };
  }

  // #4 Batch Crop (Multi-image aspect crop into ZIP)
  if (toolId === 'img-4-batch-crop') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    const ratioStr = String(params.aspectRatio || '1:1');
    const zip = new JSZip();
    const individualFiles: IndividualOutputFile[] = [];
    let firstOutUrl = cleanPreviewPngUrl;
    let firstW = srcW;
    let firstH = srcH;

    for (let idx = 0; idx < allInputs.length; idx++) {
      const item = allInputs[idx];
      const loaded = await loadImageElement(item.dataUrl);
      const iw = loaded.naturalWidth || loaded.width;
      const ih = loaded.naturalHeight || loaded.height;
      const { sx, sy, cropW, cropH } = computeCropBounds(
        iw,
        ih,
        ratioStr,
        params.customWidth,
        params.customHeight,
        100,
        idx === 0 ? params.cropBox : undefined
      );
      const c = document.createElement('canvas');
      c.width = cropW;
      c.height = cropH;
      c.getContext('2d')!.drawImage(loaded, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
      const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(item.name, item.dataUrl, params, false));
      if (idx === 0) {
        firstOutUrl = enc.dataUrl;
        firstW = cropW;
        firstH = cropH;
      }
      const itemBase = item.name.replace(/\.[^.]+$/, '') || `image_${idx + 1}`;
      const fileName = `${itemBase}_cropped_${cropW}x${cropH}.${enc.ext}`;
      zip.file(fileName, enc.bytes);
      individualFiles.push({
        fileName,
        mimeType: enc.mimeType,
        bytes: enc.bytes,
        previewUrl: enc.dataUrl,
        sizeBytes: enc.bytes.byteLength,
      });
      if (onProgress) onProgress(Math.round(((idx + 1) / allInputs.length) * 95));
    }

    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: firstOutUrl,
      outputBytes: zipBytes,
      mimeType: 'application/zip',
      fileName: `${baseName}_batch_cropped_${allInputs.length}files.zip`,
      width: firstW,
      height: firstH,
      individualFiles,
      summary: `Batch cropped ${allInputs.length} image(s) to ${ratioStr === 'custom' ? `${params.customWidth}×${params.customHeight}` : ratioStr} ratio.`,
    };
  }

  // #19 GIF to Images (True animated GIF frame decoding via ImageDecoder / GIF89a parser, with sprite fallback)
  if (toolId === 'img-19-gif-to-images') {
    const zip = new JSZip();
    const maxFrames = Math.max(2, Math.min(60, Number(params.frameCount) || 24));
    const candidateGifBytes = await resolveInputRawBytes(sourceDataUrl, params.rawBytes);
    const rawGifBytes: Uint8Array | null =
      candidateGifBytes.byteLength >= 10 &&
      candidateGifBytes[0] === 0x47 &&
      candidateGifBytes[1] === 0x49 &&
      candidateGifBytes[2] === 0x46
        ? candidateGifBytes
        : null;

    const extractedFrames = rawGifBytes
      ? await extractAnimatedGifFrames(rawGifBytes, maxFrames, onProgress)
      : [];

    if (extractedFrames.length >= 2) {
      const individualFiles: IndividualOutputFile[] = [];
      extractedFrames.forEach((frame, idx) => {
        const fileName = `${baseName}_frame_${String(idx + 1).padStart(3, '0')}.png`;
        zip.file(fileName, frame.bytes);
        individualFiles.push({
          fileName,
          mimeType: 'image/png',
          bytes: frame.bytes,
          previewUrl: frame.url,
          sizeBytes: frame.bytes.byteLength,
        });
      });
      const zipBytes = await zip.generateAsync({ type: 'uint8array' });
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: extractedFrames[0].url,
        outputBytes: zipBytes,
        mimeType: 'application/zip',
        fileName: `${baseName}_gif_${extractedFrames.length}frames.zip`,
        width: srcW,
        height: srcH,
        individualFiles,
        summary: `Decoded ${extractedFrames.length} individual animated GIF frames cleanly.`,
      };
    }

    // Fallback for static sprite-sheet strip images
    const totalCols = Math.max(2, Math.min(24, Number(params.frameCount) || 6));
    const tileW = Math.max(1, Math.floor(srcW / totalCols));
    const individualFiles: IndividualOutputFile[] = [];
    for (let col = 0; col < totalCols; col++) {
      const tc = document.createElement('canvas');
      tc.width = tileW;
      tc.height = srcH;
      tc.getContext('2d')!.drawImage(img, col * tileW, 0, tileW, srcH, 0, 0, tileW, srcH);
      const frameBlob = await canvasToBlobAsync(tc, 'image/png');
      const frameBytes = await blobToUint8Array(frameBlob);
      const frameUrl = blobToPreviewUrl(frameBlob, frameBytes, 'image/png');
      const fileName = `${baseName}_slice_${col + 1}.png`;
      zip.file(fileName, frameBytes);
      individualFiles.push({
        fileName,
        mimeType: 'image/png',
        bytes: frameBytes,
        previewUrl: frameUrl,
        sizeBytes: frameBytes.byteLength,
      });
    }
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: individualFiles[0]?.previewUrl || cleanPreviewPngUrl,
      outputBytes: zipBytes,
      mimeType: 'application/zip',
      fileName: `${baseName}_frames.zip`,
      width: tileW,
      height: srcH,
      individualFiles,
      summary: rawGifBytes
        ? `Single-frame GIF detected; sliced ${totalCols} horizontal tiles.`
        : `No animated GIF bitstream detected; sliced sprite strip into ${totalCols} frames.`,
    };
  }

  // #8 Image Splitting (Grid slice ZIP output)
  if (toolId === 'img-8-cut-out-split') {
    const zip = new JSZip();
    const individualFiles: IndividualOutputFile[] = [];
    const rows = Math.max(1, Number(params.rows) || 2);
    const cols = Math.max(1, Number(params.cols) || 2);
    const tileW = Math.max(1, Math.floor(srcW / cols));
    const tileH = Math.max(1, Math.floor(srcH / rows));

    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const tc = document.createElement('canvas');
        tc.width = tileW;
        tc.height = tileH;
        const tCtx = tc.getContext('2d')!;
        tCtx.drawImage(img, col * tileW, r * tileH, tileW, tileH, 0, 0, tileW, tileH);
        const enc = await encodeCanvasWithFormatAsync(tc, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
        const fileName = `${baseName}_slice_r${r + 1}_c${col + 1}.${enc.ext}`;
        zip.file(fileName, enc.bytes);
        individualFiles.push({
          fileName,
          mimeType: enc.mimeType,
          bytes: enc.bytes,
          previewUrl: enc.dataUrl,
          sizeBytes: enc.bytes.byteLength,
        });
      }
    }
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: zipBytes,
      mimeType: 'application/zip',
      fileName: `${baseName}_slices.zip`,
      width: tileW,
      height: tileH,
      individualFiles,
      summary: `Generated ${rows * cols} processed image slices.`,
    };
  }

  // #3 Crop (Supports interactive normalized cropBox OR aspect/free/original presets)
  if (toolId === 'img-3-crop') {
    const ratioStr = String(params.aspectRatio || '16:9');
    const zoom = Number(params.zoomCrop) || 90;
    const { sx, sy, cropW, cropH } = computeCropBounds(
      srcW,
      srcH,
      ratioStr,
      params.customWidth,
      params.customHeight,
      zoom,
      params.cropBox
    );

    const c = document.createElement('canvas');
    c.width = cropW;
    c.height = cropH;
    c.getContext('2d')!.drawImage(img, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_cropped_${cropW}x${cropH}.${enc.ext}`,
      width: cropW,
      height: cropH,
      summary: `Cropped to ${cropW}×${cropH} px (${ratioStr === 'custom' ? `${params.customWidth}×${params.customHeight}` : ratioStr}).`,
    };
  }

  // #5 Rotate & Flip (Supports exact 90° and arbitrary custom angles with auto-expanded bounding box)
  if (toolId === 'img-5-rotate-flip') {
    const rawRot = String(params.rotation ?? '90');
    const deg = rawRot === 'custom' ? Number(params.customAngle ?? 45) : Number(rawRot) || 0;
    const rad = (deg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const outW = Math.max(1, Math.round(srcW * cos + srcH * sin));
    const outH = Math.max(1, Math.round(srcW * sin + srcH * cos));

    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    const ctx = c.getContext('2d')!;
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(rad);
    ctx.scale(params.flipH ? -1 : 1, params.flipV ? -1 : 1);
    ctx.drawImage(img, -srcW / 2, -srcH / 2);
    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, Math.abs(deg % 90) > 0.01));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_rotated_${deg}deg.${enc.ext}`,
      width: outW,
      height: outH,
      summary: `Transformed image (${deg}°, FlipH: ${Boolean(params.flipH)}, FlipV: ${Boolean(params.flipV)}, Output: ${outW}×${outH} px).`,
    };
  }

  // #6 Round Corners
  if (toolId === 'img-6-round-corners') {
    const r = Math.min(Math.min(srcW, srcH) / 2, Number(params.radius) || 48);
    const borderW = Math.max(0, Math.min(24, Number(params.borderWidth) || 0));
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    ctx.save();
    ctx.beginPath();
    drawRoundedRectPath(ctx, borderW / 2, borderW / 2, srcW - borderW, srcH - borderW, r);
    ctx.clip();
    ctx.drawImage(img, 0, 0);
    ctx.restore();
    if (borderW > 0) {
      ctx.beginPath();
      drawRoundedRectPath(ctx, borderW / 2, borderW / 2, srcW - borderW, srcH - borderW, r);
      ctx.strokeStyle = String(params.borderColor || '#3B82F6');
      ctx.lineWidth = borderW;
      ctx.stroke();
    }
    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, true));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_rounded_${r}px.${enc.ext}`,
      width: srcW,
      height: srcH,
      summary: `Clipped all 4 corners with ${r}px radius${borderW > 0 ? ` and ${borderW}px stroke` : ''}.`,
    };
  }

  // #7 Resize by Bytes (Quality sweep + progressive resolution downscale fallback)
  if (toolId === 'img-7-resize-bytes') {
    const targetKb = Math.max(1, Number(params.targetKb) || 50);
    const targetBytes = targetKb * 1024;
    const matteCanvas = document.createElement('canvas');
    matteCanvas.width = srcW;
    matteCanvas.height = srcH;
    const mCtx = matteCanvas.getContext('2d')!;
    mCtx.fillStyle = '#FFFFFF';
    mCtx.fillRect(0, 0, srcW, srcH);
    mCtx.drawImage(img, 0, 0, srcW, srcH);

    let bestBlob = await canvasToBlobAsync(matteCanvas, 'image/jpeg', 0.85);
    let outW = srcW;
    let outH = srcH;

    for (let q = 0.9; q >= 0.12; q -= 0.08) {
      const candidateBlob = await canvasToBlobAsync(matteCanvas, 'image/jpeg', q);
      bestBlob = candidateBlob;
      if (candidateBlob.size <= targetBytes) break;
    }

    let scale = 0.8;
    while (bestBlob.size > targetBytes && scale >= 0.12) {
      const dw = Math.max(32, Math.round(srcW * scale));
      const dh = Math.max(32, Math.round(srcH * scale));
      const sc = document.createElement('canvas');
      sc.width = dw;
      sc.height = dh;
      const sCtx = sc.getContext('2d')!;
      sCtx.fillStyle = '#FFFFFF';
      sCtx.fillRect(0, 0, dw, dh);
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(img, 0, 0, dw, dh);
      for (let q = 0.72; q >= 0.18; q -= 0.12) {
        const candidateBlob = await canvasToBlobAsync(sc, 'image/jpeg', q);
        bestBlob = candidateBlob;
        outW = dw;
        outH = dh;
        if (candidateBlob.size <= targetBytes) break;
      }
      scale *= 0.78;
    }
    const bestBytes = await blobToUint8Array(bestBlob);
    const bestUrl = blobToPreviewUrl(bestBlob, bestBytes, 'image/jpeg');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: bestUrl,
      outputBytes: bestBytes,
      mimeType: 'image/jpeg',
      fileName: `${baseName}_under_${targetKb}kb.jpg`,
      width: outW,
      height: outH,
      summary: `Compressed image to ${(bestBytes.byteLength / 1024).toFixed(1)} KB (${outW}×${outH} px · Target ceiling: ${targetKb} KB).`,
    };
  }

  // #9-14 Format Converters (White matte on JPEG, real async toBlob + truthful MIME/extension)
  if (
    toolId.startsWith('img-9-') ||
    toolId.startsWith('img-10-') ||
    toolId.startsWith('img-11-') ||
    toolId.startsWith('img-12-') ||
    toolId.startsWith('img-13-') ||
    toolId.startsWith('img-14-')
  ) {
    let targetMime = 'image/png';
    let targetExt = 'png';
    let q = (Number(params.quality) || 88) / 100;

    if (toolId === 'img-9-to-jpeg') {
      targetMime = 'image/jpeg';
      targetExt = 'jpg';
    } else if (toolId === 'img-10-to-png') {
      targetMime = 'image/png';
      targetExt = 'png';
    } else if (toolId === 'img-11-to-webp') {
      targetMime = 'image/webp';
      targetExt = 'webp';
    } else if (toolId === 'img-12-to-heif') {
      targetMime = 'image/heif';
      targetExt = 'heif';
    } else if (toolId === 'img-13-to-avif') {
      targetMime = 'image/avif';
      targetExt = 'avif';
    } else if (toolId === 'img-14-to-jxl') {
      targetMime = 'image/jxl';
      targetExt = 'jxl';
      const dist = Number(params.distance);
      q = Number.isFinite(dist) ? Math.max(0.35, Math.min(1, 1 - dist / 12)) : 0.92;
    }

    let encodeCanvas = srcCanvas;
    if (targetMime === 'image/jpeg') {
      const matte = document.createElement('canvas');
      matte.width = srcW;
      matte.height = srcH;
      const mCtx = matte.getContext('2d')!;
      mCtx.fillStyle = '#FFFFFF';
      mCtx.fillRect(0, 0, srcW, srcH);
      mCtx.drawImage(srcCanvas, 0, 0);
      encodeCanvas = matte;
    }

    let encodedBlob = await canvasToBlobAsync(encodeCanvas, targetMime, q);
    let actualMime = encodedBlob.type || targetMime;
    let actualExt = targetExt;
    let fallbackNote = '';

    if (actualMime !== targetMime && (targetMime === 'image/avif' || targetMime === 'image/heif' || targetMime === 'image/jxl')) {
      encodedBlob = await canvasToBlobAsync(encodeCanvas, 'image/webp', q);
      actualMime = encodedBlob.type || 'image/webp';
      actualExt = actualMime === 'image/png' ? 'png' : 'webp';
      fallbackNote = ` (Browser Canvas lacks native ${targetExt.toUpperCase()} encoding; stored as valid ${actualExt.toUpperCase()} cleanly)`;
    }

    const bytes = await blobToUint8Array(encodedBlob);
    const outUrl = blobToPreviewUrl(encodedBlob, bytes, actualMime);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: outUrl,
      outputBytes: bytes,
      mimeType: actualMime,
      fileName: `${baseName}.${actualExt}`,
      width: srcW,
      height: srcH,
      summary: `Encoded ${srcW}×${srcH} image to .${actualExt.toUpperCase()} (${(bytes.byteLength / 1024).toFixed(1)} KB)${fallbackNote}.`,
    };
  }

  // #15 Convert to BMP (Honors 24-bit BGR or 32-bit BGRA selection)
  if (toolId === 'img-15-to-bmp') {
    const bitDepth: 24 | 32 = Number(params.bitDepth) === 24 ? 24 : 32;
    const bmpBytes = encodeRgbaToBmp(srcImageData.data, srcW, srcH, bitDepth);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: bmpBytes,
      mimeType: 'image/bmp',
      fileName: `${baseName}.bmp`,
      width: srcW,
      height: srcH,
      summary: `Encoded uncompressed ${bitDepth}-bit DIB Windows Bitmap (${(bmpBytes.byteLength / 1024).toFixed(1)} KB).`,
    };
  }

  // #16 Convert to TIFF
  if (toolId === 'img-16-to-tiff') {
    const dpi = parseInt(String(params.dpi || '300'), 10) || 300;
    const tiffBytes = encodeRgbaToTiff(srcImageData.data, srcW, srcH, dpi);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: tiffBytes,
      mimeType: 'image/tiff',
      fileName: `${baseName}.tiff`,
      width: srcW,
      height: srcH,
      summary: `Encoded baseline uncompressed Little-Endian TIFF (${srcW}×${srcH}, ${dpi} DPI, ${(tiffBytes.byteLength / 1024).toFixed(1)} KB).`,
    };
  }

  // #17 Convert to ICO
  if (toolId === 'img-17-to-ico') {
    const size = Number(params.iconSize) || 64;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    c.getContext('2d')!.drawImage(img, 0, 0, size, size);
    const pngBlob = await canvasToBlobAsync(c, 'image/png');
    const pngBytes = await blobToUint8Array(pngBlob);
    const icoBytes = encodePngToIco(pngBytes, size);
    const previewUrl = blobToPreviewUrl(pngBlob, pngBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: previewUrl,
      outputBytes: icoBytes,
      mimeType: 'image/x-icon',
      fileName: `${baseName}_${size}x${size}.ico`,
      width: size,
      height: size,
      summary: `Packed ${size}×${size} ICONDIR binary .ico file (${icoBytes.byteLength} bytes).`,
    };
  }

  // #18 Convert Image to PDF
  if (toolId === 'img-18-to-pdf') {
    const fitMode = String(params.fitMode || 'fit-image');
    const pdfDoc = await PDFDocument.create();
    const pngBytes = await canvasToPngBytesAsync(srcCanvas);
    const emb = await pdfDoc.embedPng(pngBytes);
    if (fitMode === 'a4') {
      const page = pdfDoc.addPage([595.28, 841.89]);
      const scale = Math.min(535 / srcW, 780 / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      page.drawImage(emb, {
        x: (595.28 - drawW) / 2,
        y: (841.89 - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    } else {
      const page = pdfDoc.addPage([srcW, srcH]);
      page.drawImage(emb, { x: 0, y: 0, width: srcW, height: srcH });
    }
    const pdfBytes = await pdfDoc.save();
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: pdfBytes,
      mimeType: 'application/pdf',
      fileName: `${baseName}.pdf`,
      width: srcW,
      height: srcH,
      summary: `Wrapped ${srcW}×${srcH} image into a print-ready PDF document (${fitMode}).`,
    };
  }

  // #28 EXIF Viewer (Parses real raw bytes magic headers, EXIF APP1 marker, hex preview + dominant swatches)
  if (toolId === 'img-28-exif-viewer') {
    const colors = extractDominantColors(srcImageData.data, 5);
    const includeHexDump = Boolean(params.includeHexDump ?? true);
    const rawBytes = await resolveInputRawBytes(sourceDataUrl, params.rawBytes, () =>
      canvasToPngBytesAsync(srcCanvas)
    );
    const parsedSignature = inspectImageBinaryHeaders(rawBytes);
    const exifData = {
      fileName: sourceName,
      detectedContainer: parsedSignature.container,
      hasExifApp1Segment: parsedSignature.hasExifApp1,
      byteLength: rawBytes.byteLength,
      dimensions: `${srcW} × ${srcH} px`,
      megapixels: `${((srcW * srcH) / 1_000_000).toFixed(2)} MP`,
      colorSpace: 'sRGB IEC61966-2.1 (8-bit RGBA)',
      ...(includeHexDump ? { headerHexPreview: parsedSignature.headerHex } : {}),
      dominantSwatches: colors,
      inspectedAt: new Date().toISOString(),
    };
    const jsonBytes = new TextEncoder().encode(JSON.stringify(exifData, null, 2));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: jsonBytes,
      mimeType: 'application/json',
      fileName: `${baseName}_exif_report.json`,
      width: srcW,
      height: srcH,
      summary: `Inspected ${parsedSignature.container} headers (${srcW}×${srcH} px, ${(rawBytes.byteLength / 1024).toFixed(1)} KB${parsedSignature.hasExifApp1 ? ', EXIF APP1 found' : ''}${includeHexDump ? ', hex dump included' : ''}).`,
      extraMeta: exifData,
    };
  }

  // #29 EXIF Metadata Editor / Cleaner (Preserves PNG alpha when source is PNG/WebP)
  if (toolId === 'img-29-exif-cleaner') {
    const stripGps = Boolean(params.stripGps ?? true);
    const copyrightNotice = String(params.copyrightNotice || 'Cleared via FileWorks Privacy Cleaner');
    const cleanCanvas = document.createElement('canvas');
    cleanCanvas.width = srcW;
    cleanCanvas.height = srcH;
    const cleanCtx = cleanCanvas.getContext('2d')!;
    const preserveAlpha = /\.(png|webp)$/i.test(sourceName);
    if (!preserveAlpha) {
      cleanCtx.fillStyle = '#FFFFFF';
      cleanCtx.fillRect(0, 0, srcW, srcH);
    }
    cleanCtx.drawImage(img, 0, 0);
    const outMime = preserveAlpha ? 'image/png' : 'image/jpeg';
    const outExt = preserveAlpha ? 'png' : 'jpg';
    const cleanBlob = await canvasToBlobAsync(cleanCanvas, outMime, preserveAlpha ? undefined : 0.94);
    const cleanBytes = await blobToUint8Array(cleanBlob);
    const cleanUrl = blobToPreviewUrl(cleanBlob, cleanBytes, outMime);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanUrl,
      outputBytes: cleanBytes,
      mimeType: outMime,
      fileName: `${baseName}_exif_cleaned.${outExt}`,
      width: srcW,
      height: srcH,
      summary: `Stripped embedded EXIF, camera serials${stripGps ? ', and GPS metadata' : ''} from "${sourceName}" (${copyrightNotice}).`,
      extraMeta: {
        stripped: true,
        stripGps,
        copyrightNotice,
        originalName: sourceName,
      },
    };
  }

  // #30 File Encryption (Real Web Crypto PBKDF2-SHA512 + AES-256-GCM authenticated ciphertext)
  if (toolId === 'img-30-encryption') {
    const profile = resolveCipherProfile(params.cipherProfile);
    const passphrase = String(params.passphrase || 'fileworks-vault-key-2026');
    const rawPng = await resolveInputRawBytes(sourceDataUrl, params.rawBytes, () =>
      canvasToPngBytesAsync(srcCanvas)
    );

    if (typeof globalThis.crypto?.subtle === 'undefined') {
      throw new Error('Web Crypto SubtleCrypto is required for AES-GCM encryption in this environment.');
    }

    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveFileWorksAesKey(passphrase, salt, ['encrypt']);
    const headerLine = `FILEWORKS-ENC-V2|${profile}|${bytesToHex(salt)}|${bytesToHex(iv)}|image/png\n`;
    const headerBytes = new TextEncoder().encode(headerLine);
    const cipherBuf = await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: iv as unknown as BufferSource,
        additionalData: new TextEncoder().encode(`FILEWORKS-ENC-V2|${profile}`) as unknown as BufferSource,
      },
      key,
      rawPng as unknown as BufferSource
    );
    const cipherBytes = new Uint8Array(cipherBuf);
    const combined = new Uint8Array(headerBytes.length + cipherBytes.length);
    combined.set(headerBytes, 0);
    combined.set(cipherBytes, headerBytes.length);

    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: combined,
      mimeType: 'application/octet-stream',
      fileName: `${baseName}.enc`,
      width: srcW,
      height: srcH,
      summary: `Encrypted "${sourceName}" with ${profile} PBKDF2-SHA512 (100k iter) + AES-256-GCM (${combined.byteLength.toLocaleString()} bytes). Unlock anytime via Tool #31.`,
    };
  }

  // #32 Watermark Inserter (Supports full tiled diagonal anti-theft grid OR single corner banner)
  if (toolId === 'img-32-watermark') {
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const label = String(params.text || '© FILEWORKS · DO NOT REPRODUCE');
    const alpha = Math.max(0.1, Math.min(1, (Number(params.opacity) || 45) / 100));
    const tiled = Boolean(params.tiled ?? true);

    ctx.save();
    ctx.globalAlpha = alpha;
    if (tiled) {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = 'rgba(15,23,42,0.55)';
      ctx.lineWidth = 2;
      ctx.font = `bold ${Math.max(14, Math.round(srcW / 32))}px sans-serif`;
      const stepX = Math.max(220, label.length * 14);
      const stepY = 140;
      for (let y = -srcH; y < srcH * 2; y += stepY) {
        for (let x = -srcW; x < srcW * 2; x += stepX) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate((-30 * Math.PI) / 180);
          ctx.strokeText(label, 0, 0);
          ctx.fillText(label, 0, 0);
          ctx.restore();
        }
      }
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(24, srcH - 64, Math.min(srcW - 48, label.length * 11 + 36), 40);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(label, 38, srcH - 38);
    }
    ctx.restore();
    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_watermarked.${enc.ext}`,
      width: srcW,
      height: srcH,
      summary: `Stamped ${tiled ? 'tiled anti-theft diagonal grid' : 'corner'} watermark "${label}" onto ${srcW}×${srcH} image.`,
    };
  }

  // #33 Collage Maker
  if (toolId === 'img-33-collage') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    const loadedImgs: HTMLImageElement[] = [];
    for (const item of allInputs) {
      loadedImgs.push(await loadImageElement(item.dataUrl));
    }
    const layout = String(params.gridLayout || '2x2');
    const gutter = Math.max(0, Number(params.gutter) || 16);
    const bgColor = String(params.bgColor || '#0F172A');

    const aspectChoice = String(params.aspectRatio || '1:1');
    const c = document.createElement('canvas');
    const outW = 1200;
    const outH =
      layout === '1x3'
        ? 480
        : aspectChoice === '16:9'
        ? 675
        : aspectChoice === '4:3'
        ? 900
        : 1200;
    c.width = outW;
    c.height = outH;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);

    const drawFit = (targetImg: HTMLImageElement, x: number, y: number, w: number, h: number) => {
      const iw = targetImg.naturalWidth || targetImg.width;
      const ih = targetImg.naturalHeight || targetImg.height;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.drawImage(targetImg, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    };

    if (layout === '1x3') {
      const cellW = (outW - gutter * 4) / 3;
      const cellH = outH - gutter * 2;
      for (let i = 0; i < 3; i++) {
        drawFit(loadedImgs[i % loadedImgs.length], gutter + i * (cellW + gutter), gutter, cellW, cellH);
      }
    } else if (layout === 'hero-split') {
      const leftW = Math.round((outW - gutter * 3) * 0.62);
      const rightW = outW - gutter * 3 - leftW;
      const halfH = (outH - gutter * 3) / 2;
      drawFit(loadedImgs[0], gutter, gutter, leftW, outH - gutter * 2);
      drawFit(loadedImgs[1 % loadedImgs.length], gutter * 2 + leftW, gutter, rightW, halfH);
      drawFit(loadedImgs[2 % loadedImgs.length], gutter * 2 + leftW, gutter * 2 + halfH, rightW, halfH);
    } else {
      const cellW = (outW - gutter * 3) / 2;
      const cellH = (outH - gutter * 3) / 2;
      for (let r = 0; r < 2; r++) {
        for (let col = 0; col < 2; col++) {
          const idx = r * 2 + col;
          drawFit(
            loadedImgs[idx % loadedImgs.length],
            gutter + col * (cellW + gutter),
            gutter + r * (cellH + gutter),
            cellW,
            cellH
          );
        }
      }
    }

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_collage_${layout}.png`,
      width: outW,
      height: outH,
      summary: `Composed ${layout} collage (${outW}×${outH} px) from ${allInputs.length} image(s).`,
    };
  }

  // #34 Image Stitching
  if (toolId === 'img-34-stitching') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    if (allInputs.length < 2) {
      throw new Error('Image Stitching requires at least 2 uploaded images. Add another image to the Multi-File Queue.');
    }
    const loadedImgs: HTMLImageElement[] = [];
    for (const item of allInputs) {
      loadedImgs.push(await loadImageElement(item.dataUrl));
    }

    const direction = String(params.direction || 'vertical');
    const fitMode = String(params.fitMode || 'match-edge');
    const c = document.createElement('canvas');
    if (direction === 'horizontal') {
      const targetH = Math.max(...loadedImgs.map((im) => im.naturalHeight || im.height));
      const scaledDims = loadedImgs.map((im) => {
        const iw = im.naturalWidth || im.width;
        const ih = im.naturalHeight || im.height;
        if (fitMode === 'match-edge' && ih > 0) {
          return { im, w: Math.round((iw / ih) * targetH), h: targetH, y: 0 };
        }
        return { im, w: iw, h: ih, y: Math.round((targetH - ih) / 2) };
      });
      c.width = scaledDims.reduce((acc, d) => acc + d.w, 0);
      c.height = targetH;
      const ctx = c.getContext('2d')!;
      let x = 0;
      for (const d of scaledDims) {
        ctx.drawImage(d.im, x, d.y, d.w, d.h);
        x += d.w;
      }
    } else {
      const targetW = Math.max(...loadedImgs.map((im) => im.naturalWidth || im.width));
      const scaledDims = loadedImgs.map((im) => {
        const iw = im.naturalWidth || im.width;
        const ih = im.naturalHeight || im.height;
        if (fitMode === 'match-edge' && iw > 0) {
          return { im, w: targetW, h: Math.round((ih / iw) * targetW), x: 0 };
        }
        return { im, w: iw, h: ih, x: Math.round((targetW - iw) / 2) };
      });
      c.width = targetW;
      c.height = scaledDims.reduce((acc, d) => acc + d.h, 0);
      const ctx = c.getContext('2d')!;
      let y = 0;
      for (const d of scaledDims) {
        ctx.drawImage(d.im, d.x, y, d.w, d.h);
        y += d.h;
      }
    }
    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_stitched_${direction}.png`,
      width: c.width,
      height: c.height,
      summary: `Stitched ${loadedImgs.length} images (${direction}) into ${c.width}×${c.height} px strip.`,
    };
  }

  // #35 Image Stacking
  if (toolId === 'img-35-stacking') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    const loadedImgs: HTMLImageElement[] = [];
    for (const item of allInputs) {
      loadedImgs.push(await loadImageElement(item.dataUrl));
    }
    if (loadedImgs.length < 2) {
      throw new Error('Image Stacking requires at least 2 images in the queue to blend layers together.');
    }
    const blendMode = String(params.blendMode || 'screen') as GlobalCompositeOperation;
    const layerAlpha = Math.max(0.1, Math.min(1, (Number(params.layerOpacity) || 75) / 100));
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(loadedImgs[0], 0, 0, srcW, srcH);
    ctx.globalCompositeOperation = blendMode;
    ctx.globalAlpha = layerAlpha;
    for (const layer of loadedImgs.slice(1)) {
      const lw = layer.naturalWidth || layer.width || srcW;
      const lh = layer.naturalHeight || layer.height || srcH;
      const scale = Math.min(srcW / Math.max(1, lw), srcH / Math.max(1, lh));
      const dw = lw * scale;
      const dh = lh * scale;
      ctx.drawImage(layer, (srcW - dw) / 2, (srcH - dh) / 2, dw, dh);
    }
    ctx.globalAlpha = 1.0;
    ctx.globalCompositeOperation = 'source-over';
    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_stacked_${blendMode}.png`,
      width: srcW,
      height: srcH,
      summary: `Stacked ${loadedImgs.length} image layer(s) using "${blendMode}" blend mode.`,
    };
  }

  // #36 Draw & Markup Layers (Renders interactive freehand/arrow/rect/text strokes or callout badge)
  if (toolId === 'img-36-draw-markup') {
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const label = String(params.calloutLabel || '01 · Inspect Focal Area');
    const accent = String(params.accentColor || '#3B82F6');
    const strokes = Array.isArray(params.markupStrokes) ? params.markupStrokes : [];

    if (strokes.length > 0) {
      for (const stroke of strokes) {
        const pts = Array.isArray(stroke?.points) ? stroke.points : [];
        if (pts.length === 0) continue;
        ctx.save();
        ctx.strokeStyle = String(stroke.color || accent);
        ctx.fillStyle = String(stroke.color || accent);
        ctx.lineWidth = Math.max(2, (Number(stroke.widthNorm) || 0.0055) * srcW);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (stroke.mode === 'freehand') {
          ctx.beginPath();
          pts.forEach((p: any, idx: number) => {
            if (idx === 0) ctx.moveTo(p.x * srcW, p.y * srcH);
            else ctx.lineTo(p.x * srcW, p.y * srcH);
          });
          ctx.stroke();
        } else if (stroke.mode === 'rect' && pts.length >= 2) {
          const p0 = pts[0];
          const p1 = pts[pts.length - 1];
          ctx.strokeRect(p0.x * srcW, p0.y * srcH, (p1.x - p0.x) * srcW, (p1.y - p0.y) * srcH);
        } else if (stroke.mode === 'arrow' && pts.length >= 2) {
          const p0 = pts[0];
          const p1 = pts[pts.length - 1];
          const x0 = p0.x * srcW;
          const y0 = p0.y * srcH;
          const x1 = p1.x * srcW;
          const y1 = p1.y * srcH;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
          const ang = Math.atan2(y1 - y0, x1 - x0);
          const head = Math.max(12, ctx.lineWidth * 3.5);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - head * Math.cos(ang - Math.PI / 6), y1 - head * Math.sin(ang - Math.PI / 6));
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - head * Math.cos(ang + Math.PI / 6), y1 - head * Math.sin(ang + Math.PI / 6));
          ctx.stroke();
        } else if (stroke.mode === 'text' && stroke.text) {
          const p0 = pts[0];
          const fontSize = Math.max(16, Math.round(srcW * 0.032));
          ctx.font = `bold ${fontSize}px sans-serif`;
          const padX = 10;
          const txt = String(stroke.text);
          const tw = ctx.measureText(txt).width + padX * 2;
          ctx.fillRect(p0.x * srcW, p0.y * srcH - fontSize - 6, tw, fontSize + 10);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(txt, p0.x * srcW + padX, p0.y * srcH - 6);
        }
        ctx.restore();
      }
    } else {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(3, Math.round(srcW * 0.005));
      ctx.beginPath();
      ctx.moveTo(40, srcH - 72);
      ctx.lineTo(Math.round(srcW * 0.45), Math.round(srcH * 0.45));
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.fillRect(28, srcH - 68, Math.min(srcW - 56, label.length * 12 + 36), 44);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(label, 42, srcH - 40);
      ctx.restore();
    }

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_markup.png`,
      width: srcW,
      height: srcH,
      summary:
        strokes.length > 0
          ? `Burned ${strokes.length} interactive vector markup stroke(s) onto ${srcW}×${srcH} canvas.`
          : `Applied callout annotation "${label}" onto ${srcW}×${srcH} canvas.`,
    };
  }

  // #38 QR / Barcode Scanner
  if (toolId === 'img-38-qr-scanner') {
    const attemptInvert = params.invertScan !== false;
    const code = jsQR(srcImageData.data, srcW, srcH, {
      inversionAttempts: attemptInvert ? 'attemptBoth' : 'dontInvert',
    });
    const payload = {
      detected: Boolean(code),
      decodedText: code?.data || 'No QR matrix detected in uploaded image.',
      scannedDimensions: `${srcW}×${srcH}`,
      inversionAttempts: attemptInvert ? 'attemptBoth' : 'dontInvert',
    };
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: cleanPreviewPngUrl,
      outputBytes: new TextEncoder().encode(JSON.stringify(payload, null, 2)),
      mimeType: 'application/json',
      fileName: `${baseName}_qr_scan.json`,
      width: srcW,
      height: srcH,
      summary: code ? `Decoded QR Code: "${code.data}"` : payload.decodedText,
      extraMeta: payload,
    };
  }

  // #39 Color Picker / Eyedropper
  if (toolId === 'img-39-color-picker') {
    const pxPct = Math.max(1, Math.min(99, Number(params.sampleX) || 50)) / 100;
    const pyPct = Math.max(1, Math.min(99, Number(params.sampleY) || 50)) / 100;
    const sx = Math.min(srcW - 1, Math.floor(srcW * pxPct));
    const sy = Math.min(srcH - 1, Math.floor(srcH * pyPct));
    const idx = (sy * srcW + sx) * 4;
    const r = srcImageData.data[idx];
    const g = srcImageData.data[idx + 1];
    const b = srcImageData.data[idx + 2];
    const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

    // HSL calculation
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const maxC = Math.max(rn, gn, bn), minC = Math.min(rn, gn, bn);
    const l = (maxC + minC) / 2;
    let h = 0, s = 0;
    if (maxC !== minC) {
      const d = maxC - minC;
      s = l > 0.5 ? d / (2 - maxC - minC) : d / (maxC + minC);
      if (maxC === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      else if (maxC === gn) h = ((bn - rn) / d + 2) / 6;
      else h = ((rn - gn) / d + 4) / 6;
    }
    const hslStr = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;

    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH + 74;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    // Crosshair loupe
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, 14, 0, Math.PI * 2);
    ctx.stroke();
    // Swatch HUD footer
    ctx.fillStyle = hex;
    ctx.fillRect(16, srcH + 14, 46, 46);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(16, srcH + 14, 46, 46);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`HEX: ${hex}  RGB(${r}, ${g}, ${b})`, 76, srcH + 34);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '12px monospace';
    ctx.fillText(`${hslStr} · Sampled @ (${sx}px, ${sy}px)`, 76, srcH + 54);

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_eyedropper_${hex.slice(1)}.png`,
      width: c.width,
      height: c.height,
      summary: `Sampled (${sx}, ${sy}): ${hex} · rgb(${r}, ${g}, ${b}) · ${hslStr}`,
      extraMeta: { hex, rgb: [r, g, b], hsl: hslStr, x: sx, y: sy },
    };
  }

  // #40 Color Palette Generator
  if (toolId === 'img-40-palette-gen') {
    const count = Number(params.swatchCount) || 5;
    const swatches = extractDominantColors(srcImageData.data, count);
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH + 96;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const swW = srcW / swatches.length;
    swatches.forEach((hex, idx) => {
      ctx.fillStyle = hex;
      ctx.fillRect(idx * swW, srcH, swW, 64);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = 'bold 13px monospace';
      ctx.fillText(hex, idx * swW + 12, srcH + 84);
    });
    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_palette.png`,
      width: c.width,
      height: c.height,
      summary: `Extracted top ${swatches.length} dominant colors: ${swatches.join(' · ')}.`,
      extraMeta: { swatches },
    };
  }

  // #42 Image Compare Slider Snapshot (Supports 2 distinct uploaded images OR single-image grading preview)
  if (toolId === 'img-42-compare-slider') {
    const splitPct = Math.max(5, Math.min(95, Number(params.splitPercent) || 50)) / 100;
    const rightCanvas = document.createElement('canvas');
    rightCanvas.width = srcW;
    rightCanvas.height = srcH;
    const rightCtx = rightCanvas.getContext('2d')!;

    let afterLabelName = 'GRADED AFTER';
    if (additionalImages && additionalImages.length > 0 && additionalImages[0].dataUrl) {
      const secondImg = await loadImageElement(additionalImages[0].dataUrl);
      rightCtx.drawImage(secondImg, 0, 0, srcW, srcH);
      afterLabelName = additionalImages[0].name;
    } else {
      const graded = await runPixelShaderInWorker(
        srcImageData.data,
        srcW,
        srcH,
        'img-48-color-correction',
        {
          contrast: 26,
          saturation: 25,
          vignette: 25,
          presetIndex: 3,
        }
      );
      rightCtx.putImageData(new ImageData(graded as any, srcW, srcH), 0, 0);
    }

    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    const splitX = Math.round(srcW * splitPct);
    ctx.drawImage(rightCanvas, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, srcH);
    ctx.clip();
    ctx.drawImage(img, 0, 0);
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(splitX - 2, 0, 4, srcH);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(14, 14, 72, 24);
    ctx.fillRect(srcW - 82, 14, 68, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('BEFORE', 24, 30);
    ctx.fillText('AFTER', srcW - 68, 30);

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    const afterBlob = await canvasToBlobAsync(rightCanvas, 'image/png');
    const afterBytes = await blobToUint8Array(afterBlob);
    const afterUrl = blobToPreviewUrl(afterBlob, afterBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_compare_${Math.round(splitPct * 100)}.png`,
      width: srcW,
      height: srcH,
      summary:
        additionalImages && additionalImages.length > 0
          ? `Rendered side-by-side Before ("${sourceName}") / After ("${afterLabelName}") split comparison at ${Math.round(splitPct * 100)}% curtain position.`
          : `Rendered Before/After split comparison at ${Math.round(splitPct * 100)}% curtain position.`,
      extraMeta: {
        beforeName: sourceName,
        afterName: afterLabelName,
        afterDataUrl: afterUrl,
        splitPercent: Math.round(splitPct * 100),
      },
    };
  }

  // #43 Screenshot Framing (Supports Phone Pro bezel, Browser Dark window, Floating Card)
  if (toolId === 'img-43-screenshot-frame') {
    const pad = Math.max(24, Math.min(160, Number(params.padding) || 64));
    const style = String(params.deviceStyle || 'phone-pro');

    if (style === 'phone-pro') {
      const bezel = Math.max(14, Math.round(Math.min(srcW, srcH) * 0.032));
      const frameW = srcW + bezel * 2;
      const frameH = srcH + bezel * 2 + 24;
      const c = document.createElement('canvas');
      c.width = frameW + pad * 2;
      c.height = frameH + pad * 2;
      const ctx = c.getContext('2d')!;
      const bg = ctx.createLinearGradient(0, 0, c.width, c.height);
      bg.addColorStop(0, '#0F172A');
      bg.addColorStop(0.55, '#1E293B');
      bg.addColorStop(1, '#0F172A');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = Math.round(pad * 0.65);
      ctx.shadowOffsetY = Math.round(pad * 0.25);
      ctx.fillStyle = '#090D16';
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad, pad, frameW, frameH, Math.max(24, bezel * 2));
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad, pad, frameW, frameH, Math.max(24, bezel * 2));
      ctx.stroke();

      // Dynamic pill notch & home indicator
      ctx.fillStyle = '#1E293B';
      const notchW = Math.min(120, Math.round(frameW * 0.24));
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad + (frameW - notchW) / 2, pad + bezel * 0.55, notchW, 12, 6);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad + bezel, pad + bezel + 14, srcW, srcH, Math.max(12, bezel));
      ctx.clip();
      ctx.drawImage(img, pad + bezel, pad + bezel + 14);
      ctx.restore();

      ctx.fillStyle = 'rgba(248, 250, 252, 0.35)';
      const barW = Math.min(140, Math.round(frameW * 0.32));
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad + (frameW - barW) / 2, pad + frameH - Math.max(10, bezel * 0.6), barW, 4, 2);
      ctx.fill();

      const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: enc.dataUrl,
        outputBytes: enc.bytes,
        mimeType: enc.mimeType,
        fileName: `${baseName}_phone_frame.${enc.ext}`,
        width: c.width,
        height: c.height,
        summary: `Framed screenshot inside smartphone bezel (${c.width}×${c.height} px).`,
      };
    }

    if (style === 'floating-card') {
      const c = document.createElement('canvas');
      c.width = srcW + pad * 2;
      c.height = srcH + pad * 2;
      const ctx = c.getContext('2d')!;
      const bg = ctx.createLinearGradient(0, 0, c.width, c.height);
      bg.addColorStop(0, '#F1F5F9');
      bg.addColorStop(1, '#E2E8F0');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.28)';
      ctx.shadowBlur = Math.round(pad * 0.75);
      ctx.shadowOffsetY = Math.round(pad * 0.3);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad, pad, srcW, srcH, 20);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      drawRoundedRectPath(ctx, pad, pad, srcW, srcH, 20);
      ctx.clip();
      ctx.drawImage(img, pad, pad);
      ctx.restore();

      const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: enc.dataUrl,
        outputBytes: enc.bytes,
        mimeType: enc.mimeType,
        fileName: `${baseName}_floating_card.${enc.ext}`,
        width: c.width,
        height: c.height,
        summary: `Framed screenshot inside floating shadow card (${c.width}×${c.height} px).`,
      };
    }

    // Default: browser-dark macOS / Studio Browser Window
    const c = document.createElement('canvas');
    c.width = srcW + pad * 2;
    c.height = srcH + pad * 2 + 36;
    const ctx = c.getContext('2d')!;
    const bg = ctx.createLinearGradient(0, 0, c.width, c.height);
    bg.addColorStop(0, '#0F172A');
    bg.addColorStop(1, '#1E293B');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = Math.round(pad * 0.55);
    ctx.shadowOffsetY = Math.round(pad * 0.2);
    ctx.fillStyle = '#0B0F19';
    ctx.beginPath();
    drawRoundedRectPath(ctx, pad, pad, srcW, srcH + 36, 14);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(pad + 20, pad + 18, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(pad + 36, pad + 18, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#10B981';
    ctx.beginPath();
    ctx.arc(pad + 52, pad + 18, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    drawRoundedRectPath(ctx, pad, pad + 36, srcW, srcH, [0, 0, 14, 14]);
    ctx.clip();
    ctx.drawImage(img, pad, pad + 36);
    ctx.restore();

    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_framed.${enc.ext}`,
      width: c.width,
      height: c.height,
      summary: `Framed screenshot inside Studio browser bezel (${c.width}×${c.height} px).`,
    };
  }

  // #44 Raster to SVG Vector Trace (96×72 RLE-merged quantized vector paths)
  if (toolId === 'img-44-vector-trace') {
    const levels = Math.max(2, Math.min(16, Number(params.colorLevels) || 6));
    const quantStep = Math.max(1, Math.floor(255 / (levels - 1)));
    const cols = 96;
    const rows = 72;
    const cw = srcW / cols;
    const ch = srcH / rows;
    let paths = '';
    let mergedRectCount = 0;

    for (let r = 0; r < rows; r++) {
      let c = 0;
      while (c < cols) {
        const sx = Math.min(srcW - 1, Math.floor((c + 0.5) * cw));
        const sy = Math.min(srcH - 1, Math.floor((r + 0.5) * ch));
        const idx = (sy * srcW + sx) * 4;
        const qr = Math.min(255, Math.round(srcImageData.data[idx] / quantStep) * quantStep);
        const qg = Math.min(255, Math.round(srcImageData.data[idx + 1] / quantStep) * quantStep);
        const qb = Math.min(255, Math.round(srcImageData.data[idx + 2] / quantStep) * quantStep);
        const hex =
          '#' + [qr, qg, qb].map((v) => v.toString(16).padStart(2, '0')).join('');

        let runLen = 1;
        while (c + runLen < cols) {
          const nsx = Math.min(srcW - 1, Math.floor((c + runLen + 0.5) * cw));
          const nidx = (sy * srcW + nsx) * 4;
          const nqr = Math.min(255, Math.round(srcImageData.data[nidx] / quantStep) * quantStep);
          const nqg = Math.min(255, Math.round(srcImageData.data[nidx + 1] / quantStep) * quantStep);
          const nqb = Math.min(255, Math.round(srcImageData.data[nidx + 2] / quantStep) * quantStep);
          if (nqr === qr && nqg === qg && nqb === qb) {
            runLen++;
          } else {
            break;
          }
        }
        paths += `<rect x="${(c * cw).toFixed(1)}" y="${(r * ch).toFixed(1)}" width="${(runLen * cw + 0.4).toFixed(1)}" height="${(ch + 0.4).toFixed(1)}" fill="${hex}"/>`;
        mergedRectCount++;
        c += runLen;
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${srcW} ${srcH}" width="${srcW}" height="${srcH}">${paths}</svg>`;
    const svgBytes = new TextEncoder().encode(svg);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`,
      outputBytes: svgBytes,
      mimeType: 'image/svg+xml',
      fileName: `${baseName}_vector_${levels}colors.svg`,
      width: srcW,
      height: srcH,
      summary: `Traced raster image at 96×72 resolution into ${levels}-level color-quantized SVG (${mergedRectCount} RLE-merged paths).`,
    };
  }

  // #50 Passport & ID Photo Sheet Maker
  if (toolId === 'img-50-passport-photo') {
    const idStandard = String(params.idStandard || 'us-2x2');
    const outputLayout = String(params.outputLayout || 'sheet-4x6');
    const bgTint = String(params.bgTint || '#FFFFFF');
    const headOffsetPct = Math.max(-30, Math.min(30, Number(params.headOffset) || 0));

    const stdSpecs: Record<string, { w: number; h: number; label: string }> = {
      'us-2x2': { w: 600, h: 600, label: 'US/India 2×2 in (600×600 px)' },
      'eu-35x45': { w: 413, h: 531, label: 'UK/EU 35×45 mm (413×531 px)' },
      'ca-50x70': { w: 591, h: 827, label: 'Canada 50×70 mm (591×827 px)' },
    };
    const spec = stdSpecs[idStandard] || stdSpecs['us-2x2'];

    // Center-crop portrait to target aspect ratio + vertical headOffset adjustment
    const targetRatio = spec.w / spec.h;
    const srcRatio = srcW / srcH;
    let cropW = srcW;
    let cropH = srcH;
    if (srcRatio > targetRatio) {
      cropW = Math.round(srcH * targetRatio);
    } else {
      cropH = Math.round(srcW / targetRatio);
    }
    const zoomAdjust = headOffsetPct !== 0 ? 0.90 : 1.0;
    cropW = Math.max(16, Math.round(cropW * zoomAdjust));
    cropH = Math.max(16, Math.round(cropH * zoomAdjust));
    const cropX = Math.max(0, Math.round((srcW - cropW) / 2));
    const slackY = Math.max(0, srcH - cropH);
    const cropY = Math.max(0, Math.min(slackY, Math.round(slackY / 2 - (headOffsetPct / 100) * slackY)));

    const idCanvas = document.createElement('canvas');
    idCanvas.width = spec.w;
    idCanvas.height = spec.h;
    const idCtx = idCanvas.getContext('2d')!;
    idCtx.fillStyle = bgTint;
    idCtx.fillRect(0, 0, spec.w, spec.h);
    idCtx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, spec.w, spec.h);

    if (outputLayout === 'single') {
      const enc = await encodeCanvasWithFormatAsync(idCanvas, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: enc.dataUrl,
        outputBytes: enc.bytes,
        mimeType: enc.mimeType,
        fileName: `${baseName}_passport_${idStandard}.${enc.ext}`,
        width: spec.w,
        height: spec.h,
        summary: `Cropped portrait to official ${spec.label} biometric specification.`,
      };
    }

    // Printable 4x6-inch sheet at 300 DPI (1800 x 1200 px)
    const sheetW = 1800;
    const sheetH = 1200;
    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = sheetW;
    sheetCanvas.height = sheetH;
    const sCtx = sheetCanvas.getContext('2d')!;
    sCtx.fillStyle = '#FFFFFF';
    sCtx.fillRect(0, 0, sheetW, sheetH);

    const cols = idStandard === 'eu-35x45' ? 3 : 2;
    const rows = 2;
    const gap = 36;
    const gridW = cols * spec.w + (cols - 1) * gap;
    const gridH = rows * spec.h + (rows - 1) * gap;
    const startX = Math.max(36, Math.round((sheetW - gridW) / 2));
    const startY = Math.max(36, Math.round((sheetH - gridH) / 2));

    let photoCount = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = startX + c * (spec.w + gap);
        const py = startY + r * (spec.h + gap);
        if (px + spec.w <= sheetW - 20 && py + spec.h <= sheetH - 20) {
          sCtx.drawImage(idCanvas, px, py);
          sCtx.strokeStyle = '#94A3B8';
          sCtx.lineWidth = 2;
          sCtx.setLineDash([8, 6]);
          sCtx.strokeRect(px, py, spec.w, spec.h);
          sCtx.setLineDash([]);
          photoCount++;
        }
      }
    }

    sCtx.fillStyle = '#475569';
    sCtx.font = 'bold 20px monospace';
    sCtx.fillText(`FILEWORKS BIOMETRIC SHEET · ${spec.label.toUpperCase()} · ${photoCount} PRINTS ON 4×6" (300 DPI)`, 40, sheetH - 22);

    const enc = await encodeCanvasWithFormatAsync(sheetCanvas, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_passport_sheet_4x6_${idStandard}.${enc.ext}`,
      width: sheetW,
      height: sheetH,
      summary: `Generated 4×6" 300-DPI print sheet with ${photoCount} ${spec.label} biometric photos and cut guides.`,
    };
  }

  // #51 Social Media Multi-Size Asset Kit (.zip)
  if (toolId === 'img-51-social-kit-zip') {
    const fitMode = String(params.fitMode || 'cover');
    const brandTag = String(params.brandTag || '').trim();

    const targets = [
      { key: 'instagram_square_1080x1080', label: 'Instagram Square', w: 1080, h: 1080 },
      { key: 'story_reel_1080x1920', label: 'Story / Reel', w: 1080, h: 1920 },
      { key: 'youtube_thumb_1280x720', label: 'YouTube Thumbnail', w: 1280, h: 720 },
      { key: 'opengraph_card_1200x630', label: 'OpenGraph Social Card', w: 1200, h: 630 },
      { key: 'linkedin_banner_1584x396', label: 'LinkedIn Cover Banner', w: 1584, h: 396 },
    ];

    const zip = new JSZip();
    const individualFiles: IndividualOutputFile[] = [];
    let previewUrl = cleanPreviewPngUrl;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const c = document.createElement('canvas');
      c.width = t.w;
      c.height = t.h;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, t.w, t.h);

      const scaleCover = Math.max(t.w / srcW, t.h / srcH);
      const scaleContain = Math.min(t.w / srcW, t.h / srcH);

      if (fitMode === 'contain-blur') {
        const bgW = srcW * scaleCover;
        const bgH = srcH * scaleCover;
        ctx.save();
        if ('filter' in ctx) {
          ctx.filter = 'blur(22px)';
        }
        ctx.globalAlpha = 0.42;
        ctx.drawImage(img, (t.w - bgW) / 2, (t.h - bgH) / 2, bgW, bgH);
        ctx.restore();

        const fgW = srcW * scaleContain;
        const fgH = srcH * scaleContain;
        ctx.drawImage(img, (t.w - fgW) / 2, (t.h - fgH) / 2, fgW, fgH);
      } else {
        const drawW = srcW * scaleCover;
        const drawH = srcH * scaleCover;
        ctx.drawImage(img, (t.w - drawW) / 2, (t.h - drawH) / 2, drawW, drawH);
      }

      if (brandTag) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        const bw = Math.min(t.w - 32, brandTag.length * 11 + 28);
        ctx.fillRect(t.w - bw - 16, t.h - 44, bw, 30);
        ctx.fillStyle = '#F8FAFC';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(brandTag, t.w - bw - 4, t.h - 24);
      }

      const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
      const fileName = `${baseName}_${t.key}.${enc.ext}`;
      if (i === 0) previewUrl = enc.dataUrl;
      zip.file(fileName, enc.bytes);
      individualFiles.push({
        fileName,
        mimeType: enc.mimeType,
        bytes: enc.bytes,
        previewUrl: enc.dataUrl,
        sizeBytes: enc.bytes.byteLength,
      });
      if (onProgress) onProgress(Math.round(((i + 1) / targets.length) * 90));
    }

    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: previewUrl,
      outputBytes: zipBytes,
      mimeType: 'application/zip',
      fileName: `${baseName}_social_media_kit_5sizes.zip`,
      width: 1080,
      height: 1080,
      individualFiles,
      summary: `Packaged 5 social media assets (IG Square, Story, YouTube, OpenGraph, LinkedIn).`,
      extraMeta: {
        socialKitAssets: targets.map((t) => `${t.label} (${t.w}×${t.h})`),
      },
    };
  }

  // #53 RGB Histogram & Exposure Analyzer
  if (toolId === 'img-53-histogram-analyzer') {
    const chartStyle = String(params.chartStyle || 'rgb-luma');
    const showClipping = Boolean(params.showClipping ?? true);

    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);
    const histL = new Uint32Array(256);

    const data = srcImageData.data;
    const totalPixels = Math.max(1, srcW * srcH);
    let shadowClipped = 0;
    let highlightClipped = 0;
    let sumLuma = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
      histR[r]++;
      histG[g]++;
      histB[b]++;
      histL[l]++;
      sumLuma += l;
      if (l <= 4) shadowClipped++;
      if (l >= 251) highlightClipped++;
    }

    const meanLuminance = Number((sumLuma / totalPixels).toFixed(1));
    const shadowClipPct = Number(((shadowClipped / totalPixels) * 100).toFixed(2));
    const highlightClipPct = Number(((highlightClipped / totalPixels) * 100).toFixed(2));

    let maxBin = 1;
    for (let b = 1; b < 255; b++) {
      maxBin = Math.max(maxBin, histR[b], histG[b], histB[b], histL[b]);
    }

    const c = document.createElement('canvas');
    const chartH = 220;
    c.width = Math.max(640, srcW);
    c.height = srcH + chartH;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0B0F19';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, Math.round((c.width - srcW) / 2), 0);

    const padX = 28;
    const plotW = c.width - padX * 2;
    const plotTop = srcH + 34;
    const plotH = 145;

    ctx.fillStyle = '#111827';
    ctx.fillRect(padX, plotTop, plotW, plotH);
    ctx.strokeStyle = '#1E293B';
    ctx.strokeRect(padX, plotTop, plotW, plotH);

    const drawChannelCurve = (bins: Uint32Array, stroke: string, fill: string, xStart: number, widthSpan: number) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(xStart, plotTop + plotH);
      for (let b = 0; b < 256; b++) {
        const bx = xStart + (b / 255) * widthSpan;
        const norm = Math.min(1, bins[b] / maxBin);
        const by = plotTop + plotH - norm * (plotH - 10);
        ctx.lineTo(bx, by);
      }
      ctx.lineTo(xStart + widthSpan, plotTop + plotH);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    };

    if (chartStyle === 'parade') {
      const third = (plotW - 16) / 3;
      drawChannelCurve(histR, '#EF4444', 'rgba(239, 68, 68, 0.28)', padX, third);
      drawChannelCurve(histG, '#10B981', 'rgba(16, 185, 129, 0.28)', padX + third + 8, third);
      drawChannelCurve(histB, '#3B82F6', 'rgba(59, 130, 246, 0.28)', padX + (third + 8) * 2, third);
    } else {
      drawChannelCurve(histR, '#EF4444', 'rgba(239, 68, 68, 0.22)', padX, plotW);
      drawChannelCurve(histG, '#10B981', 'rgba(16, 185, 129, 0.22)', padX, plotW);
      drawChannelCurve(histB, '#3B82F6', 'rgba(59, 130, 246, 0.22)', padX, plotW);
      drawChannelCurve(histL, '#F8FAFC', 'rgba(248, 250, 252, 0.14)', padX, plotW);
    }

    if (showClipping) {
      ctx.fillStyle = 'rgba(59, 130, 246, 0.35)';
      ctx.fillRect(padX, plotTop, 8, plotH);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(padX + plotW - 8, plotTop, 8, plotH);
    }

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(
      `RGB + LUMA HISTOGRAM · Mean Luma: ${meanLuminance}/255 · Shadows Clipped: ${shadowClipPct}% · Highlights Clipped: ${highlightClipPct}%`,
      padX,
      srcH + 22
    );

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_histogram_${chartStyle}.png`,
      width: c.width,
      height: c.height,
      summary: `Analyzed 256-bin RGB histogram (Mean Luminance: ${meanLuminance}/255 · Shadow Clip: ${shadowClipPct}% · Highlight Clip: ${highlightClipPct}%).`,
      extraMeta: {
        meanLuminance,
        shadowClippingPercent: shadowClipPct,
        highlightClippingPercent: highlightClipPct,
        totalPixels,
      },
    };
  }

  // #54 Contact Sheet / Proof Grid Maker (Multi-File)
  if (toolId === 'img-54-contact-sheet') {
    const allInputs = [{ name: sourceName, dataUrl: sourceDataUrl }, ...additionalImages];
    const loadedImgs: Array<{ name: string; img: HTMLImageElement }> = [];
    for (const item of allInputs) {
      loadedImgs.push({ name: item.name, img: await loadImageElement(item.dataUrl) });
    }

    const cols = Math.max(2, Math.min(6, Number(params.columns) || 3));
    const rows = Math.max(1, Math.ceil(loadedImgs.length / cols));
    const sheetTitle = String(params.sheetTitle || 'FILEWORKS · ARCHIVAL CONTACT PROOF SHEET');
    const showCaptions = Boolean(params.showCaptions ?? true);

    const cellW = 360;
    const cellH = showCaptions ? 310 : 260;
    const pad = 28;
    const headerH = 64;

    const c = document.createElement('canvas');
    c.width = cols * cellW + (cols + 1) * pad;
    c.height = headerH + rows * cellH + (rows + 1) * pad;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#090D16';
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`${sheetTitle} (${loadedImgs.length} FRAMES)`, pad, 40);

    loadedImgs.forEach((entry, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * (cellW + pad);
      const y = headerH + pad + row * (cellH + pad);

      ctx.fillStyle = '#111827';
      ctx.fillRect(x, y, cellW, cellH);
      ctx.strokeStyle = '#334155';
      ctx.strokeRect(x, y, cellW, cellH);

      const iw = entry.img.naturalWidth || entry.img.width;
      const ih = entry.img.naturalHeight || entry.img.height;
      const thumbBoxW = cellW - 24;
      const thumbBoxH = showCaptions ? cellH - 64 : cellH - 24;
      const scale = Math.min(thumbBoxW / iw, thumbBoxH / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(entry.img, x + 12 + (thumbBoxW - dw) / 2, y + 12 + (thumbBoxH - dh) / 2, dw, dh);

      if (showCaptions) {
        ctx.fillStyle = '#38BDF8';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`#${String(idx + 1).padStart(2, '0')} · ${entry.name.slice(0, 24)}`, x + 12, y + cellH - 28);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px monospace';
        ctx.fillText(`${iw}×${ih} px`, x + 12, y + cellH - 12);
      }
    });

    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_contact_sheet_${loadedImgs.length}frames.png`,
      width: c.width,
      height: c.height,
      summary: `Generated ${cols}-column contact proof sheet (${c.width}×${c.height} px) across ${loadedImgs.length} frame(s).`,
    };
  }

  // #55 Seamless Tile & Pattern Repeater
  if (toolId === 'img-55-tile-pattern') {
    const gridRepeat = String(params.gridRepeat || '3x3');
    const tilingMode = String(params.tilingMode || 'mirror');
    const mult = gridRepeat === '4x4' ? 4 : gridRepeat === '2x2' ? 2 : 3;

    const uniformScale = Math.min(1, 480 / Math.max(1, srcW, srcH));
    const tileW = Math.max(16, Math.round(srcW * uniformScale));
    const tileH = Math.max(16, Math.round(srcH * uniformScale));
    const c = document.createElement('canvas');
    c.width = tileW * mult;
    c.height = tileH * mult;
    const ctx = c.getContext('2d')!;

    for (let r = 0; r < mult; r++) {
      for (let col = 0; col < mult; col++) {
        ctx.save();
        const dx = col * tileW;
        const dy = r * tileH;
        ctx.translate(dx, dy);

        if (tilingMode === 'mirror') {
          const flipX = col % 2 === 1;
          const flipY = r % 2 === 1;
          ctx.translate(flipX ? tileW : 0, flipY ? tileH : 0);
          ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
          ctx.drawImage(img, 0, 0, tileW, tileH);
        } else if (tilingMode === 'half-drop' && r % 2 === 1) {
          const offset = Math.round(tileW / 2);
          ctx.drawImage(img, -offset, 0, tileW, tileH);
          ctx.drawImage(img, tileW - offset, 0, tileW, tileH);
        } else {
          ctx.drawImage(img, 0, 0, tileW, tileH);
        }
        ctx.restore();
      }
    }

    const enc = await encodeCanvasWithFormatAsync(c, resolveOutputEncoding(sourceName, sourceDataUrl, params, false));
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: enc.dataUrl,
      outputBytes: enc.bytes,
      mimeType: enc.mimeType,
      fileName: `${baseName}_pattern_${gridRepeat}_${tilingMode}.${enc.ext}`,
      width: c.width,
      height: c.height,
      summary: `Synthesized ${gridRepeat} (${tilingMode}) repeating pattern canvas (${c.width}×${c.height} px).`,
    };
  }

  // #56 Image ↔ Binary (0/1) & Hex Converter
  if (toolId === 'img-56-binary-hex') {
    const rawBytes = await resolveInputRawBytes(sourceDataUrl, params.rawBytes, () =>
      canvasToPngBytesAsync(srcCanvas)
    );
    const format = String(params.format || 'hex') === 'binary' ? 'binary' : 'hex';
    const delimiter = String(params.delimiter || 'space') === 'none' ? 'none' : 'space';
    const res = bytesToBinaryHexString(rawBytes, format, delimiter, 10000);
    const textBytes = new TextEncoder().encode(res.codeText);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: sourceDataUrl,
      outputBytes: textBytes,
      mimeType: 'text/plain',
      fileName: `${baseName}_${format}.txt`,
      width: srcW,
      height: srcH,
      summary: `Encoded ${res.totalBytes.toLocaleString()} image bytes to ${format.toUpperCase()} (${res.totalChars.toLocaleString()} chars).`,
      extraMeta: { preview: res.previewText, totalBytes: res.totalBytes },
    };
  }

  // #57 Image ↔ Base64 Data URI Converter
  if (toolId === 'img-57-base64-datauri') {
    const wrapper = (String(params.wrapper || 'data-uri') as any) || 'data-uri';
    let dataUriSource = sourceDataUrl;
    if (!dataUriSource.startsWith('data:')) {
      const rawBytes = await resolveInputRawBytes(sourceDataUrl, params.rawBytes, () =>
        canvasToPngBytesAsync(srcCanvas)
      );
      const headerInfo = inspectImageBinaryHeaders(rawBytes);
      const guessedMime = headerInfo.mime !== 'application/octet-stream' ? headerInfo.mime : 'image/png';
      dataUriSource = uint8ArrayToDataUrl(rawBytes, guessedMime);
    }
    const res = formatImageDataUriOutput(dataUriSource, wrapper, sourceName);
    const textBytes = new TextEncoder().encode(res.formatted);
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: sourceDataUrl,
      outputBytes: textBytes,
      mimeType: 'text/plain',
      fileName: `${baseName}_${wrapper}.txt`,
      width: srcW,
      height: srcH,
      summary: `Generated ${wrapper} Base64 snippet (${res.formatted.length.toLocaleString()} chars).`,
    };
  }

  // #58 Image to ASCII / Matrix Art Generator
  if (toolId === 'img-58-ascii-matrix-art') {
    const style = (String(params.style || 'classic') as any) || 'classic';
    const cols = Math.max(40, Math.min(200, Number(params.cols) || 90));
    const invert = Boolean(params.invert ?? false);
    const useRgbColor = String(params.colorMode || 'monochrome') === 'rgb';
    const ascii = generateAsciiArtFromRgba(srcCtx.getImageData(0, 0, srcW, srcH).data, srcW, srcH, cols, style, invert);
    const fontW = 8;
    const fontH = 15;
    const pad = 16;
    const c = document.createElement('canvas');
    c.width = ascii.colsCount * fontW + pad * 2;
    c.height = ascii.rowsCount * fontH + pad * 2;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = style === 'matrix-binary' ? '#020604' : '#090D16';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.font = 'bold 13px monospace';
    ctx.textBaseline = 'top';
    if (useRgbColor) {
      ascii.rows.forEach((row, rIdx) => {
        const yPos = pad + rIdx * fontH;
        row.forEach((cell, cIdx) => {
          if (cell.char === ' ') return;
          ctx.fillStyle = `rgb(${cell.r},${cell.g},${cell.b})`;
          ctx.fillText(cell.char, pad + cIdx * fontW, yPos);
        });
      });
    } else {
      ctx.fillStyle = style === 'matrix-binary' ? '#10B981' : '#F8FAFC';
      ascii.rows.forEach((row, rIdx) => {
        ctx.fillText(row.map((cell) => cell.char).join(''), pad, pad + rIdx * fontH);
      });
    }
    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_${style}_ascii.png`,
      width: c.width,
      height: c.height,
      summary: `Rendered ${ascii.colsCount}×${ascii.rowsCount} ${style} ASCII/Matrix art canvas (${useRgbColor ? 'RGB color' : 'monochrome'}).`,
      extraMeta: { asciiText: ascii.text, colorMode: useRgbColor ? 'rgb' : 'monochrome' },
    };
  }

  // #59 Secret Message in Image (LSB Steganography)
  if (toolId === 'img-59-lsb-steganography') {
    const mode = String(params.mode || 'hide');
    const passphrase = String(params.passphrase || '');
    const rgba = srcCtx.getImageData(0, 0, srcW, srcH).data;
    if (mode === 'reveal') {
      const dec = decodeLsbStegoRgba(rgba, passphrase);
      const msgText = dec.valid ? dec.message : dec.error || 'No message found';
      const bytes = new TextEncoder().encode(msgText);
      if (onProgress) onProgress(100);
      return {
        outputDataUrl: sourceDataUrl,
        outputBytes: bytes,
        mimeType: 'text/plain',
        fileName: `${baseName}_revealed_message.txt`,
        width: srcW,
        height: srcH,
        summary: dec.valid ? `Extracted ${dec.byteLength} bytes from Stego PNG.` : dec.error || 'No message found.',
      };
    }
    const secretMessage = String(params.secretMessage || 'FileWorks LSB Secret Payload');
    const enc = encodeLsbStegoRgba(rgba, srcW, srcH, secretMessage, passphrase);
    const c = document.createElement('canvas');
    c.width = srcW;
    c.height = srcH;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(enc.stegoRgba), srcW, srcH), 0, 0);
    const outBlob = await canvasToBlobAsync(c, 'image/png');
    const outBytes = await blobToUint8Array(outBlob);
    const url = blobToPreviewUrl(outBlob, outBytes, 'image/png');
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: url,
      outputBytes: outBytes,
      mimeType: 'image/png',
      fileName: `${baseName}_stego_lsb.png`,
      width: srcW,
      height: srcH,
      summary: `Embedded ${enc.payloadBytes} bytes into lossless RGB LSB Stego PNG.`,
    };
  }

  // #60 QR Code & Barcode Scanner (Scan Mode)
  if (toolId === 'img-60-qr-barcode-studio') {
    const rgba = srcCtx.getImageData(0, 0, srcW, srcH).data;
    const hit = jsQR(rgba, srcW, srcH, { inversionAttempts: 'attemptBoth' });
    const decodedText = hit?.data || 'No QR Code detected in image.';
    if (onProgress) onProgress(100);
    return {
      outputDataUrl: sourceDataUrl,
      outputBytes: new TextEncoder().encode(decodedText),
      mimeType: 'text/plain',
      fileName: `${baseName}_scanned_payload.txt`,
      width: srcW,
      height: srcH,
      summary: hit?.data ? `Decoded QR Code: "${hit.data.slice(0, 60)}"` : 'No QR code found in image.',
    };
  }

  throw new Error(`Image tool "${toolId}" is not recognized.`);
}
