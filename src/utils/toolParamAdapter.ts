/**
 * Unified tool parameter normalization adapter (M5 + M6 + U2).
 * Guarantees catalog parameter keys and engine parameter keys agree identically
 * across Single-Tool Runs, Batch Queue Exports, Pipelines, and headless unit tests.
 */

export interface PdfNormalizationExtras {
  stampImageBytes?: Uint8Array;
  auditLogs?: unknown[];
}

export function normalizePdfToolParams(
  toolId: string,
  params: Record<string, any> = {},
  extras?: PdfNormalizationExtras
): Record<string, any> {
  const next: Record<string, any> = { ...params };

  if (toolId === 'pdf-42-add-image') {
    if (
      !(next.stampImageBytes instanceof Uint8Array && next.stampImageBytes.byteLength > 0) &&
      extras?.stampImageBytes instanceof Uint8Array &&
      extras.stampImageBytes.byteLength > 0
    ) {
      next.stampImageBytes = extras.stampImageBytes;
    }
  }

  if (toolId === 'pdf-60-log-viewer') {
    if (!Array.isArray(next.auditLogs) && Array.isArray(extras?.auditLogs)) {
      next.auditLogs = extras.auditLogs;
    }
  }

  if (toolId === 'pdf-14-to-excel' || toolId === 'pdf-14-pdf-to-excel') {
    if (next.sheetPerPage !== undefined && next.multiSheetPerPage === undefined) {
      next.multiSheetPerPage = String(next.sheetPerPage) === 'multi';
    }
  }

  return next;
}

const ASCII_STYLE_MAP: Record<string, string> = {
  matrix: 'matrix-binary',
  blocks: 'block-shade',
  classic: 'classic',
  detailed: 'detailed',
  'matrix-binary': 'matrix-binary',
  'block-shade': 'block-shade',
};

export function normalizeImageToolParams(
  toolId: string,
  params: Record<string, any> = {}
): Record<string, any> {
  const next: Record<string, any> = { ...params };

  if (toolId === 'img-58-ascii-matrix-art') {
    if (next.style === undefined && next.stylePreset !== undefined) {
      const rawStyle = String(next.stylePreset);
      next.style = ASCII_STYLE_MAP[rawStyle] || rawStyle;
    } else if (next.style !== undefined) {
      const rawStyle = String(next.style);
      next.style = ASCII_STYLE_MAP[rawStyle] || rawStyle;
    }
    if (next.cols === undefined && next.charWidth !== undefined) {
      next.cols = next.charWidth;
    }
    if (next.invert === undefined && next.invertBrightness !== undefined) {
      next.invert = Boolean(next.invertBrightness);
    }
    if (next.colorMode !== undefined) {
      next.colorMode =
        next.colorMode === true || String(next.colorMode).toLowerCase() === 'rgb'
          ? 'rgb'
          : 'monochrome';
    }
  }

  if (toolId === 'img-59-lsb-steganography') {
    if (next.mode === undefined && next.stegoMode !== undefined) {
      next.mode = next.stegoMode;
    }
  }

  if (toolId === 'img-60-qr-barcode-studio') {
    if (next.mode === undefined && next.studioMode !== undefined) {
      next.mode = next.studioMode;
    }
    if (next.payload === undefined && next.payloadText !== undefined) {
      next.payload = next.payloadText;
    }
    if (next.ecc === undefined && next.eccLevel !== undefined) {
      next.ecc = next.eccLevel;
    }
  }

  if (toolId === 'img-22-spot-heal') {
    if (typeof next.targetDescription === 'string') {
      next.targetDescription = next.targetDescription.trim();
    }
  }

  if (toolId === 'img-28-exif-viewer') {
    next.includeHexDump = Boolean(next.includeHexDump ?? true);
  }

  return next;
}
