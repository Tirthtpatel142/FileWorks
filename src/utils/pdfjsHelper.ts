let registeredWorkerSrc: string | null = null;
let pdfjsModulePromise: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null;

export function setPdfjsWorkerUrl(url: string) {
  registeredWorkerSrc = url;
}

export async function getPdfjsLib() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  const pdfjs = await pdfjsModulePromise;
  if (
    typeof window !== 'undefined' &&
    registeredWorkerSrc &&
    pdfjs.GlobalWorkerOptions.workerSrc !== registeredWorkerSrc
  ) {
    pdfjs.GlobalWorkerOptions.workerSrc = registeredWorkerSrc;
  }
  return pdfjs;
}

export class PdfPasswordError extends Error {
  readonly reason: 'need' | 'incorrect';
  constructor(reason: 'need' | 'incorrect', message?: string) {
    super(
      message ||
        (reason === 'incorrect'
          ? 'Incorrect password. Please try again.'
          : 'This PDF is password-protected.')
    );
    this.name = 'PasswordException';
    this.reason = reason;
  }
}

export function classifyPdfPasswordError(err: unknown): 'need' | 'incorrect' | null {
  if (!err) return null;
  if (err instanceof PdfPasswordError) return err.reason;
  const anyErr = err as any;
  const code = Number(anyErr?.code);
  if (code === 2) return 'incorrect';
  if (code === 1) return 'need';
  const name = String(anyErr?.name || '');
  const msg = String(anyErr?.message || err || '').toLowerCase();
  if (name === 'PasswordException' || msg.includes('password')) {
    if (msg.includes('incorrect') || msg.includes('wrong')) return 'incorrect';
    return 'need';
  }
  return null;
}

export async function loadPdfjsDocument(bytes: Uint8Array, password?: string) {
  const pdfjs = await getPdfjsLib();
  const useWorker =
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    Boolean(registeredWorkerSrc || pdfjs.GlobalWorkerOptions.workerSrc);

  // Clone input Uint8Array so worker message transfer never detaches the caller's source buffer
  const safeCopy = bytes.slice();
  const loadingTask = pdfjs.getDocument({
    data: safeCopy,
    password: password || undefined,
    isEvalSupported: false,
    useWorkerFetch: false,
    disableWorker: !useWorker,
    verbosity: 0,
  } as any);

  return await new Promise<Awaited<typeof loadingTask.promise>>((resolve, reject) => {
    let settled = false;
    loadingTask.onPassword = (_updatePassword: (pw: string) => void, reason: number) => {
      if (settled) return;
      settled = true;
      const incorrectCode = (pdfjs as any).PasswordResponses?.INCORRECT_PASSWORD ?? 2;
      const kind: 'need' | 'incorrect' = reason === incorrectCode || reason === 2 ? 'incorrect' : 'need';
      void Promise.resolve(loadingTask.destroy()).catch(() => {});
      reject(new PdfPasswordError(kind));
    };

    loadingTask.promise.then(
      (doc) => {
        if (!settled) {
          settled = true;
          resolve(doc);
        }
      },
      (err) => {
        if (settled) return;
        settled = true;
        const pwKind = classifyPdfPasswordError(err);
        if (pwKind) {
          reject(new PdfPasswordError(pwKind, (err as any)?.message));
        } else {
          reject(err);
        }
      }
    );
  });
}

export async function destroyPdfjsDocument(
  doc: Awaited<ReturnType<typeof loadPdfjsDocument>> | null | undefined
): Promise<void> {
  if (!doc) return;
  try {
    await doc.cleanup?.();
  } catch {
    // Ignore cleanup errors
  }
  try {
    await doc.loadingTask?.destroy?.();
  } catch {
    // Ignore destroy errors
  }
}

export async function renderPdfPageToCanvas(
  doc: Awaited<ReturnType<typeof loadPdfjsDocument>>,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetScale = 1.4,
  rotationOffsetDeg = 0,
  options?: { maxDpr?: number; signal?: AbortSignal }
): Promise<{ width: number; height: number }> {
  const safePage = Math.max(1, Math.min(doc.numPages || 1, pageNumber));
  const page = await doc.getPage(safePage);
  const baseViewport = page.getViewport({
    scale: targetScale,
    rotation: ((page.rotate || 0) + rotationOffsetDeg) % 360,
  });

  const maxDpr = options?.maxDpr ?? 1.5;
  const dpr =
    typeof window !== 'undefined' ? Math.min(maxDpr, window.devicePixelRatio || 1) : 1;
  const pixelW = Math.max(1, Math.floor(baseViewport.width * dpr));
  const pixelH = Math.max(1, Math.floor(baseViewport.height * dpr));

  canvas.width = pixelW;
  canvas.height = pixelH;
  canvas.style.width = `${Math.round(baseViewport.width)}px`;
  canvas.style.height = `${Math.round(baseViewport.height)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: Math.round(baseViewport.width), height: Math.round(baseViewport.height) };
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pixelW, pixelH);

  const renderContext: any = {
    canvasContext: ctx,
    canvas,
    viewport: baseViewport,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  };
  const renderTask = page.render(renderContext);
  const abortListener = () => {
    try {
      renderTask.cancel();
    } catch {
      // ignore render cancel error
    }
  };
  if (options?.signal) {
    if (options.signal.aborted) {
      abortListener();
    } else {
      options.signal.addEventListener('abort', abortListener, { once: true });
    }
  }
  try {
    await renderTask.promise;
  } finally {
    options?.signal?.removeEventListener('abort', abortListener);
  }
  return {
    width: Math.round(baseViewport.width),
    height: Math.round(baseViewport.height),
  };
}

/**
 * Renders a PDF page into genuine raster PNG or JPEG bytes using pdfjs-dist Canvas.
 * Supports optional canvas post-processing hook (used by Dark Reader / Inverter #65).
 */
export async function renderPdfPageBytesWithPdfjs(
  bytes: Uint8Array,
  pageNumber: number,
  options: {
    dpi?: number;
    format?: 'png' | 'jpg';
    quality?: number;
    maxDimPx?: number;
    password?: string;
    postProcessCanvas?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  } = {}
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;

  let doc: Awaited<ReturnType<typeof loadPdfjsDocument>> | null = null;
  try {
    doc = await loadPdfjsDocument(bytes, options.password);
    const safePage = Math.max(1, Math.min(doc.numPages || 1, pageNumber));
    const page = await doc.getPage(safePage);

    const dpi = Math.max(72, Math.min(300, options.dpi ?? 150));
    let scale = dpi / 72;
    const baseVp = page.getViewport({ scale: 1 });
    const maxDim = options.maxDimPx ?? 2400;
    if (Math.max(baseVp.width, baseVp.height) * scale > maxDim) {
      scale = maxDim / Math.max(1, Math.max(baseVp.width, baseVp.height));
    }
    const vp = page.getViewport({ scale });
    const w = Math.max(1, Math.round(vp.width));
    const h = Math.max(1, Math.round(vp.height));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    await page.render({ canvasContext: ctx, canvas, viewport: vp } as any).promise;

    if (options.postProcessCanvas) {
      options.postProcessCanvas(ctx, w, h);
    }

    const fmt = options.format === 'jpg' ? 'image/jpeg' : 'image/png';
    const quality = Math.max(0.3, Math.min(0.96, options.quality ?? 0.9));
    const dataUrl = canvas.toDataURL(fmt, quality);
    const b64 = dataUrl.split(',')[1] || '';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return { bytes: out, width: w, height: h };
  } catch {
    return null;
  } finally {
    if (doc) {
      await destroyPdfjsDocument(doc);
    }
  }
}

/**
 * Extracts properly grouped horizontal text lines per PDF page using pdfjs-dist text coordinates.
 * Fixes CIDFont/ToUnicode PDFs that break into vertical single-character gibberish under naive regex.
 */
export async function extractPagesTextWithPdfjs(bytes: Uint8Array): Promise<string[] | null> {
  let doc: Awaited<ReturnType<typeof loadPdfjsDocument>> | null = null;
  try {
    doc = await loadPdfjsDocument(bytes);
    const numPages = Math.max(1, doc.numPages || 1);
    const result: string[] = [];

    for (let p = 1; p <= numPages; p++) {
      const page = await doc.getPage(p);
      const textContent = await page.getTextContent();
      const items = (textContent.items || []) as Array<{
        str?: string;
        transform?: number[];
        hasEOL?: boolean;
      }>;

      type LineBucket = { y: number; runs: Array<{ x: number; str: string }> };
      const lines: LineBucket[] = [];

      for (const it of items) {
        const text = typeof it.str === 'string' ? it.str : '';
        if (!text && !it.hasEOL) continue;
        const tr = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(tr[4] ?? 0);
        const y = Number(tr[5] ?? 0);

        let bucket = lines.find((l) => Math.abs(l.y - y) <= 3.2);
        if (!bucket) {
          bucket = { y, runs: [] };
          lines.push(bucket);
        }
        if (text) {
          bucket.runs.push({ x, str: text });
        }
      }

      // Top-to-bottom PDF vertical coordinate (larger y is higher on page)
      lines.sort((a, b) => b.y - a.y);
      const pageLines = lines
        .map((line) => {
          line.runs.sort((a, b) => a.x - b.x);
          let joined = '';
          let prevEnd = -Infinity;
          for (const run of line.runs) {
            const s = run.str;
            if (!joined) {
              joined = s;
            } else if (
              !joined.endsWith(' ') &&
              !s.startsWith(' ') &&
              run.x - prevEnd > 2.2
            ) {
              joined += ' ' + s;
            } else {
              joined += s;
            }
            prevEnd = run.x + s.length * 4.5;
          }
          return joined.trim();
        })
        .filter(Boolean);

      result.push(pageLines.join('\n') || `[Page ${p}]`);
    }

    return result;
  } catch {
    return null;
  } finally {
    if (doc) {
      await destroyPdfjsDocument(doc);
    }
  }
}

export async function renderPdfThumbnailStrip(
  bytes: Uint8Array,
  maxPages = 16,
  thumbWidthPx = 96,
  password?: string
): Promise<Array<{ pageNumber: number; dataUrl: string }>> {
  if (typeof document === 'undefined') return [];
  let doc: Awaited<ReturnType<typeof loadPdfjsDocument>> | null = null;
  try {
    doc = await loadPdfjsDocument(bytes, password);
    const limit = Math.min(doc.numPages || 1, maxPages);
    const thumbs: Array<{ pageNumber: number; dataUrl: string }> = [];
    for (let p = 1; p <= limit; p++) {
      const page = await doc.getPage(p);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = thumbWidthPx / Math.max(1, vp1.width);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, canvas: c, viewport: vp } as any).promise;
        thumbs.push({ pageNumber: p, dataUrl: c.toDataURL('image/png') });
      }
    }
    return thumbs;
  } catch {
    return [];
  } finally {
    if (doc) {
      await destroyPdfjsDocument(doc);
    }
  }
}
