import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eraser, Move, PenTool, Pipette, RotateCcw, Sparkles, Square, ArrowUpRight, Type } from 'lucide-react';

export interface NormalizedCropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface InteractiveBrushStroke {
  points: Array<{ x: number; y: number }>;
  radiusNorm: number;
}

export interface InteractiveHealSpot {
  x: number;
  y: number;
  radiusNorm: number;
}

export interface InteractiveMarkupStroke {
  mode: 'freehand' | 'arrow' | 'rect' | 'text';
  color: string;
  widthNorm: number;
  points: Array<{ x: number; y: number }>;
  text?: string;
}

interface LiveImageInteractiveStageProps {
  toolId: string;
  sourceDataUrl: string;
  secondaryDataUrl?: string;
  outputDataUrl?: string;
  params: Record<string, any>;
  onUpdateParam: (key: string, value: any) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'warning') => void;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function parseAspectRatioNumber(aspectRatio: string, natW: number, natH: number, customW?: number, customH?: number): number | null {
  if (!aspectRatio || aspectRatio === 'free') return null;
  if (aspectRatio === 'original') return natW > 0 && natH > 0 ? natW / natH : null;
  if (aspectRatio === 'custom') {
    const w = Number(customW) || 640;
    const h = Number(customH) || 480;
    return w > 0 && h > 0 ? w / h : null;
  }
  const parts = aspectRatio.split(':').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return parts[0] / parts[1];
  }
  return null;
}

function rgbToHexAndHsl(r: number, g: number, b: number) {
  const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const maxC = Math.max(rn, gn, bn);
  const minC = Math.min(rn, gn, bn);
  const l = (maxC + minC) / 2;
  let h = 0;
  let s = 0;
  if (maxC !== minC) {
    const d = maxC - minC;
    s = l > 0.5 ? d / (2 - maxC - minC) : d / (maxC + minC);
    if (maxC === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (maxC === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  const hsl = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
  return { hex, hsl };
}

export const LiveImageInteractiveStage: React.FC<LiveImageInteractiveStageProps> = memo(
  ({ toolId, sourceDataUrl, secondaryDataUrl, outputDataUrl, params, onUpdateParam, onNotify }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);

    const [imgDims, setImgDims] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
    const [markupMode, setMarkupMode] = useState<'freehand' | 'arrow' | 'rect' | 'text'>('freehand');
    const [textStampPrompt, setTextStampPrompt] = useState('Highlight');
    const [sampledInfo, setSampledInfo] = useState<{
      x: number;
      y: number;
      hex: string;
      rgb: string;
      hsl: string;
    } | null>(null);
    const [autoEnhancedRightUrl, setAutoEnhancedRightUrl] = useState<string | null>(null);
    const [cursorPreview, setCursorPreview] = useState<{ x: number; y: number } | null>(null);

    // Load base image once when sourceDataUrl changes
    useEffect(() => {
      if (!sourceDataUrl) return;
      let cancelled = false;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        imgRef.current = img;
        setImgDims({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
      };
      img.src = sourceDataUrl;
      return () => {
        cancelled = true;
      };
    }, [sourceDataUrl]);

    // Auto-generate crisp graded "After" canvas immediately for #42 when only 1 image is uploaded
    useEffect(() => {
      if (toolId !== 'img-42-compare-slider' || secondaryDataUrl || !sourceDataUrl) {
        setAutoEnhancedRightUrl(null);
        return;
      }
      let cancelled = false;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        const maxW = 900;
        const scale = Math.min(1, maxW / Math.max(1, img.naturalWidth));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.filter = 'contrast(1.18) saturate(1.22) brightness(1.04)';
        ctx.drawImage(img, 0, 0, w, h);
        ctx.filter = 'none';
        setAutoEnhancedRightUrl(c.toDataURL('image/png'));
      };
      img.src = sourceDataUrl;
      return () => {
        cancelled = true;
      };
    }, [toolId, sourceDataUrl, secondaryDataUrl]);

    // #3 Crop: initialize bounded aspect-aware cropBox cleanly whenever aspectRatio or zoomCrop changes
    const cropBox: NormalizedCropBox = useMemo(() => {
      const existing = params.cropBox as NormalizedCropBox | undefined;
      if (
        existing &&
        Number.isFinite(existing.x) &&
        Number.isFinite(existing.y) &&
        Number.isFinite(existing.w) &&
        Number.isFinite(existing.h) &&
        existing.w >= 0.05 &&
        existing.h >= 0.05
      ) {
        return {
          x: clamp01(Math.min(0.95, existing.x)),
          y: clamp01(Math.min(0.95, existing.y)),
          w: Math.max(0.05, Math.min(1 - clamp01(existing.x), existing.w)),
          h: Math.max(0.05, Math.min(1 - clamp01(existing.y), existing.h)),
        };
      }
      const zoom = Math.max(0.25, Math.min(1, (Number(params.zoomCrop) || 90) / 100));
      const ratio = parseAspectRatioNumber(
        String(params.aspectRatio || '16:9'),
        imgDims.w,
        imgDims.h,
        params.customWidth,
        params.customHeight
      );
      if (!ratio || imgDims.w <= 0 || imgDims.h <= 0) {
        const margin = (1 - zoom) / 2;
        return { x: margin, y: margin, w: zoom, h: zoom };
      }
      const imgRatio = imgDims.w / imgDims.h;
      let wNorm = zoom;
      let hNorm = (wNorm * imgRatio) / ratio;
      if (hNorm > zoom) {
        hNorm = zoom;
        wNorm = (hNorm * ratio) / imgRatio;
      }
      wNorm = Math.max(0.08, Math.min(1, wNorm));
      hNorm = Math.max(0.08, Math.min(1, hNorm));
      return {
        x: Math.max(0, (1 - wNorm) / 2),
        y: Math.max(0, (1 - hNorm) / 2),
        w: wNorm,
        h: hNorm,
      };
    }, [params.cropBox, params.aspectRatio, params.zoomCrop, params.customWidth, params.customHeight, imgDims]);

    const getNormalizedCoords = useCallback((clientX: number, clientY: number) => {
      const el = containerRef.current || canvasRef.current;
      if (!el) return { nx: 0.5, ny: 0.5 };
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { nx: 0.5, ny: 0.5 };
      return {
        nx: clamp01((clientX - rect.left) / rect.width),
        ny: clamp01((clientY - rect.top) / rect.height),
      };
    }, []);

    // #3 Crop handle/body dragging via Pointer Capture
    const handleCropPointerDown = useCallback(
      (handle: string, e: React.PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const startPt = getNormalizedCoords(e.clientX, e.clientY);
        const startBox = { ...cropBox };
        const lockedRatio = parseAspectRatioNumber(
          String(params.aspectRatio || '16:9'),
          imgDims.w,
          imgDims.h,
          params.customWidth,
          params.customHeight
        );
        const imgAspect = imgDims.w > 0 && imgDims.h > 0 ? imgDims.w / imgDims.h : 1;
        const normRatio = lockedRatio ? lockedRatio / imgAspect : null;

        const onMove = (ev: PointerEvent) => {
          const pt = getNormalizedCoords(ev.clientX, ev.clientY);
          const dx = pt.nx - startPt.nx;
          const dy = pt.ny - startPt.ny;
          const minSize = 0.08;

          let next = { ...startBox };
          if (handle === 'move') {
            next.x = Math.max(0, Math.min(1 - startBox.w, startBox.x + dx));
            next.y = Math.max(0, Math.min(1 - startBox.h, startBox.y + dy));
          } else {
            let left = startBox.x;
            let top = startBox.y;
            let right = startBox.x + startBox.w;
            let bottom = startBox.y + startBox.h;

            if (handle.includes('w')) left = Math.max(0, Math.min(right - minSize, startBox.x + dx));
            if (handle.includes('e')) right = Math.min(1, Math.max(left + minSize, startBox.x + startBox.w + dx));
            if (handle.includes('n')) top = Math.max(0, Math.min(bottom - minSize, startBox.y + dy));
            if (handle.includes('s')) bottom = Math.min(1, Math.max(top + minSize, startBox.y + startBox.h + dy));

            let w = right - left;
            let h = bottom - top;

            if (normRatio && normRatio > 0) {
              if (handle === 'n' || handle === 's') {
                w = h * normRatio;
                const cx = startBox.x + startBox.w / 2;
                left = Math.max(0, Math.min(1 - w, cx - w / 2));
                if (w > 1) {
                  w = 1;
                  h = w / normRatio;
                  left = 0;
                  if (handle === 'n') top = bottom - h;
                }
              } else {
                h = w / normRatio;
                if (handle.includes('n')) {
                  top = bottom - h;
                  if (top < 0) {
                    top = 0;
                    h = bottom;
                    w = h * normRatio;
                    if (handle.includes('w')) left = right - w;
                  }
                } else {
                  if (top + h > 1) {
                    h = 1 - top;
                    w = h * normRatio;
                    if (handle.includes('w')) left = right - w;
                  }
                }
              }
              w = Math.max(minSize, Math.min(1 - left, w));
              h = Math.max(minSize, Math.min(1 - top, h));
            }
            next = { x: clamp01(left), y: clamp01(top), w: Math.min(1 - clamp01(left), w), h: Math.min(1 - clamp01(top), h) };
          }
          onUpdateParam('cropBox', next);
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      },
      [cropBox, getNormalizedCoords, imgDims, onUpdateParam, params.aspectRatio, params.customHeight, params.customWidth]
    );

    // #39 Color Picker sampling on click/drag
    const sampleColorAtNormalized = useCallback(
      (nx: number, ny: number) => {
        const img = imgRef.current;
        if (!img) return;
        const c = document.createElement('canvas');
        const sw = Math.min(480, img.naturalWidth || 480);
        const sh = Math.min(480, img.naturalHeight || 480);
        c.width = sw;
        c.height = sh;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, sw, sh);
        const px = Math.min(sw - 1, Math.max(0, Math.floor(nx * sw)));
        const py = Math.min(sh - 1, Math.max(0, Math.floor(ny * sh)));
        const d = ctx.getImageData(px, py, 1, 1).data;
        const { hex, hsl } = rgbToHexAndHsl(d[0], d[1], d[2]);
        const sxPct = Math.round(nx * 98 + 1);
        const syPct = Math.round(ny * 98 + 1);
        setSampledInfo({
          x: Math.round(nx * (img.naturalWidth || sw)),
          y: Math.round(ny * (img.naturalHeight || sh)),
          hex,
          rgb: `rgb(${d[0]}, ${d[1]}, ${d[2]})`,
          hsl,
        });
        onUpdateParam('sampleX', sxPct);
        onUpdateParam('sampleY', syPct);
      },
      [onUpdateParam]
    );

    useEffect(() => {
      if (toolId === 'img-39-color-picker' && imgRef.current && !sampledInfo) {
        sampleColorAtNormalized(
          (Number(params.sampleX) || 50) / 100,
          (Number(params.sampleY) || 50) / 100
        );
      }
    }, [toolId, imgDims, sampledInfo, sampleColorAtNormalized, params.sampleX, params.sampleY]);

    // Redraw interactive canvas overlays for #21, #22, #36
    useEffect(() => {
      const canvas = canvasRef.current;
      const img = imgRef.current;
      if (!canvas || !img) return;
      if (toolId !== 'img-21-manual-bg-eraser' && toolId !== 'img-22-spot-heal' && toolId !== 'img-36-draw-markup') {
        return;
      }

      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth || 800, img.naturalHeight || 600));
      const w = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (toolId === 'img-21-manual-bg-eraser') {
        const strokes = (params.eraseStrokes as InteractiveBrushStroke[]) || [];
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const stroke of strokes) {
          if (!stroke.points.length) continue;
          ctx.lineWidth = Math.max(4, stroke.radiusNorm * w * 2);
          ctx.beginPath();
          stroke.points.forEach((p, idx) => {
            if (idx === 0) ctx.moveTo(p.x * w, p.y * h);
            else ctx.lineTo(p.x * w, p.y * h);
          });
          if (stroke.points.length === 1) {
            ctx.arc(stroke.points[0].x * w, stroke.points[0].y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.stroke();
          }
        }
        ctx.restore();
      } else if (toolId === 'img-22-spot-heal') {
        const spots = (params.healPoints as InteractiveHealSpot[]) || [];
        for (const spot of spots) {
          const cx = spot.x * w;
          const cy = spot.y * h;
          const r = Math.max(6, spot.radiusNorm * Math.min(w, h));
          ctx.save();
          ctx.strokeStyle = '#3B82F6';
          ctx.fillStyle = 'rgba(59, 130, 246, 0.22)';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      } else if (toolId === 'img-36-draw-markup') {
        const strokes = (params.markupStrokes as InteractiveMarkupStroke[]) || [];
        for (const stroke of strokes) {
          if (!stroke.points.length) continue;
          ctx.save();
          ctx.strokeStyle = stroke.color || '#3B82F6';
          ctx.fillStyle = stroke.color || '#3B82F6';
          ctx.lineWidth = Math.max(2, stroke.widthNorm * w);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          if (stroke.mode === 'freehand') {
            ctx.beginPath();
            stroke.points.forEach((p, idx) => {
              if (idx === 0) ctx.moveTo(p.x * w, p.y * h);
              else ctx.lineTo(p.x * w, p.y * h);
            });
            ctx.stroke();
          } else if (stroke.mode === 'rect' && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            ctx.strokeRect(p0.x * w, p0.y * h, (p1.x - p0.x) * w, (p1.y - p0.y) * h);
          } else if (stroke.mode === 'arrow' && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            const x0 = p0.x * w;
            const y0 = p0.y * h;
            const x1 = p1.x * w;
            const y1 = p1.y * h;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.stroke();
            const ang = Math.atan2(y1 - y0, x1 - x0);
            const head = Math.max(10, ctx.lineWidth * 3.5);
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 - head * Math.cos(ang - Math.PI / 6), y1 - head * Math.sin(ang - Math.PI / 6));
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 - head * Math.cos(ang + Math.PI / 6), y1 - head * Math.sin(ang + Math.PI / 6));
            ctx.stroke();
          } else if (stroke.mode === 'text' && stroke.text) {
            const p0 = stroke.points[0];
            const fontSize = Math.max(14, Math.round(w * 0.032));
            ctx.font = `bold ${fontSize}px sans-serif`;
            const padX = 8;
            const tw = ctx.measureText(stroke.text).width + padX * 2;
            ctx.fillRect(p0.x * w, p0.y * h - fontSize - 6, tw, fontSize + 10);
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(stroke.text, p0.x * w + padX, p0.y * h - 6);
          }
          ctx.restore();
        }
      }
    }, [toolId, imgDims, params.eraseStrokes, params.healPoints, params.markupStrokes]);

    // Interactive drawing / erasing / healing pointer handler
    const handleCanvasPointerDown = useCallback(
      (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const startPt = getNormalizedCoords(e.clientX, e.clientY);

        if (toolId === 'img-21-manual-bg-eraser') {
          const brushPx = Number(params.brushSize) || 40;
          const radiusNorm = Math.max(0.01, Math.min(0.15, brushPx / Math.max(320, imgDims.w) / 2));
          const existing = ((params.eraseStrokes as InteractiveBrushStroke[]) || []).slice();
          let currentStroke: InteractiveBrushStroke = {
            points: [{ x: startPt.nx, y: startPt.ny }],
            radiusNorm,
          };
          onUpdateParam('eraseStrokes', [...existing, currentStroke]);

          const onMove = (ev: PointerEvent) => {
            const pt = getNormalizedCoords(ev.clientX, ev.clientY);
            setCursorPreview({ x: pt.nx * 100, y: pt.ny * 100 });
            currentStroke = {
              ...currentStroke,
              points: [...currentStroke.points, { x: pt.nx, y: pt.ny }],
            };
            onUpdateParam('eraseStrokes', [...existing, currentStroke]);
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        } else if (toolId === 'img-22-spot-heal') {
          const radiusNorm = Math.max(0.02, Math.min(0.22, (Number(params.healRadius) || 18) / 220));
          const existing = ((params.healPoints as InteractiveHealSpot[]) || []).slice();
          onUpdateParam('healPoints', [...existing, { x: startPt.nx, y: startPt.ny, radiusNorm }]);
        } else if (toolId === 'img-36-draw-markup') {
          const color = String(params.accentColor || '#3B82F6');
          const existing = ((params.markupStrokes as InteractiveMarkupStroke[]) || []).slice();
          if (markupMode === 'text') {
            const txt = (textStampPrompt || params.calloutLabel || 'Marker').trim();
            onUpdateParam('markupStrokes', [
              ...existing,
              { mode: 'text', color, widthNorm: 0.006, points: [{ x: startPt.nx, y: startPt.ny }], text: txt },
            ]);
            return;
          }
          let currentStroke: InteractiveMarkupStroke = {
            mode: markupMode,
            color,
            widthNorm: 0.0055,
            points: [{ x: startPt.nx, y: startPt.ny }],
          };
          onUpdateParam('markupStrokes', [...existing, currentStroke]);

          const onMove = (ev: PointerEvent) => {
            const pt = getNormalizedCoords(ev.clientX, ev.clientY);
            currentStroke = {
              ...currentStroke,
              points:
                markupMode === 'freehand'
                  ? [...currentStroke.points, { x: pt.nx, y: pt.ny }]
                  : [currentStroke.points[0], { x: pt.nx, y: pt.ny }],
            };
            onUpdateParam('markupStrokes', [...existing, currentStroke]);
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }
      },
      [toolId, getNormalizedCoords, params.brushSize, params.eraseStrokes, params.healRadius, params.healPoints, params.accentColor, params.markupStrokes, params.calloutLabel, imgDims.w, markupMode, textStampPrompt, onUpdateParam]
    );

    // #42 Instant Compare Slider drag
    const handleCompareDrag = useCallback(
      (e: React.PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const updateSplit = (clientX: number) => {
          const { nx } = getNormalizedCoords(clientX, 0);
          onUpdateParam('splitPercent', Math.round(Math.max(2, Math.min(98, nx * 100))));
        };
        updateSplit(e.clientX);
        const onMove = (ev: PointerEvent) => updateSplit(ev.clientX);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      },
      [getNormalizedCoords, onUpdateParam]
    );

    if (toolId === 'img-3-crop') {
      const targetPxW = Math.max(1, Math.round(cropBox.w * imgDims.w));
      const targetPxH = Math.max(1, Math.round(cropBox.h * imgDims.h));
      return (
        <div className="space-y-2" data-swipe-ignore="true">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Drag box or 8 handles to crop live ({targetPxW} × {targetPxH} px)
            </span>
            <button
              type="button"
              onClick={() => onUpdateParam('cropBox', undefined)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 text-[11px]"
            >
              <RotateCcw className="w-3 h-3" /> Reset Crop
            </button>
          </div>
          <div className="flex justify-center bg-slate-100/90 dark:bg-slate-900/90 rounded-2xl p-3 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div
              ref={containerRef}
              className="relative inline-block max-w-full select-none overflow-hidden rounded-lg"
              style={{ touchAction: 'none' }}
              data-swipe-ignore="true"
            >
              <img
                src={sourceDataUrl}
                alt="Crop workspace"
                className="block max-h-[340px] w-auto object-contain pointer-events-none select-none"
                draggable={false}
              />
              {/* Dark overlay masks outside cropBox */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: 'rgba(15, 23, 42, 0.52)',
                  clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${cropBox.y * 100}%, ${cropBox.x * 100}% ${cropBox.y * 100}%, ${cropBox.x * 100}% ${(cropBox.y + cropBox.h) * 100}%, ${(cropBox.x + cropBox.w) * 100}% ${(cropBox.y + cropBox.h) * 100}%, ${(cropBox.x + cropBox.w) * 100}% ${cropBox.y * 100}%, 0% ${cropBox.y * 100}%)`,
                }}
              />
              {/* Interactive Crop Selection Box + 8 Handles */}
              <div
                onPointerDown={(e) => handleCropPointerDown('move', e)}
                className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(37,99,235,0.85)] cursor-move"
                style={{
                  left: `${cropBox.x * 100}%`,
                  top: `${cropBox.y * 100}%`,
                  width: `${cropBox.w * 100}%`,
                  height: `${cropBox.h * 100}%`,
                  touchAction: 'none',
                }}
              >
                {/* Rule of thirds gridlines */}
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3 opacity-60">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/35" />
                  ))}
                </div>
                {[
                  { id: 'nw', cls: '-top-2 -left-2 cursor-nwse-resize' },
                  { id: 'n', cls: '-top-2 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                  { id: 'ne', cls: '-top-2 -right-2 cursor-nesw-resize' },
                  { id: 'e', cls: 'top-1/2 -right-2 -translate-y-1/2 cursor-ew-resize' },
                  { id: 'se', cls: '-bottom-2 -right-2 cursor-nwse-resize' },
                  { id: 's', cls: '-bottom-2 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                  { id: 'sw', cls: '-bottom-2 -left-2 cursor-nesw-resize' },
                  { id: 'w', cls: 'top-1/2 -left-2 -translate-y-1/2 cursor-ew-resize' },
                ].map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    aria-label={`Resize ${h.id}`}
                    onPointerDown={(e) => handleCropPointerDown(h.id, e)}
                    className={`absolute w-4 h-4 rounded-full bg-white border-2 border-blue-600 shadow-sm ${h.cls}`}
                    style={{ touchAction: 'none' }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (toolId === 'img-21-manual-bg-eraser' || toolId === 'img-22-spot-heal' || toolId === 'img-36-draw-markup') {
      const strokeParamKey =
        toolId === 'img-21-manual-bg-eraser'
          ? 'eraseStrokes'
          : toolId === 'img-22-spot-heal'
          ? 'healPoints'
          : 'markupStrokes';
      const currentItems = (params[strokeParamKey] as any[]) || [];

      return (
        <div className="space-y-2" data-swipe-ignore="true">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {toolId === 'img-21-manual-bg-eraser' && (
                <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                  <Eraser className="w-3.5 h-3.5 text-blue-600" /> Paint with finger/mouse to erase ({currentItems.length} stroke{currentItems.length === 1 ? '' : 's'})
                </span>
              )}
              {toolId === 'img-22-spot-heal' && (
                <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" /> Tap spots to heal ({currentItems.length} spot{currentItems.length === 1 ? '' : 's'})
                </span>
              )}
              {toolId === 'img-36-draw-markup' && (
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: 'freehand' as const, label: 'Draw', icon: PenTool },
                    { id: 'arrow' as const, label: 'Arrow', icon: ArrowUpRight },
                    { id: 'rect' as const, label: 'Box', icon: Square },
                    { id: 'text' as const, label: 'Text', icon: Type },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMarkupMode(m.id)}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                        markupMode === m.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <m.icon className="w-3 h-3" /> {m.label}
                    </button>
                  ))}
                  {markupMode === 'text' && (
                    <input
                      type="text"
                      value={textStampPrompt}
                      onChange={(e) => setTextStampPrompt(e.target.value)}
                      placeholder="Stamp text"
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] w-24"
                    />
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentItems.length === 0}
                onClick={() => onUpdateParam(strokeParamKey, currentItems.slice(0, -1))}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-[11px] font-medium"
              >
                Undo
              </button>
              <button
                type="button"
                disabled={currentItems.length === 0}
                onClick={() => onUpdateParam(strokeParamKey, [])}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-[11px] font-medium"
              >
                Clear
              </button>
            </div>
          </div>

          <div
            className="relative flex justify-center rounded-2xl p-3 border border-slate-200 dark:border-slate-800 overflow-hidden"
            style={{
              backgroundImage:
                'linear-gradient(45deg, rgba(148,163,184,0.18) 25%, transparent 25%), linear-gradient(-45deg, rgba(148,163,184,0.18) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.18) 75%), linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.18) 75%)',
              backgroundSize: '16px 16px',
              backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
            }}
          >
            <div ref={containerRef} className="relative inline-block max-w-full" style={{ touchAction: 'none' }} data-swipe-ignore="true">
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={(e) => {
                  const pt = getNormalizedCoords(e.clientX, e.clientY);
                  setCursorPreview({ x: pt.nx * 100, y: pt.ny * 100 });
                }}
                onPointerLeave={() => setCursorPreview(null)}
                className="block max-h-[340px] w-auto rounded-lg cursor-crosshair select-none"
                style={{ touchAction: 'none' }}
              />
              {toolId === 'img-21-manual-bg-eraser' && cursorPreview && (
                <div
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-blue-500 bg-blue-500/15"
                  style={{
                    left: `${cursorPreview.x}%`,
                    top: `${cursorPreview.y}%`,
                    width: `${Math.max(12, Number(params.brushSize) || 40)}px`,
                    height: `${Math.max(12, Number(params.brushSize) || 40)}px`,
                  }}
                />
              )}
            </div>
          </div>
        </div>
      );
    }

    if (toolId === 'img-39-color-picker') {
      const sampleX = Math.max(1, Math.min(99, Number(params.sampleX) || 50));
      const sampleY = Math.max(1, Math.min(99, Number(params.sampleY) || 50));
      return (
        <div className="space-y-2" data-swipe-ignore="true">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
              <Pipette className="w-3.5 h-3.5 text-blue-600" /> Click or drag anywhere on the image to sample color live
            </span>
            {sampledInfo && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(sampledInfo.hex);
                    onNotify?.(`Copied ${sampledInfo.hex}`, 'success');
                  } catch {}
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-mono text-[11px] inline-flex items-center gap-1.5"
              >
                <span className="w-3 h-3 rounded-sm border border-white/50" style={{ backgroundColor: sampledInfo.hex }} />
                {sampledInfo.hex} · {sampledInfo.rgb}
                <Copy className="w-3 h-3 opacity-80" />
              </button>
            )}
          </div>
          <div className="flex justify-center bg-slate-100/90 dark:bg-slate-900/90 rounded-2xl p-3 border border-slate-200 dark:border-slate-800">
            <div
              ref={containerRef}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const pt = getNormalizedCoords(e.clientX, e.clientY);
                sampleColorAtNormalized(pt.nx, pt.ny);
                const onMove = (ev: PointerEvent) => {
                  const mpt = getNormalizedCoords(ev.clientX, ev.clientY);
                  sampleColorAtNormalized(mpt.nx, mpt.ny);
                };
                const onUp = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
              }}
              className="relative inline-block max-w-full cursor-crosshair select-none"
              style={{ touchAction: 'none' }}
              data-swipe-ignore="true"
            >
              <img
                src={sourceDataUrl}
                alt="Eyedropper sample canvas"
                className="block max-h-[340px] w-auto object-contain rounded-lg pointer-events-none select-none"
                draggable={false}
              />
              <div
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white shadow-md ring-1 ring-slate-900/60"
                style={{
                  left: `${sampleX}%`,
                  top: `${sampleY}%`,
                  backgroundColor: sampledInfo?.hex || 'transparent',
                }}
              />
            </div>
          </div>
        </div>
      );
    }

    if (toolId === 'img-42-compare-slider') {
      const splitPct = Math.max(2, Math.min(98, Number(params.splitPercent) || 50));
      const rightSrc = secondaryDataUrl || outputDataUrl || autoEnhancedRightUrl || sourceDataUrl;
      return (
        <div className="space-y-2" data-swipe-ignore="true">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
            <span>Drag split curtain smoothly ({splitPct}% Before / {100 - splitPct}% After)</span>
            <span className="font-mono text-blue-600 dark:text-blue-400">
              {secondaryDataUrl ? 'Dual Image Mode' : 'Auto Enhanced After Preview'}
            </span>
          </div>
          <div className="flex justify-center bg-slate-100/90 dark:bg-slate-900/90 rounded-2xl p-3 border border-slate-200 dark:border-slate-800">
            <div
              ref={containerRef}
              onPointerDown={handleCompareDrag}
              className="relative inline-block max-w-full overflow-hidden rounded-lg cursor-ew-resize select-none"
              style={{ touchAction: 'none' }}
              data-swipe-ignore="true"
            >
              <img
                src={rightSrc}
                alt="After comparison"
                className="block max-h-[340px] w-auto object-contain pointer-events-none select-none"
                draggable={false}
              />
              <img
                src={sourceDataUrl}
                alt="Before comparison"
                className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                draggable={false}
              />
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.45)]"
                style={{ left: `${splitPct}%` }}
              >
                <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white text-slate-900 border border-slate-200 shadow-lg flex items-center justify-center text-[10px] font-bold">
                  ↔
                </div>
              </div>
              <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-900/80 text-white text-[10px] font-bold">
                BEFORE
              </span>
              <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-blue-600/90 text-white text-[10px] font-bold">
                AFTER
              </span>
            </div>
          </div>
        </div>
      );
    }

    return null;
  }
);
