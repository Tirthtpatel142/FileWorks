import { destroyPdfjsDocument, loadPdfjsDocument } from './pdfjsHelper';

type CachedPdfProxy = Awaited<ReturnType<typeof loadPdfjsDocument>>;

export interface CachedPageRender {
  dataUrl: string;
  width: number;
  height: number;
}

const DOC_CACHE_MAX = 6;
const PAGE_CACHE_MAX = 30;

const docCache = new Map<string, Promise<CachedPdfProxy>>();
const pageCache = new Map<string, CachedPageRender>();

export function computePdfFingerprint(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  if (len === 0) return 'empty';
  let h = (2166136261 ^ len) >>> 0;
  const sampleRanges: Array<[number, number]> = [
    [0, Math.min(len, 512)],
    [Math.max(0, Math.floor(len / 2) - 256), Math.min(len, Math.floor(len / 2) + 256)],
    [Math.max(0, len - 512), len],
  ];
  for (const [start, end] of sampleRanges) {
    for (let i = start; i < end; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return `${len}:${h.toString(16)}`;
}

function hashCacheKeySecret(secret: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < secret.length; i++) {
    h ^= secret.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16);
}

export async function getCachedPdfDocument(
  bytes: Uint8Array,
  password?: string
): Promise<{
  fingerprint: string;
  doc: CachedPdfProxy;
}> {
  const baseFp = computePdfFingerprint(bytes);
  const fingerprint = password ? `${baseFp}:pw:${hashCacheKeySecret(password)}` : baseFp;
  const existing = docCache.get(fingerprint);
  if (existing) {
    docCache.delete(fingerprint);
    docCache.set(fingerprint, existing);
    try {
      const doc = await existing;
      return { fingerprint, doc };
    } catch {
      docCache.delete(fingerprint);
    }
  }

  const loadPromise = loadPdfjsDocument(bytes, password);
  docCache.set(fingerprint, loadPromise);

  if (docCache.size > DOC_CACHE_MAX) {
    const oldestKey = docCache.keys().next().value;
    if (oldestKey && oldestKey !== fingerprint) {
      const oldestPromise = docCache.get(oldestKey);
      docCache.delete(oldestKey);
      if (oldestPromise) {
        void oldestPromise
          .then((d) => destroyPdfjsDocument(d as any))
          .catch(() => {});
      }
    }
  }

  try {
    const doc = await loadPromise;
    return { fingerprint, doc };
  } catch (err) {
    docCache.delete(fingerprint);
    throw err;
  }
}

export function getCachedPageRender(
  fingerprint: string,
  pageNum: number,
  widthBucket: number,
  rotationDeg = 0
): CachedPageRender | null {
  const key = `${fingerprint}:p${pageNum}:w${widthBucket}:r${rotationDeg}`;
  const found = pageCache.get(key);
  if (!found) return null;
  pageCache.delete(key);
  pageCache.set(key, found);
  return found;
}

export function setCachedPageRender(
  fingerprint: string,
  pageNum: number,
  widthBucket: number,
  rotationDeg: number,
  entry: CachedPageRender
): void {
  const key = `${fingerprint}:p${pageNum}:w${widthBucket}:r${rotationDeg}`;
  if (pageCache.has(key)) {
    pageCache.delete(key);
  }
  pageCache.set(key, entry);
  while (pageCache.size > PAGE_CACHE_MAX) {
    const oldestKey = pageCache.keys().next().value;
    if (!oldestKey) break;
    pageCache.delete(oldestKey);
  }
}

export async function renderCachedPdfPageDataUrl(
  bytes: Uint8Array,
  pageNum: number,
  targetWidthPx = 360,
  signal?: AbortSignal,
  password?: string
): Promise<CachedPageRender | null> {
  if (typeof document === 'undefined' || !bytes || bytes.byteLength === 0) return null;
  const baseFp = computePdfFingerprint(bytes);
  const fingerprint = password ? `${baseFp}:pw:${hashCacheKeySecret(password)}` : baseFp;
  const bucketW = Math.max(120, Math.round(targetWidthPx / 40) * 40);
  const cached = getCachedPageRender(fingerprint, pageNum, bucketW, 0);
  if (cached) return cached;

  const { doc } = await getCachedPdfDocument(bytes, password);
  if (signal?.aborted) return null;
  const safePage = Math.max(1, Math.min(doc.numPages || 1, pageNum));
  const page = await doc.getPage(safePage);
  if (signal?.aborted) return null;

  const vp1 = page.getViewport({ scale: 1 });
  const scale = bucketW / Math.max(1, vp1.width);
  const vp = page.getViewport({ scale });
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
  const pixelW = Math.max(1, Math.round(vp.width * dpr));
  const pixelH = Math.max(1, Math.round(vp.height * dpr));

  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pixelW, pixelH);

  const renderTask = page.render({
    canvasContext: ctx,
    canvas,
    viewport: vp,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  } as any);

  const abortListener = () => {
    try {
      renderTask.cancel();
    } catch {
      // ignore cancel errors
    }
  };
  if (signal) {
    signal.addEventListener('abort', abortListener, { once: true });
  }

  try {
    await renderTask.promise;
    if (signal?.aborted) return null;
    const entry: CachedPageRender = {
      dataUrl: canvas.toDataURL('image/png'),
      width: Math.round(vp.width),
      height: Math.round(vp.height),
    };
    setCachedPageRender(fingerprint, safePage, bucketW, 0, entry);
    return entry;
  } finally {
    if (signal) signal.removeEventListener('abort', abortListener);
  }
}
