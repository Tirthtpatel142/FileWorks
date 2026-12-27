import { ALL_312_FILTER_PRESETS } from '../data/toolsCatalog';

export interface EraseBrushStroke {
  points: Array<{ x: number; y: number }>; // normalized 0..1
  radiusRatio?: number; // relative to min(width, height)
  feather?: number; // 0..100
}

export interface HealSpotPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  radiusRatio?: number;
}

/**
 * Pure RGBA pixel buffer processor used inside a dedicated Web Worker
 * (keeping main UI thread at 60fps) and in deterministic Node unit tests.
 */
export function processRgbaBuffer(
  srcData: Uint8ClampedArray,
  width: number,
  height: number,
  toolId: string,
  params: Record<string, any> = {},
  onProgress?: (pct: number) => void
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(srcData.length);
  out.set(srcData);

  const reportTileProgress = (y: number) => {
    if (onProgress && (y % Math.max(1, Math.floor(height / 10)) === 0 || y === height - 1)) {
      onProgress(Math.min(99, Math.round(((y + 1) / height) * 100)));
    }
  };

  // #20 AI Background Remover (8-Point Perimeter Median Chroma + Feathered Salient Edge Matting)
  if (toolId === 'img-20-ai-bg-remove') {
    const tol = (Number(params.tolerance) || 32) * 1.8;
    const sampleCoords: [number, number][] = [
      [0, 0],
      [Math.max(0, width - 1), 0],
      [0, Math.max(0, height - 1)],
      [Math.max(0, width - 1), Math.max(0, height - 1)],
      [Math.floor(width / 2), 0],
      [Math.floor(width / 2), Math.max(0, height - 1)],
      [0, Math.floor(height / 2)],
      [Math.max(0, width - 1), Math.floor(height / 2)],
    ];
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (const [sx, sy] of sampleCoords) {
      const idx = (sy * width + sx) * 4;
      rs.push(srcData[idx] ?? 0);
      gs.push(srcData[idx + 1] ?? 0);
      bs.push(srcData[idx + 2] ?? 0);
    }
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    const bgR = rs[mid] ?? srcData[0];
    const bgG = gs[mid] ?? srcData[1];
    const bgB = bs[mid] ?? srcData[2];

    const rep = String(params.replacementBg || 'transparent');
    const softBand = Math.max(8, tol * 0.25);
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const dr = srcData[i] - bgR;
        const dg = srcData[i + 1] - bgG;
        const db = srcData[i + 2] - bgB;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);
        if (dist < tol) {
          if (rep === 'transparent') {
            out[i + 3] = 0;
          } else if (rep === '#FFFFFF') {
            out[i] = 255;
            out[i + 1] = 255;
            out[i + 2] = 255;
          } else {
            out[i] = 15;
            out[i + 1] = 23;
            out[i + 2] = 42;
          }
        } else if (dist < tol + softBand && rep === 'transparent') {
          const alphaRatio = (dist - tol) / softBand;
          out[i + 3] = Math.round(srcData[i + 3] * Math.min(1, Math.max(0, alphaRatio)));
        }
      }
    }
  }

  // #21 Manual Background Eraser (Interactive User Brush Mask OR Edge Feather Fallback)
  else if (toolId === 'img-21-manual-bg-eraser') {
    const brushSize = Math.max(10, Number(params.brushSize) || 40);
    const feather = Math.max(0, Math.min(100, Number(params.feather) || 50)) / 100;
    const strokes = Array.isArray(params.eraseStrokes)
      ? (params.eraseStrokes as EraseBrushStroke[])
      : [];

    if (strokes.length > 0) {
      const minDim = Math.max(1, Math.min(width, height));
      for (const stroke of strokes) {
        const pts = stroke.points || [];
        if (pts.length === 0) continue;
        const radiusPx = Math.max(6, (stroke.radiusRatio || brushSize / 600) * minDim);
        const softEdge = Math.max(0, Math.min(0.85, (stroke.feather ?? feather * 100) / 100));
        const innerR = radiusPx * (1 - softEdge * 0.65);

        for (let pIdx = 0; pIdx < pts.length; pIdx++) {
          const p0 = pts[pIdx];
          const p1 = pIdx > 0 ? pts[pIdx - 1] : p0;
          const ax = p0.x * width;
          const ay = p0.y * height;
          const bx = p1.x * width;
          const by = p1.y * height;

          const minX = Math.max(0, Math.floor(Math.min(ax, bx) - radiusPx - 1));
          const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + radiusPx + 1));
          const minY = Math.max(0, Math.floor(Math.min(ay, by) - radiusPx - 1));
          const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + radiusPx + 1));

          const vx = ax - bx;
          const vy = ay - by;
          const vLenSq = vx * vx + vy * vy;

          for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
              let t = 0;
              if (vLenSq > 0.0001) {
                t = Math.max(0, Math.min(1, ((x - bx) * vx + (y - by) * vy) / vLenSq));
              }
              const cx = bx + vx * t;
              const cy = by + vy * t;
              const dist = Math.hypot(x - cx, y - cy);
              if (dist <= radiusPx) {
                const idx = (y * width + x) * 4;
                if (dist <= innerR) {
                  out[idx + 3] = 0;
                } else {
                  const keepRatio = (dist - innerR) / Math.max(1, radiusPx - innerR);
                  out[idx + 3] = Math.min(
                    out[idx + 3],
                    Math.round(srcData[idx + 3] * Math.min(1, Math.max(0, keepRatio)))
                  );
                }
              }
            }
          }
        }
      }
      if (onProgress) onProgress(100);
      return out;
    }

    const edgeBand = Math.min(Math.floor(Math.min(width, height) * 0.28), brushSize);
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const distToBorder = Math.min(x, y, width - 1 - x, height - 1 - y);
        if (distToBorder < edgeBand) {
          const ratio = distToBorder / Math.max(1, edgeBand);
          const alphaScale = feather > 0 ? Math.pow(ratio, 1 + feather * 2) : 0;
          out[i + 3] = Math.round(srcData[i + 3] * Math.min(1, alphaScale));
        }
      }
    }
  }

  // #22 Spot Heal / Object Eraser (Interactive Multi-Target Perimeter Ring Blending)
  else if (toolId === 'img-22-spot-heal') {
    const defaultRadRatio = Math.max(0.03, Math.min(0.42, (Number(params.healRadius) || 18) / 100));
    const userPoints = Array.isArray(params.healPoints)
      ? (params.healPoints as HealSpotPoint[])
      : [];
    const targets: HealSpotPoint[] =
      userPoints.length > 0 ? userPoints : [{ x: 0.5, y: 0.5, radiusRatio: defaultRadRatio }];

    for (const pt of targets) {
      const rRatio = Math.max(0.025, Math.min(0.42, pt.radiusRatio ?? defaultRadRatio));
      const cx = Math.floor(Math.max(0, Math.min(1, pt.x)) * width);
      const cy = Math.floor(Math.max(0, Math.min(1, pt.y)) * height);
      const rx = Math.max(6, Math.floor(Math.min(width, height) * rRatio));
      const ry = rx;

      for (let y = Math.max(0, cy - ry); y <= Math.min(height - 1, cy + ry); y++) {
        reportTileProgress(y);
        for (let x = Math.max(0, cx - rx); x <= Math.min(width - 1, cx + rx); x++) {
          const normDist = ((x - cx) * (x - cx)) / (rx * rx) + ((y - cy) * (y - cy)) / (ry * ry);
          if (normDist <= 1) {
            const leftIdx = (y * width + Math.max(0, cx - rx - 3)) * 4;
            const rightIdx = (y * width + Math.min(width - 1, cx + rx + 3)) * 4;
            const topIdx = (Math.max(0, cy - ry - 3) * width + x) * 4;
            const botIdx = (Math.min(height - 1, cy + ry + 3) * width + x) * 4;
            const tx = (x - (cx - rx)) / Math.max(1, 2 * rx);
            const ty = (y - (cy - ry)) / Math.max(1, 2 * ry);
            const blendR =
              (out[leftIdx] * (1 - tx) + out[rightIdx] * tx) * 0.5 +
              (out[topIdx] * (1 - ty) + out[botIdx] * ty) * 0.5;
            const blendG =
              (out[leftIdx + 1] * (1 - tx) + out[rightIdx + 1] * tx) * 0.5 +
              (out[topIdx + 1] * (1 - ty) + out[botIdx + 1] * ty) * 0.5;
            const blendB =
              (out[leftIdx + 2] * (1 - tx) + out[rightIdx + 2] * tx) * 0.5 +
              (out[topIdx + 2] * (1 - ty) + out[botIdx + 2] * ty) * 0.5;
            const edgeFeather = normDist > 0.72 ? (1 - normDist) / 0.28 : 1;
            const i = (y * width + x) * 4;
            out[i] = Math.round(out[i] * (1 - edgeFeather) + blendR * edgeFeather);
            out[i + 1] = Math.round(out[i + 1] * (1 - edgeFeather) + blendG * edgeFeather);
            out[i + 2] = Math.round(out[i + 2] * (1 - edgeFeather) + blendB * edgeFeather);
          }
        }
      }
    }
  }

  // #24 Image De-noise (Edge-Preserving Bilateral Filter)
  else if (toolId === 'img-24-denoise') {
    const strength = (Number(params.luminanceStrength) || 60) / 100;
    const edgeThresh = (Number(params.preserveEdges) || 75) * 1.2;
    const radius = strength > 0.5 ? 2 : 1;
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const cIdx = (y * width + x) * 4;
        const cR = srcData[cIdx];
        const cG = srcData[cIdx + 1];
        const cB = srcData[cIdx + 2];
        let sumR = 0, sumG = 0, sumB = 0, wSum = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = Math.min(height - 1, Math.max(0, y + dy));
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = Math.min(width - 1, Math.max(0, x + dx));
            const nIdx = (ny * width + nx) * 4;
            const dColor = Math.abs(srcData[nIdx] - cR) + Math.abs(srcData[nIdx + 1] - cG) + Math.abs(srcData[nIdx + 2] - cB);
            const w = dColor < edgeThresh ? 1.0 : 0.08;
            sumR += srcData[nIdx] * w;
            sumG += srcData[nIdx + 1] * w;
            sumB += srcData[nIdx + 2] * w;
            wSum += w;
          }
        }
        out[cIdx] = Math.round(sumR / wSum);
        out[cIdx + 1] = Math.round(sumG / wSum);
        out[cIdx + 2] = Math.round(sumB / wSum);
      }
    }
  }

  // #25 Image Colorizer (Warm Lifelike Chrominance Mapping)
  else if (toolId === 'img-25-colorizer') {
    const warmth = (Number(params.warmth) || 70) / 100;
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const lum = 0.299 * srcData[i] + 0.587 * srcData[i + 1] + 0.114 * srcData[i + 2];
        const verticalRatio = y / Math.max(1, height);
        const rBoost = verticalRatio < 0.35 ? -10 * warmth : 28 * warmth;
        const gBoost = verticalRatio < 0.35 ? 4 * warmth : 12 * warmth;
        const bBoost = verticalRatio < 0.35 ? 26 * warmth : -18 * warmth;
        out[i] = Math.min(255, Math.max(0, Math.round(lum + rBoost)));
        out[i + 1] = Math.min(255, Math.max(0, Math.round(lum + gBoost)));
        out[i + 2] = Math.min(255, Math.max(0, Math.round(lum + bBoost)));
      }
    }
  }

  // #26 DocShadow Removal
  else if (toolId === 'img-26-docshadow') {
    const whiten = (Number(params.whitenStrength) || 80) / 100;
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const step = 6;
        let maxLum = 120;
        for (let dy = -step; dy <= step; dy += step) {
          const ny = Math.min(height - 1, Math.max(0, y + dy));
          for (let dx = -step; dx <= step; dx += step) {
            const nx = Math.min(width - 1, Math.max(0, x + dx));
            const nIdx = (ny * width + nx) * 4;
            const l = (srcData[nIdx] + srcData[nIdx + 1] + srcData[nIdx + 2]) / 3;
            if (l > maxLum) maxLum = l;
          }
        }
        const scale = 255 / Math.max(60, maxLum);
        for (let c = 0; c < 3; c++) {
          const normalized = Math.min(255, srcData[i + c] * scale);
          const contrasted = normalized > 200 ? 255 : normalized * 0.92;
          out[i + c] = Math.round(srcData[i + c] * (1 - whiten) + contrasted * whiten);
        }
      }
    }
  }

  // #27 DehazeFormer
  else if (toolId === 'img-27-dehaze') {
    const omega = Math.min(0.92, Math.max(0.15, (Number(params.dehazeAmount) || 70) / 100));
    const atmosphericLight = 235;
    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const darkChannel = Math.min(srcData[i], srcData[i + 1], srcData[i + 2]);
        const transmission = Math.max(0.22, 1 - omega * (darkChannel / atmosphericLight));
        out[i] = Math.min(255, Math.max(0, Math.round((srcData[i] - atmosphericLight) / transmission + atmosphericLight)));
        out[i + 1] = Math.min(255, Math.max(0, Math.round((srcData[i + 1] - atmosphericLight) / transmission + atmosphericLight)));
        out[i + 2] = Math.min(255, Math.max(0, Math.round((srcData[i + 2] - atmosphericLight) / transmission + atmosphericLight)));
      }
    }
  }

  // #45 Blur Tools
  else if (toolId === 'img-45-blur-tools') {
    const blurType = String(params.blurType || 'gaussian');
    const radius = Math.min(20, Math.max(1, Math.floor((Number(params.radius) || 12) / 2)));
    const angleRad = ((Number(params.angle) || 35) * Math.PI) / 180;
    const cx = width / 2;
    const cy = height / 2;

    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        let r = 0, g = 0, b = 0, wSum = 0;

        if (blurType === 'motion') {
          const cosA = Math.cos(angleRad);
          const sinA = Math.sin(angleRad);
          for (let s = -radius; s <= radius; s++) {
            const nx = Math.min(width - 1, Math.max(0, Math.round(x + s * cosA)));
            const ny = Math.min(height - 1, Math.max(0, Math.round(y + s * sinA)));
            const nIdx = (ny * width + nx) * 4;
            r += srcData[nIdx];
            g += srcData[nIdx + 1];
            b += srcData[nIdx + 2];
            wSum++;
          }
        } else if (blurType === 'zoom') {
          const dx = x - cx;
          const dy = y - cy;
          const samples = Math.max(4, radius);
          for (let s = 0; s < samples; s++) {
            const factor = 1 - (s / samples) * (radius * 0.015);
            const nx = Math.min(width - 1, Math.max(0, Math.round(cx + dx * factor)));
            const ny = Math.min(height - 1, Math.max(0, Math.round(cy + dy * factor)));
            const nIdx = (ny * width + nx) * 4;
            r += srcData[nIdx];
            g += srcData[nIdx + 1];
            b += srcData[nIdx + 2];
            wSum++;
          }
        } else {
          const step = Math.max(1, Math.floor(radius / 3));
          for (let dy = -radius; dy <= radius; dy += step) {
            const ny = Math.min(height - 1, Math.max(0, y + dy));
            for (let dx = -radius; dx <= radius; dx += step) {
              const nx = Math.min(width - 1, Math.max(0, x + dx));
              const nIdx = (ny * width + nx) * 4;
              let w = 1;
              if (blurType === 'bilateral') {
                const diff = Math.abs(srcData[nIdx] - srcData[i]) + Math.abs(srcData[nIdx + 1] - srcData[i + 1]);
                w = diff < 65 ? 1 : 0.05;
              }
              r += srcData[nIdx] * w;
              g += srcData[nIdx + 1] * w;
              b += srcData[nIdx + 2] * w;
              wSum += w;
            }
          }
        }
        out[i] = Math.round(r / wSum);
        out[i + 1] = Math.round(g / wSum);
        out[i + 2] = Math.round(b / wSum);
      }
    }
  }

  // #46 Pixelation Tools
  else if (toolId === 'img-46-pixelation') {
    const cellSize = Math.max(4, Number(params.cellSize) || 18);
    const shape = String(params.pixelShape || 'enhanced');
    const regionOnly = Boolean(params.regionOnly);
    const minY = regionOnly ? Math.floor(height * 0.25) : 0;
    const maxY = regionOnly ? Math.floor(height * 0.65) : height;

    for (let by = minY; by < maxY; by += cellSize) {
      reportTileProgress(by);
      for (let bx = 0; bx < width; bx += cellSize) {
        const sampleX = Math.min(width - 1, bx + Math.floor(cellSize / 2));
        const sampleY = Math.min(height - 1, by + Math.floor(cellSize / 2));
        const sIdx = (sampleY * width + sampleX) * 4;
        const cR = srcData[sIdx];
        const cG = srcData[sIdx + 1];
        const cB = srcData[sIdx + 2];

        for (let py = by; py < Math.min(maxY, by + cellSize); py++) {
          for (let px = bx; px < Math.min(width, bx + cellSize); px++) {
            const pIdx = (py * width + px) * 4;
            const lx = px - bx - cellSize / 2;
            const ly = py - by - cellSize / 2;

            if (shape === 'stroke' && (px === bx || py === by)) {
              out[pIdx] = 15;
              out[pIdx + 1] = 23;
              out[pIdx + 2] = 42;
            } else if (shape === 'circle' && lx * lx + ly * ly > (cellSize * 0.46) ** 2) {
              out[pIdx] = 15;
              out[pIdx + 1] = 23;
              out[pIdx + 2] = 42;
            } else if (shape === 'diamond' && Math.abs(lx) + Math.abs(ly) > cellSize * 0.52) {
              out[pIdx] = Math.round(cR * 0.35);
              out[pIdx + 1] = Math.round(cG * 0.35);
              out[pIdx + 2] = Math.round(cB * 0.35);
            } else {
              out[pIdx] = cR;
              out[pIdx + 1] = cG;
              out[pIdx + 2] = cB;
            }
          }
        }
      }
    }
  }

  // #47 Artistic Filters
  else if (toolId === 'img-47-artistic') {
    const style = String(params.artStyle || 'kuwahara');
    const intensity = (Number(params.intensity) || 55) / 100;

    for (let y = 1; y < height - 1; y++) {
      reportTileProgress(y);
      for (let x = 1; x < width - 1; x++) {
        const i = (y * width + x) * 4;
        const left = (y * width + (x - 1)) * 4;
        const right = (y * width + (x + 1)) * 4;
        const up = ((y - 1) * width + x) * 4;
        const down = ((y + 1) * width + x) * 4;

        const gx = Math.abs(srcData[right] - srcData[left]);
        const gy = Math.abs(srcData[down] - srcData[up]);
        const edge = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 2.5);
        const lum = 0.299 * srcData[i] + 0.587 * srcData[i + 1] + 0.114 * srcData[i + 2];

        if (style === 'sketch') {
          const val = Math.max(0, 255 - edge * (0.8 + intensity));
          out[i] = val;
          out[i + 1] = val;
          out[i + 2] = val;
        } else if (style === 'smoothtoon') {
          const levels = Math.max(3, Math.round(8 - intensity * 4));
          const step = 255 / levels;
          const isEdge = edge > 95;
          out[i] = isEdge ? 15 : Math.round(Math.floor(srcData[i] / step) * step);
          out[i + 1] = isEdge ? 20 : Math.round(Math.floor(srcData[i + 1] / step) * step);
          out[i + 2] = isEdge ? 30 : Math.round(Math.floor(srcData[i + 2] / step) * step);
        } else if (style === 'halftone') {
          const grid = Math.max(4, Math.round(6 + intensity * 6));
          const cx = Math.floor(x / grid) * grid + grid / 2;
          const cy = Math.floor(y / grid) * grid + grid / 2;
          const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
          const maxR = (grid * 0.65) * (1 - lum / 255);
          const ink = dist < maxR ? 20 : 248;
          out[i] = ink;
          out[i + 1] = ink;
          out[i + 2] = ink;
        } else if (style === 'crosshatch') {
          const hatch1 = (x + y) % 7 === 0;
          const hatch2 = (x - y + 1000) % 7 === 0;
          let val = 248;
          if (lum < 180 && hatch1) val = 45;
          if (lum < 110 && hatch2) val = 15;
          out[i] = val;
          out[i + 1] = val;
          out[i + 2] = val;
        } else if (style === 'lowpoly') {
          const cell = Math.max(10, Math.round(14 + intensity * 18));
          const tx = Math.floor(x / cell) * cell;
          const ty = Math.floor(y / cell) * cell;
          const upperTriangle = (x - tx) > (y - ty);
          const sx = Math.min(width - 1, tx + (upperTriangle ? Math.floor(cell * 0.7) : Math.floor(cell * 0.3)));
          const sy = Math.min(height - 1, ty + (upperTriangle ? Math.floor(cell * 0.3) : Math.floor(cell * 0.7)));
          const sIdx = (sy * width + sx) * 4;
          out[i] = srcData[sIdx];
          out[i + 1] = srcData[sIdx + 1];
          out[i + 2] = srcData[sIdx + 2];
        } else {
          const levels = style === 'oil' ? 10 : 14;
          const step = 255 / levels;
          const avgR = (srcData[i] + srcData[left] + srcData[right] + srcData[up] + srcData[down]) / 5;
          const avgG = (srcData[i + 1] + srcData[left + 1] + srcData[right + 1] + srcData[up + 1] + srcData[down + 1]) / 5;
          const avgB = (srcData[i + 2] + srcData[left + 2] + srcData[right + 2] + srcData[up + 2] + srcData[down + 2]) / 5;
          out[i] = Math.min(255, Math.round(Math.round(avgR / step) * step));
          out[i + 1] = Math.min(255, Math.round(Math.round(avgG / step) * step));
          out[i + 2] = Math.min(255, Math.round(Math.round(avgB / step) * step));
        }
      }
    }
  }

  // #48 Color Correction & 312 LUT Filter Chains (including real Hue rotation matrix)
  else if (toolId === 'img-48-color-correction') {
    const presetIdx = Math.min(312, Math.max(1, Number(params.presetIndex) || 1)) - 1;
    const preset = ALL_312_FILTER_PRESETS[presetIdx] || ALL_312_FILTER_PRESETS[0];

    const bright = (Number(params.brightness) || 0) + preset.brightness * 0.35;
    const cont = (Number(params.contrast) ?? 12) + preset.contrast * 0.35;
    const sat = (Number(params.saturation) ?? 15) + preset.saturation * 0.5;
    const exp = (Number(params.exposure) || 0) * 1.2;
    const wb = (Number(params.whiteBalance) || 0) + preset.warmth * 0.4;
    const vig = Math.max(0, (Number(params.vignette) ?? 20) / 100);
    const hueDeg = Number(params.hue) || 0;

    // 3x3 Rodrigues hue rotation matrix around (1,1,1)/sqrt(3)
    const hueRad = (hueDeg * Math.PI) / 180;
    const cosH = Math.cos(hueRad);
    const sinH = Math.sin(hueRad);
    const lumR = 0.213, lumG = 0.715, lumB = 0.072;
    const m00 = lumR + cosH * (1 - lumR) + sinH * (-lumR);
    const m01 = lumG + cosH * (-lumG) + sinH * (-lumG);
    const m02 = lumB + cosH * (-lumB) + sinH * (1 - lumB);
    const m10 = lumR + cosH * (-lumR) + sinH * (0.143);
    const m11 = lumG + cosH * (1 - lumG) + sinH * (0.14);
    const m12 = lumB + cosH * (-lumB) + sinH * (-0.283);
    const m20 = lumR + cosH * (-lumR) + sinH * (-(1 - lumR));
    const m21 = lumG + cosH * (-lumG) + sinH * (lumG);
    const m22 = lumB + cosH * (1 - lumB) + sinH * (lumB);

    const cFactor = (259 * (cont + 255)) / (255 * (259 - cont));
    const satFactor = 1 + sat / 100;
    const cx = width / 2;
    const cy = height / 2;
    const maxDist = Math.sqrt(cx * cx + cy * cy) || 1;

    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        let r = srcData[i] + bright + exp + wb * 0.6;
        let g = srcData[i + 1] + bright + exp;
        let b = srcData[i + 2] + bright + exp - wb * 0.6;

        r = cFactor * (r - 128) + 128;
        g = cFactor * (g - 128) + 128;
        b = cFactor * (b - 128) + 128;

        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satFactor;
        g = gray + (g - gray) * satFactor;
        b = gray + (b - gray) * satFactor;

        if (hueDeg !== 0) {
          const hr = r * m00 + g * m01 + b * m02;
          const hg = r * m10 + g * m11 + b * m12;
          const hb = r * m20 + g * m21 + b * m22;
          r = hr;
          g = hg;
          b = hb;
        }

        if (vig > 0) {
          const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / maxDist;
          const vMask = Math.max(0.2, 1 - dist * dist * vig);
          r *= vMask;
          g *= vMask;
          b *= vMask;
        }

        out[i] = Math.min(255, Math.max(0, Math.round(r)));
        out[i + 1] = Math.min(255, Math.max(0, Math.round(g)));
        out[i + 2] = Math.min(255, Math.max(0, Math.round(b)));
      }
    }
  }

  // #49 Glitch & Distortion
  else if (toolId === 'img-49-glitch-distortion') {
    const mode = String(params.distortionType || 'old-tv-glitch');
    const amount = (Number(params.amount) || 55) / 100;
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(cx, cy) * 0.9;

    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (mode === 'old-tv-glitch') {
          const sliceOffset = Math.floor(y / 14) % 5 === 0 ? Math.round(amount * 18) : 0;
          const rgbShift = Math.max(2, Math.round(amount * 10));
          const rx = Math.min(width - 1, Math.max(0, x + sliceOffset + rgbShift));
          const bx = Math.min(width - 1, Math.max(0, x + sliceOffset - rgbShift));
          const gx = Math.min(width - 1, Math.max(0, x + sliceOffset));
          const scanline = y % 3 === 0 ? 0.82 : 1.0;

          out[i] = Math.round(srcData[(y * width + rx) * 4] * scanline);
          out[i + 1] = Math.round(srcData[(y * width + gx) * 4 + 1] * scanline);
          out[i + 2] = Math.round(srcData[(y * width + bx) * 4 + 2] * scanline);
        } else {
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < radius) {
            let sx = x;
            let sy = y;
            const norm = dist / radius;
            if (mode === 'swirl') {
              const theta = Math.atan2(dy, dx) + (1 - norm) * amount * 3.5;
              sx = Math.round(cx + dist * Math.cos(theta));
              sy = Math.round(cy + dist * Math.sin(theta));
            } else if (mode === 'bulge') {
              const factor = Math.pow(norm, 1 + amount * 0.9);
              sx = Math.round(cx + dx * factor);
              sy = Math.round(cy + dy * factor);
            } else if (mode === 'sphere') {
              const z = Math.sqrt(Math.max(0, 1 - norm * norm));
              const refract = 1 / (1 + z * amount);
              sx = Math.round(cx + dx * refract);
              sy = Math.round(cy + dy * refract);
            }
            sx = Math.min(width - 1, Math.max(0, sx));
            sy = Math.min(height - 1, Math.max(0, sy));
            const sIdx = (sy * width + sx) * 4;
            out[i] = srcData[sIdx];
            out[i + 1] = srcData[sIdx + 1];
            out[i + 2] = srcData[sIdx + 2];
          }
        }
      }
    }
  }

  // #52 Duotone & Split-Toning Studio
  else if (toolId === 'img-52-duotone-studio') {
    const parseHexRgb = (hex: string, fallback: [number, number, number]): [number, number, number] => {
      const clean = String(hex || '').trim().replace(/^#/, '');
      if (/^[0-9a-fA-F]{6}$/.test(clean)) {
        return [
          parseInt(clean.slice(0, 2), 16),
          parseInt(clean.slice(2, 4), 16),
          parseInt(clean.slice(4, 6), 16),
        ];
      }
      return fallback;
    };

    const [sr, sg, sb] = parseHexRgb(String(params.shadowColor || '#1E1B4B'), [30, 27, 75]);
    const [hr, hg, hb] = parseHexRgb(String(params.highlightColor || '#38BDF8'), [56, 189, 248]);
    const contrastBoost = Math.max(0, Math.min(80, Number(params.contrastBoost ?? 25))) / 100;
    const mixAmount = Math.max(0.2, Math.min(1, Number(params.mixAmount ?? 90) / 100));

    for (let y = 0; y < height; y++) {
      reportTileProgress(y);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r = srcData[i];
        const g = srcData[i + 1];
        const b = srcData[i + 2];
        let luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        luma = Math.max(0, Math.min(1, (luma - 0.5) * (1 + contrastBoost * 1.4) + 0.5));

        const duoR = sr + (hr - sr) * luma;
        const duoG = sg + (hg - sg) * luma;
        const duoB = sb + (hb - sb) * luma;

        out[i] = Math.round(r * (1 - mixAmount) + duoR * mixAmount);
        out[i + 1] = Math.round(g * (1 - mixAmount) + duoG * mixAmount);
        out[i + 2] = Math.round(b * (1 - mixAmount) + duoB * mixAmount);
      }
    }
  }

  if (onProgress) onProgress(100);
  return out;
}
