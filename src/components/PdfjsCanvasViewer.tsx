import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  FileText,
  Copy,
  Check,
  RotateCcw,
  Undo2,
  Eye,
} from 'lucide-react';
import type { PdfVisualSheetMeta } from '../utils/pdfEngine';
import {
  renderPdfPageToCanvas,
  renderPdfThumbnailStrip,
} from '../utils/pdfjsHelper';
import {
  computePdfFingerprint,
  getCachedPageRender,
  getCachedPdfDocument,
  renderCachedPdfPageDataUrl,
  setCachedPageRender,
} from '../utils/pdfPreviewCache';

export const PdfPageCardThumbnail: React.FC<{
  pdfBytes: Uint8Array;
  pageNumber?: number;
  widthPx?: number;
  alt: string;
  className?: string;
}> = React.memo(({ pdfBytes, pageNumber = 1, widthPx = 360, alt, className = '' }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => {
    const fp = computePdfFingerprint(pdfBytes);
    const bucketW = Math.max(120, Math.round(widthPx / 40) * 40);
    return getCachedPageRender(fp, pageNumber, bucketW, 0)?.dataUrl || null;
  });
  const [isVisible, setIsVisible] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pdfBytes]);

  useEffect(() => {
    if (!isVisible) return;
    const fp = computePdfFingerprint(pdfBytes);
    const bucketW = Math.max(120, Math.round(widthPx / 40) * 40);
    const cached = getCachedPageRender(fp, pageNumber, bucketW, 0);
    if (cached) {
      setThumbUrl(cached.dataUrl);
      return;
    }
    const ctrl = new AbortController();
    void renderCachedPdfPageDataUrl(pdfBytes, pageNumber, widthPx, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted && res?.dataUrl) {
          setThumbUrl(res.dataUrl);
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [isVisible, pdfBytes, pageNumber, widthPx]);

  return (
    <div
      ref={hostRef}
      className={`relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center ${className}`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={alt}
          loading="lazy"
          className="w-full h-full object-contain block"
        />
      ) : (
        <span className="text-[10px] font-mono font-bold text-blue-600 dark:text-blue-400 animate-pulse">
          PDF
        </span>
      )}
    </div>
  );
});

export interface PdfDrawStroke {
  pageNumber: number;
  mode: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>; // normalized 0..1 coordinates
}

interface PdfjsCanvasViewerProps {
  pdfBytes: Uint8Array;
  fileName: string;
  visualMeta?: PdfVisualSheetMeta;
  stageBadge: string;
  extractedText?: string;
  showExtractedTextOption?: boolean;
  showThumbnailStrip?: boolean;
  selectedPages?: number[];
  onTogglePageSelect?: (pageNum: number) => void;
  interactiveMode?: 'none' | 'gui-place' | 'draw' | 'crop';
  drawColor?: string;
  drawWidth?: number;
  drawShapeMode?: string;
  drawStrokes?: PdfDrawStroke[];
  onAddDrawStroke?: (stroke: PdfDrawStroke) => void;
  onUndoDrawStroke?: () => void;
  onClearDrawStrokes?: () => void;
  onGuiPlaceCoords?: (pdfX: number, pdfY: number, pageNum: number) => void;
  onChangeCropMargins?: (margins: { top: number; right: number; bottom: number; left: number }) => void;
  controlledPageNum?: number;
  onPageNumChange?: (page: number) => void;
  onOpenFullscreen?: () => void;
  onCopyText?: (text: string) => void;
  copiedText?: boolean;
  fullHeight?: boolean;
}

export const PdfjsCanvasViewer: React.FC<PdfjsCanvasViewerProps> = React.memo(
  ({
    pdfBytes,
    fileName,
    visualMeta,
    stageBadge,
    extractedText,
    showExtractedTextOption = false,
    showThumbnailStrip = false,
    selectedPages = [],
    onTogglePageSelect,
    interactiveMode = 'none',
    drawColor = '#FACC15',
    drawWidth = 10,
    drawShapeMode = 'highlighter',
    drawStrokes = [],
    onAddDrawStroke,
    onUndoDrawStroke,
    onClearDrawStrokes,
    onGuiPlaceCoords,
    onChangeCropMargins,
    controlledPageNum,
    onPageNumChange,
    onOpenFullscreen,
    onCopyText,
    copiedText = false,
    fullHeight = false,
  }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const overlaySvgRef = useRef<SVGSVGElement>(null);
    const [numPages, setNumPages] = useState<number>(1);
    const [pageNum, setPageNum] = useState<number>(1);
    const [zoomMode, setZoomMode] = useState<'fit' | 100 | 150>('fit');
    const [rendering, setRendering] = useState<boolean>(true);
    const [renderError, setRenderError] = useState<string | null>(null);
    const [canvasCssDims, setCanvasCssDims] = useState<{ w: number; h: number }>({ w: 420, h: 594 });
    const [activeSubTab, setActiveSubTab] = useState<'canvas' | 'text'>('canvas');
    const [thumbs, setThumbs] = useState<Array<{ pageNumber: number; dataUrl: string }>>([]);
    const [liveStroke, setLiveStroke] = useState<PdfDrawStroke | null>(null);
    const drawingRef = useRef<PdfDrawStroke | null>(null);
    const cropDragRef = useRef<{
      startX: number;
      startY: number;
      active: boolean;
    } | null>(null);

    useEffect(() => {
      if (typeof controlledPageNum === 'number' && controlledPageNum >= 1 && controlledPageNum <= numPages) {
        setPageNum(controlledPageNum);
      }
    }, [controlledPageNum, numPages]);

    const changePage = (nextPage: number) => {
      const clamped = Math.max(1, Math.min(numPages, nextPage));
      setPageNum(clamped);
      onPageNumChange?.(clamped);
    };
    const docRef = useRef<{ fingerprint: string; doc: any } | null>(null);
    const renderAbortRef = useRef<AbortController | null>(null);

    // Load PDF document via shared LRU cache whenever bytes reference changes
    useEffect(() => {
      let cancelled = false;
      setRenderError(null);
      setPageNum(1);
      setActiveSubTab('canvas');

      const fp = computePdfFingerprint(pdfBytes);
      if (docRef.current?.fingerprint !== fp) {
        setRendering(true);
      }

      const loadDoc = async () => {
        try {
          const loaded = await getCachedPdfDocument(pdfBytes);
          if (cancelled) return;
          docRef.current = loaded;
          setNumPages(Math.max(1, loaded.doc.numPages || 1));
        } catch (err: any) {
          if (!cancelled) {
            setRenderError(err?.message || 'Unable to render this PDF.');
            setRendering(false);
          }
        }
      };

      void loadDoc();
      return () => {
        cancelled = true;
      };
    }, [pdfBytes]);

    // Cancel any in-flight canvas render task on unmount (doc proxy lifecycle managed by LRU cache)
    useEffect(() => {
      return () => {
        if (renderAbortRef.current) {
          renderAbortRef.current.abort();
          renderAbortRef.current = null;
        }
      };
    }, []);

    // Render active page to Canvas with instant LRU hit & width/DPR bounds
    const renderActivePage = useCallback(async () => {
      const entry = docRef.current;
      const canvas = canvasRef.current;
      if (!entry?.doc || !canvas || activeSubTab !== 'canvas') return;

      if (renderAbortRef.current) {
        renderAbortRef.current.abort();
      }
      const ctrl = new AbortController();
      renderAbortRef.current = ctrl;

      try {
        const doc = entry.doc;
        const safePage = Math.max(1, Math.min(doc.numPages || 1, pageNum));
        const maxInlineW = fullHeight ? 1120 : 760;
        const containerW = Math.min(
          maxInlineW,
          Math.max(240, (containerRef.current?.clientWidth || 520) - 24)
        );
        const page = await doc.getPage(safePage);
        if (ctrl.signal.aborted) return;

        const vp1 = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.55, Math.max(0.45, containerW / Math.max(1, vp1.width)));
        const scale = zoomMode === 'fit' ? fitScale : zoomMode === 150 ? 1.5 : 1.0;
        const targetCssW = Math.round(vp1.width * scale);
        const widthBucket = Math.max(160, Math.round(targetCssW / 40) * 40);
        const rotKey = 0;

        const cached = getCachedPageRender(entry.fingerprint, safePage, widthBucket, rotKey);
        if (cached && zoomMode !== 150 && !fullHeight) {
          const cachedImg = new Image();
          cachedImg.onload = () => {
            if (ctrl.signal.aborted || !canvasRef.current) return;
            const c = canvasRef.current;
            const dpr = typeof window !== 'undefined' ? Math.min(1.5, window.devicePixelRatio || 1) : 1;
            c.width = Math.max(1, Math.floor(cached.width * dpr));
            c.height = Math.max(1, Math.floor(cached.height * dpr));
            c.style.width = `${cached.width}px`;
            c.style.height = `${cached.height}px`;
            const ctx = c.getContext('2d');
            if (ctx) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.drawImage(cachedImg, 0, 0, c.width, c.height);
            }
            setCanvasCssDims({ w: cached.width, h: cached.height });
            setRenderError(null);
            setRendering(false);
          };
          cachedImg.src = cached.dataUrl;
          return;
        }

        setRendering(true);
        const dims = await renderPdfPageToCanvas(doc, safePage, canvas, scale, 0, {
          maxDpr: fullHeight ? 2 : 1.5,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;

        if (!fullHeight && zoomMode !== 150) {
          try {
            setCachedPageRender(entry.fingerprint, safePage, widthBucket, rotKey, {
              dataUrl: canvas.toDataURL('image/png'),
              width: dims.width,
              height: dims.height,
            });
          } catch {
            // ignore cache serialization errors
          }
        }
        setCanvasCssDims({ w: dims.width, h: dims.height });
        setRenderError(null);
      } catch (err: any) {
        if (ctrl.signal.aborted || err?.name === 'RenderingCancelledException') return;
        setRenderError(err?.message || 'Failed to render PDF page.');
      } finally {
        if (!ctrl.signal.aborted) {
          setRendering(false);
        }
      }
    }, [numPages, pageNum, zoomMode, activeSubTab, pdfBytes, fullHeight]);

    useEffect(() => {
      void renderActivePage();
    }, [renderActivePage]);

    // Generate lightweight page thumbnail strip when requested (#1-#4, #8)
    useEffect(() => {
      if (!showThumbnailStrip) {
        setThumbs([]);
        return;
      }
      let cancelled = false;
      void renderPdfThumbnailStrip(pdfBytes, 16, 76).then((items) => {
        if (!cancelled) setThumbs(items);
      });
      return () => {
        cancelled = true;
      };
    }, [pdfBytes, showThumbnailStrip]);

    const getNormalizedPoint = (e: React.PointerEvent): { x: number; y: number } => {
      const target = overlaySvgRef.current || canvasRef.current;
      if (!target) return { x: 0.5, y: 0.5 };
      const rect = target.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
      return { x, y };
    };

    const handleOverlayPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
      if (interactiveMode === 'gui-place' && onGuiPlaceCoords) {
        const pt = getNormalizedPoint(e);
        const pdfX = Math.round(pt.x * 595);
        const pdfY = Math.round((1 - pt.y) * 842);
        onGuiPlaceCoords(pdfX, pdfY, pageNum);
        return;
      }
      if (interactiveMode === 'draw') {
        e.currentTarget.setPointerCapture(e.pointerId);
        const pt = getNormalizedPoint(e);
        const initial: PdfDrawStroke = {
          pageNumber: pageNum,
          mode: drawShapeMode,
          color: drawColor,
          width: drawWidth,
          points: [pt],
        };
        drawingRef.current = initial;
        setLiveStroke(initial);
      }
    };

    const handleOverlayPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
      if (interactiveMode !== 'draw' || !drawingRef.current) return;
      const pt = getNormalizedPoint(e);
      if (drawingRef.current.mode === 'rectangle' || drawingRef.current.mode === 'line') {
        drawingRef.current = {
          ...drawingRef.current,
          points: [drawingRef.current.points[0], pt],
        };
      } else {
        drawingRef.current = {
          ...drawingRef.current,
          points: [...drawingRef.current.points, pt],
        };
      }
      setLiveStroke({ ...drawingRef.current });
    };

    const handleOverlayPointerUp = () => {
      if (interactiveMode !== 'draw' || !drawingRef.current) return;
      const completed = drawingRef.current;
      drawingRef.current = null;
      setLiveStroke(null);
      if (completed.points.length >= 1 && onAddDrawStroke) {
        onAddDrawStroke(completed);
      }
    };

    const pageStrokes = [
      ...drawStrokes.filter((s) => s.pageNumber === pageNum),
      ...(liveStroke && liveStroke.pageNumber === pageNum ? [liveStroke] : []),
    ];

    const rotDeg = visualMeta?.rotationDeg || 0;

    return (
      <div
        ref={containerRef}
        data-testid="pdfjs-canvas-viewer"
        className={`flex flex-col gap-2.5 w-full min-w-0 ${fullHeight ? 'h-full' : ''}`}
      >
        {/* Unified Compact Viewer Control Bar — Strictly ONE Open button */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 glass-well rounded-xl text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/25 shrink-0">
              {stageBadge}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => changePage(pageNum - 1)}
                disabled={pageNum <= 1}
                aria-label="Previous PDF page"
                className="p-1 rounded-lg glass-card disabled:opacity-35 hover:text-blue-600 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 px-1">
                {pageNum} / {numPages}
              </span>
              <button
                type="button"
                onClick={() => changePage(pageNum + 1)}
                disabled={pageNum >= numPages}
                aria-label="Next PDF page"
                className="p-1 rounded-lg glass-card disabled:opacity-35 hover:text-blue-600 transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Zoom Mode */}
            <div className="flex items-center gap-0.5 p-0.5 glass-card rounded-full border border-slate-200/70 dark:border-slate-800/70 text-[10px] font-mono">
              {(['fit', 100, 150] as const).map((z) => (
                <button
                  key={String(z)}
                  type="button"
                  onClick={() => setZoomMode(z)}
                  className={`px-2 py-0.5 rounded-full transition-colors ${
                    zoomMode === z
                      ? 'liquid-glass-pill-blue font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {z === 'fit' ? 'Fit' : `${z}%`}
                </button>
              ))}
            </div>

            {/* Optional Visual vs Extracted Text Switch for text tools (#14-#21, #49) */}
            {showExtractedTextOption && extractedText && (
              <div className="flex items-center gap-0.5 p-0.5 glass-card rounded-full border border-slate-200/70 dark:border-slate-800/70 text-[10px] font-mono">
                <button
                  type="button"
                  onClick={() => setActiveSubTab('canvas')}
                  className={`px-2 py-0.5 rounded-full flex items-center gap-1 ${
                    activeSubTab === 'canvas' ? 'liquid-glass-pill-blue font-bold' : 'text-slate-500'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Page</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('text')}
                  className={`px-2 py-0.5 rounded-full flex items-center gap-1 ${
                    activeSubTab === 'text' ? 'liquid-glass-pill-blue font-bold' : 'text-slate-500'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span>Text</span>
                </button>
              </div>
            )}

            {/* Interactive Draw Controls (#44) */}
            {interactiveMode === 'draw' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onUndoDrawStroke}
                  disabled={drawStrokes.length === 0}
                  title="Undo last stroke"
                  className="px-2 py-1 rounded-lg glass-card text-[10px] font-mono flex items-center gap-1 disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onClick={onClearDrawStrokes}
                  disabled={drawStrokes.length === 0}
                  title="Clear strokes"
                  className="px-2 py-1 rounded-lg glass-card text-[10px] font-mono text-rose-500 flex items-center gap-1 disabled:opacity-40"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
            )}

            {onOpenFullscreen && (
              <button
                type="button"
                onClick={onOpenFullscreen}
                data-testid="pdf-viewer-fullscreen-button"
                className="px-2.5 py-1 text-[11px] font-semibold text-white btn-accent-blue rounded-xl flex items-center gap-1 tactile-press"
              >
                <Maximize2 className="w-3 h-3" />
                <span>Full Screen</span>
              </button>
            )}
          </div>
        </div>

        {/* Visual Page Thumbnail Strip (#1-#4, #8) */}
        {thumbs.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1.5 px-1 no-scrollbar">
            {thumbs.map((th) => {
              const isCur = th.pageNumber === pageNum;
              const isPicked = selectedPages.includes(th.pageNumber);
              return (
                <button
                  key={th.pageNumber}
                  type="button"
                  onClick={() => {
                    changePage(th.pageNumber);
                    onTogglePageSelect?.(th.pageNumber);
                  }}
                  className={`relative shrink-0 rounded-lg p-1 border transition-all ${
                    isCur || isPicked
                      ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-500/10'
                      : 'border-slate-300 dark:border-slate-700 glass-well opacity-85 hover:opacity-100'
                  }`}
                >
                  <img
                    src={th.dataUrl}
                    alt={`Page ${th.pageNumber}`}
                    className="w-12 h-16 object-cover rounded bg-white"
                  />
                  <span className="mt-0.5 block text-[9px] font-mono font-bold text-center text-slate-700 dark:text-slate-200">
                    p.{th.pageNumber}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Page Canvas OR Extracted Clean Unicode Text View */}
        {activeSubTab === 'text' && extractedText ? (
          <div className="p-3.5 bg-slate-900 text-slate-100 rounded-xl font-mono text-xs max-h-[340px] overflow-y-auto whitespace-pre-wrap border border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
              <span className="text-[10px] uppercase tracking-wider text-blue-400">
                Extracted Unicode Text ({fileName})
              </span>
              {onCopyText && (
                <button
                  type="button"
                  onClick={() => onCopyText(extractedText)}
                  className="px-2.5 py-1 text-[10px] font-mono rounded-full bg-slate-800 hover:bg-blue-600 text-slate-100 flex items-center gap-1"
                >
                  {copiedText ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedText ? 'Copied' : 'Copy Text'}</span>
                </button>
              )}
            </div>
            <div>{extractedText}</div>
          </div>
        ) : (
          <div
            className={`relative w-full flex flex-col items-center justify-center rounded-xl bg-slate-200/75 dark:bg-slate-900/90 border border-slate-300/80 dark:border-slate-800 p-2 sm:p-3 overflow-auto ${
              fullHeight ? 'flex-1 min-h-0' : 'max-h-[44dvh] md:max-h-[54dvh]'
            }`}
          >
            {renderError ? (
              <div className="p-6 text-center text-xs text-rose-500 font-mono">{renderError}</div>
            ) : (
              <div
                className="relative inline-block shadow-xl rounded-sm overflow-hidden bg-white select-none transition-transform duration-200"
                style={{
                  transform: rotDeg !== 0 ? `rotate(${rotDeg}deg)` : undefined,
                }}
              >
                <canvas ref={canvasRef} className="block max-w-full h-auto" />

                {/* Live Visual Guides Layered Cleanly Over the Real Rendered PDF Page */}
                {visualMeta?.backgroundTint && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: visualMeta.backgroundTint.color,
                      opacity: visualMeta.backgroundTint.opacity,
                    }}
                  />
                )}

                {visualMeta?.cropMargins && (
                  <div
                    aria-hidden={interactiveMode !== 'crop'}
                    data-swipe-ignore={interactiveMode === 'crop' ? 'true' : undefined}
                    onPointerDown={(e) => {
                      if (interactiveMode !== 'crop' || !onChangeCropMargins) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const parent = e.currentTarget.parentElement;
                      if (!parent) return;
                      const rect = parent.getBoundingClientRect();
                      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                      cropDragRef.current = { startX: nx, startY: ny, active: true };
                    }}
                    onPointerMove={(e) => {
                      if (interactiveMode !== 'crop' || !cropDragRef.current?.active || !onChangeCropMargins) return;
                      const parent = e.currentTarget.parentElement;
                      if (!parent) return;
                      const rect = parent.getBoundingClientRect();
                      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                      const x0 = Math.min(cropDragRef.current.startX, nx);
                      const x1 = Math.max(cropDragRef.current.startX, nx);
                      const y0 = Math.min(cropDragRef.current.startY, ny);
                      const y1 = Math.max(cropDragRef.current.startY, ny);
                      if (x1 - x0 < 0.05 || y1 - y0 < 0.05) return;
                      onChangeCropMargins({
                        top: Math.round(Math.min(150, y0 * 400)),
                        bottom: Math.round(Math.min(150, (1 - y1) * 400)),
                        left: Math.round(Math.min(150, x0 * 400)),
                        right: Math.round(Math.min(150, (1 - x1) * 400)),
                      });
                    }}
                    onPointerUp={() => {
                      cropDragRef.current = null;
                    }}
                    onPointerCancel={() => {
                      cropDragRef.current = null;
                    }}
                    style={{
                      top: `${Math.min(37.5, visualMeta.cropMargins.top * 0.25)}%`,
                      right: `${Math.min(37.5, visualMeta.cropMargins.right * 0.25)}%`,
                      bottom: `${Math.min(37.5, visualMeta.cropMargins.bottom * 0.25)}%`,
                      left: `${Math.min(37.5, visualMeta.cropMargins.left * 0.25)}%`,
                      boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.35)',
                      touchAction: interactiveMode === 'crop' ? 'none' : undefined,
                    }}
                    className={`absolute border-2 border-dashed border-blue-500 ${
                      interactiveMode === 'crop' ? 'cursor-crosshair z-20' : 'pointer-events-none'
                    }`}
                  >
                    {interactiveMode === 'crop' && (
                      <span className="pointer-events-none absolute top-1 left-1 px-1.5 py-0.5 rounded bg-blue-600/90 text-white text-[9px] font-mono">
                        Drag inside to crop
                      </span>
                    )}
                  </div>
                )}

                {visualMeta?.nUpGrid && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-2 grid gap-1.5"
                    style={{
                      gridTemplateColumns: `repeat(${visualMeta.nUpGrid.cols}, minmax(0, 1fr))`,
                      gridTemplateRows: `repeat(${visualMeta.nUpGrid.rows}, minmax(0, 1fr))`,
                    }}
                  >
                    {Array.from({
                      length: visualMeta.nUpGrid.cols * visualMeta.nUpGrid.rows,
                    }).map((_, i) => (
                      <div
                        key={i}
                        className="rounded border border-blue-500/70 bg-blue-500/10 flex items-center justify-center text-[10px] font-mono font-bold text-blue-700"
                      >
                        Slot {i + 1}
                      </div>
                    ))}
                  </div>
                )}

                {visualMeta?.bookletSpread?.drawFoldGuide && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-1/2 border-l-2 border-dashed border-indigo-500"
                  />
                )}

                {visualMeta?.watermark && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
                    style={{ opacity: visualMeta.watermark.opacity }}
                  >
                    <span
                      className="font-bold tracking-wider uppercase whitespace-nowrap"
                      style={{
                        color: visualMeta.watermark.color,
                        fontSize: `${Math.max(12, Math.round(visualMeta.watermark.fontSize * 0.55))}px`,
                        transform: `rotate(${visualMeta.watermark.rotation}deg)`,
                      }}
                    >
                      {visualMeta.watermark.text}
                    </span>
                  </div>
                )}

                {visualMeta?.headerFooter && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-2 inset-x-4 text-center text-[10px] font-mono font-semibold text-blue-700 bg-blue-50/85 px-2 py-0.5 rounded truncate"
                    >
                      {visualMeta.headerFooter.headerText}
                    </div>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-2 inset-x-4 text-center text-[10px] font-mono font-semibold text-blue-700 bg-blue-50/85 px-2 py-0.5 rounded truncate"
                    >
                      {visualMeta.headerFooter.footerText}
                    </div>
                  </>
                )}

                {visualMeta?.pageNumbering && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-2 inset-x-4 text-center text-[10px] font-mono font-bold text-indigo-700"
                  >
                    Page {pageNum + visualMeta.pageNumbering.startNumber - 1} of {numPages}
                  </div>
                )}

                {visualMeta?.batesStamp && (
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute text-[10px] font-mono font-bold text-rose-700 bg-rose-50/90 px-1.5 py-0.5 rounded border border-rose-300 ${
                      visualMeta.batesStamp.position === 'bottom-left'
                        ? 'bottom-2 left-3'
                        : visualMeta.batesStamp.position === 'top-right'
                        ? 'top-2 right-3'
                        : visualMeta.batesStamp.position === 'top-left'
                        ? 'top-2 left-3'
                        : 'bottom-2 right-3'
                    }`}
                  >
                    {visualMeta.batesStamp.prefix}
                    {String(visualMeta.batesStamp.startNumber + pageNum - 1).padStart(
                      visualMeta.batesStamp.digits,
                      '0'
                    )}
                  </div>
                )}

                {visualMeta?.signature && (
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute px-2.5 py-1.5 rounded border-2 border-blue-600/80 bg-blue-50/95 text-[9px] font-mono text-blue-900 shadow-sm max-w-[200px] ${
                      visualMeta.signature.position === 'bottom-left'
                        ? 'bottom-4 left-4'
                        : visualMeta.signature.position === 'top-right'
                        ? 'top-4 right-4'
                        : 'bottom-4 right-4'
                    }`}
                  >
                    <div className="font-bold truncate">Signed: {visualMeta.signature.signerName}</div>
                    {visualMeta.signature.signatureDataUrl && (
                      <img
                        src={visualMeta.signature.signatureDataUrl}
                        alt="Handwritten signature"
                        className="h-6 max-w-full object-contain my-0.5"
                      />
                    )}
                    <div className="opacity-80 truncate">{visualMeta.signature.reason}</div>
                  </div>
                )}

                {visualMeta?.stampBadge && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-3 right-3 px-2 py-1 rounded border-2 border-amber-500 bg-amber-50/90 text-[9px] font-mono font-extrabold text-amber-800 shadow-sm"
                  >
                    {visualMeta.stampBadge.label}
                  </div>
                )}

                {visualMeta?.guiCallout && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute px-2 py-1 rounded bg-blue-600/90 text-white text-[10px] font-semibold shadow"
                    style={{
                      left: `${Math.min(82, Math.max(4, (visualMeta.guiCallout.x / 595) * 100))}%`,
                      top: `${Math.min(88, Math.max(4, ((842 - visualMeta.guiCallout.y) / 842) * 100))}%`,
                    }}
                  >
                    {visualMeta.guiCallout.text}
                  </div>
                )}

                {/* Interactive SVG Layer for #40 Click-to-Place and #44 Interactive Freehand Drawing */}
                {(interactiveMode === 'draw' || interactiveMode === 'gui-place') && (
                  <svg
                    ref={overlaySvgRef}
                    viewBox={`0 0 ${Math.max(100, canvasCssDims.w)} ${Math.max(100, canvasCssDims.h)}`}
                    data-swipe-ignore="true"
                    style={{ touchAction: 'none' }}
                    onPointerDown={handleOverlayPointerDown}
                    onPointerMove={handleOverlayPointerMove}
                    onPointerUp={handleOverlayPointerUp}
                    onPointerCancel={handleOverlayPointerUp}
                    className={`absolute inset-0 w-full h-full z-20 ${
                      interactiveMode === 'gui-place' ? 'cursor-crosshair' : 'cursor-crosshair'
                    }`}
                  >
                    {pageStrokes.map((st, idx) => {
                      const w = Math.max(100, canvasCssDims.w);
                      const h = Math.max(100, canvasCssDims.h);
                      if (st.mode === 'rectangle' && st.points.length >= 2) {
                        const p0 = st.points[0];
                        const p1 = st.points[st.points.length - 1];
                        const rx = Math.min(p0.x, p1.x) * w;
                        const ry = Math.min(p0.y, p1.y) * h;
                        const rw = Math.abs(p1.x - p0.x) * w;
                        const rh = Math.abs(p1.y - p0.y) * h;
                        return (
                          <rect
                            key={idx}
                            x={rx}
                            y={ry}
                            width={rw}
                            height={rh}
                            fill="none"
                            stroke={st.color}
                            strokeWidth={Math.max(2, st.width * 0.4)}
                            opacity={0.88}
                          />
                        );
                      }
                      const d = st.points
                        .map((pt, pi) => `${pi === 0 ? 'M' : 'L'} ${(pt.x * w).toFixed(1)} ${(pt.y * h).toFixed(1)}`)
                        .join(' ');
                      return (
                        <path
                          key={idx}
                          d={d}
                          fill="none"
                          stroke={st.color}
                          strokeWidth={Math.max(2, st.mode === 'highlighter' ? st.width * 0.85 : st.width * 0.35)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          opacity={st.mode === 'highlighter' ? 0.42 : 0.92}
                        />
                      );
                    })}
                  </svg>
                )}

                {rendering && (
                  <div className="pointer-events-none absolute inset-0 bg-slate-900/15 flex items-center justify-center">
                    <span className="px-2.5 py-1 rounded-full glass-panel text-[10px] font-mono text-slate-800 dark:text-slate-100">
                      Rendering page {pageNum}...
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
