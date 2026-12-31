import JSZip from 'jszip';

export interface NestedZipBombOptions {
  mode: 'nested-fanout' | 'single-payload';
  depth: number; // 1..4 for nested-fanout
  fanout: number; // 2..6 inner zip copies per layer
  leafPayloadKb: number; // 64..4096 KB virtual leaf payload
  fillByte?: number; // 0x00 or 0x41 ('A')
}

export interface ZipBombBuildResult {
  zipBytes: Uint8Array;
  fileName: string;
  compressedBytes: number;
  virtualUncompressedBytes: number;
  expansionRatio: number;
  totalInnerArchives: number;
  totalLeafFiles: number;
  depth: number;
  fanout: number;
}

export interface Lz77Token {
  type: 'literal' | 'match';
  char?: string;
  distance?: number;
  length?: number;
  matchedText?: string;
}

export interface HuffmanCodeRow {
  char: string;
  frequency: number;
  code: string;
  bitLength: number;
}

export interface Lz77HuffmanAnalysis {
  inputLength: number;
  lz77Tokens: Lz77Token[];
  lz77EstimatedBits: number;
  originalBits: number;
  huffmanTotalBits: number;
  huffmanTable: HuffmanCodeRow[];
  encodedBitStreamPreview: string;
  lz77SavingsPct: number;
  huffmanSavingsPct: number;
}

export interface ZipScannerEntryReport {
  fileName: string;
  compressionMethod: number;
  methodName: string;
  compressedSize: number;
  uncompressedSize: number;
  ratio: number;
  isNestedZip: boolean;
}

export interface ZipBombScanReport {
  validZip: boolean;
  entryCount: number;
  nestedZipCount: number;
  totalCompressedBytes: number;
  declaredUncompressedBytes: number;
  overallRatio: number;
  maxEntryRatio: number;
  riskLevel: 'safe' | 'moderate' | 'high';
  verdictTitle: string;
  verdictDetail: string;
  entries: ZipScannerEntryReport[];
}

// Standard CRC-32 lookup table for raw ZIP validation if needed
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Generates an educational/audit ZIP archive using low-memory repetitive deflate layers
 * with hard caps so mobile/browser RAM stays completely safe.
 */
export async function buildNestedZipBombArchive(
  options: NestedZipBombOptions,
  onProgress?: (pct: number) => void
): Promise<ZipBombBuildResult> {
  const mode = options.mode === 'single-payload' ? 'single-payload' : 'nested-fanout';
  const depth = mode === 'single-payload' ? 1 : Math.max(1, Math.min(4, Math.round(options.depth || 3)));
  const fanout = mode === 'single-payload' ? 1 : Math.max(2, Math.min(5, Math.round(options.fanout || 4)));
  const leafPayloadKb = Math.max(32, Math.min(8192, Math.round(options.leafPayloadKb || 1024)));
  const fillByte = typeof options.fillByte === 'number' ? options.fillByte & 0xff : 0x00;

  const leafByteCount = leafPayloadKb * 1024;
  // Allocate a single leaf buffer (capped cleanly <= 8MB; zero-filled buffers deflate ~1000:1)
  const leafBuf = new Uint8Array(leafByteCount);
  if (fillByte !== 0) {
    leafBuf.fill(fillByte);
  }

  onProgress?.(20);

  if (mode === 'single-payload') {
    const zip = new JSZip();
    zip.file('audit_zero_stream.bin', leafBuf, {
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    const zipBytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    onProgress?.(100);
    return {
      zipBytes,
      fileName: `fileworks_audit_single_${leafPayloadKb}kb.zip`,
      compressedBytes: zipBytes.byteLength,
      virtualUncompressedBytes: leafByteCount,
      expansionRatio: Math.round((leafByteCount / Math.max(1, zipBytes.byteLength)) * 10) / 10,
      totalInnerArchives: 0,
      totalLeafFiles: 1,
      depth: 1,
      fanout: 1,
    };
  }

  // Layer 0: leaf ZIP containing 1 highly compressible file
  const leafZip = new JSZip();
  leafZip.file('layer_leaf_payload.bin', leafBuf, {
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  let currentLayerBytes = await leafZip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  // Roll up fan-out tree layers without keeping expanded data in memory
  let actualDepth = 0;
  let cappedBySizeLimit = false;
  for (let d = 1; d <= depth; d++) {
    const parentZip = new JSZip();
    for (let f = 1; f <= fanout; f++) {
      parentZip.file(`l${d}_node_${f}.zip`, currentLayerBytes, {
        // Compress repeated inner zip layers again at outermost level or deflate cleanly
        compression: d === depth ? 'DEFLATE' : 'STORE',
        compressionOptions: { level: 9 },
      });
    }
    currentLayerBytes = await parentZip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    actualDepth = d;
    // Hard safety cap: abort further layering cleanly if compressed archive ever exceeded 3.5 MB
    if (currentLayerBytes.byteLength > 3.5 * 1024 * 1024) {
      cappedBySizeLimit = d < depth;
      break;
    }
    onProgress?.(20 + Math.round((d / depth) * 75));
  }

  const totalLeafFiles = Math.pow(fanout, actualDepth);
  // Count inner archives recursively (sum of fanout^1 .. fanout^actualDepth)
  let totalInnerArchives = 0;
  for (let d = 1; d <= actualDepth; d++) {
    totalInnerArchives += Math.pow(fanout, d);
  }
  const virtualUncompressedBytes = leafByteCount * totalLeafFiles;
  const expansionRatio =
    Math.round((virtualUncompressedBytes / Math.max(1, currentLayerBytes.byteLength)) * 10) / 10;

  onProgress?.(100);
  return {
    zipBytes: currentLayerBytes,
    fileName: `fileworks_nested_audit_d${actualDepth}_f${fanout}${cappedBySizeLimit ? '_capped' : ''}.zip`,
    compressedBytes: currentLayerBytes.byteLength,
    virtualUncompressedBytes,
    expansionRatio,
    totalInnerArchives,
    totalLeafFiles,
    depth: actualDepth,
    fanout,
  };
}

/**
 * Computes educational LZ77 match/literal tokens and canonical Huffman prefix codes on any input string.
 */
export function analyzeLz77AndHuffman(rawText: string): Lz77HuffmanAnalysis {
  const text = (rawText || 'ABRACADABRA_ABRACADABRA').slice(0, 2000);
  const windowSize = 256;
  const maxLookahead = 32;
  const minMatch = 3;

  const lz77Tokens: Lz77Token[] = [];
  let pos = 0;
  let lz77EstimatedBits = 0;

  while (pos < text.length) {
    const winStart = Math.max(0, pos - windowSize);
    let bestLen = 0;
    let bestDist = 0;

    const maxLen = Math.min(maxLookahead, text.length - pos);
    if (maxLen >= minMatch) {
      for (let len = maxLen; len >= minMatch; len--) {
        const candidate = text.slice(pos, pos + len);
        const searchWindow = text.slice(winStart, pos);
        const foundIdx = searchWindow.lastIndexOf(candidate);
        if (foundIdx !== -1) {
          bestLen = len;
          bestDist = pos - (winStart + foundIdx);
          break;
        }
      }
    }

    if (bestLen >= minMatch) {
      lz77Tokens.push({
        type: 'match',
        distance: bestDist,
        length: bestLen,
        matchedText: text.slice(pos, pos + bestLen),
      });
      lz77EstimatedBits += 16; // Backreference tuple ~(distance+length token)
      pos += bestLen;
    } else {
      lz77Tokens.push({
        type: 'literal',
        char: text[pos],
      });
      lz77EstimatedBits += 9; // Flag + literal byte
      pos += 1;
    }
  }

  // Canonical Huffman frequencies & prefix tree
  const freqMap = new Map<string, number>();
  for (const ch of text) {
    freqMap.set(ch, (freqMap.get(ch) || 0) + 1);
  }

  interface HNode {
    char?: string;
    freq: number;
    left?: HNode;
    right?: HNode;
  }

  const queue: HNode[] = Array.from(freqMap.entries()).map(([char, freq]) => ({ char, freq }));
  queue.sort((a, b) => a.freq - b.freq);

  let root: HNode | null = null;
  if (queue.length === 1) {
    root = { freq: queue[0].freq, left: queue[0] };
  } else if (queue.length > 1) {
    while (queue.length > 1) {
      const a = queue.shift()!;
      const b = queue.shift()!;
      queue.push({ freq: a.freq + b.freq, left: a, right: b });
      queue.sort((x, y) => x.freq - y.freq);
    }
    root = queue[0];
  }

  const codeMap = new Map<string, string>();
  const walk = (node: HNode | undefined, prefix: string) => {
    if (!node) return;
    if (node.char !== undefined) {
      codeMap.set(node.char, prefix || '0');
      return;
    }
    walk(node.left, prefix + '0');
    walk(node.right, prefix + '1');
  };
  if (root) walk(root, '');

  const huffmanTable: HuffmanCodeRow[] = Array.from(freqMap.entries())
    .map(([char, frequency]) => {
      const code = codeMap.get(char) || '0';
      return {
        char,
        frequency,
        code,
        bitLength: code.length,
      };
    })
    .sort((a, b) => b.frequency - a.frequency || a.bitLength - b.bitLength);

  let huffmanTotalBits = 0;
  let encodedBitStreamPreview = '';
  for (let i = 0; i < text.length; i++) {
    const code = codeMap.get(text[i]) || '0';
    huffmanTotalBits += code.length;
    if (encodedBitStreamPreview.length < 180) {
      encodedBitStreamPreview += code + ' ';
    }
  }

  const originalBits = text.length * 8;
  const lz77SavingsPct =
    originalBits > 0 ? Math.round(((originalBits - lz77EstimatedBits) / originalBits) * 1000) / 10 : 0;
  const huffmanSavingsPct =
    originalBits > 0 ? Math.round(((originalBits - huffmanTotalBits) / originalBits) * 1000) / 10 : 0;

  return {
    inputLength: text.length,
    lz77Tokens,
    lz77EstimatedBits,
    originalBits,
    huffmanTotalBits,
    huffmanTable,
    encodedBitStreamPreview: encodedBitStreamPreview.trim(),
    lz77SavingsPct,
    huffmanSavingsPct,
  };
}

function methodLabel(method: number): string {
  switch (method) {
    case 0:
      return 'STORE (0)';
    case 8:
      return 'DEFLATE (8)';
    case 9:
      return 'DEFLATE64 (9)';
    case 12:
      return 'BZIP2 (12)';
    case 14:
      return 'LZMA (14)';
    default:
      return `Method ${method}`;
  }
}

/**
 * Safely parses ZIP End-of-Central-Directory and Central Directory headers ONLY
 * without decompressing a single payload byte — safe against multi-gigabyte ZIP bombs.
 */
export function scanZipArchiveHeaders(zipBytes: Uint8Array): ZipBombScanReport {
  if (!zipBytes || zipBytes.byteLength < 22) {
    return {
      validZip: false,
      entryCount: 0,
      nestedZipCount: 0,
      totalCompressedBytes: zipBytes?.byteLength || 0,
      declaredUncompressedBytes: 0,
      overallRatio: 0,
      maxEntryRatio: 0,
      riskLevel: 'safe',
      verdictTitle: 'Invalid or Truncated Archive',
      verdictDetail: 'File is smaller than minimum 22-byte ZIP EOCD header.',
      entries: [],
    };
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate EOCD signature 0x06054b50 searching backward from end (max 65KB comment window)
  const minOffset = Math.max(0, zipBytes.byteLength - 65557);
  let eocdPos = -1;
  for (let i = zipBytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }

  if (eocdPos === -1) {
    return {
      validZip: false,
      entryCount: 0,
      nestedZipCount: 0,
      totalCompressedBytes: zipBytes.byteLength,
      declaredUncompressedBytes: 0,
      overallRatio: 0,
      maxEntryRatio: 0,
      riskLevel: 'safe',
      verdictTitle: 'Not a Standard ZIP Archive',
      verdictDetail: 'End-of-Central-Directory (PK 05 06) header signature not detected.',
      entries: [],
    };
  }

  const cdEntryCount = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const entries: ZipScannerEntryReport[] = [];
  let cursor = cdOffset;
  let declaredUncompressedBytes = 0;
  let totalPayloadCompressed = 0;
  let maxEntryRatio = 0;
  let nestedZipCount = 0;
  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (let idx = 0; idx < cdEntryCount && cursor + 46 <= eocdPos; idx++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const nameStart = cursor + 46;
    const nameEnd = Math.min(zipBytes.byteLength, nameStart + nameLen);
    const fileName = decoder.decode(zipBytes.subarray(nameStart, nameEnd));
    const isNestedZip = /\.zip$/i.test(fileName);
    if (isNestedZip) nestedZipCount++;

    const ratio = compSize > 0 ? Math.round((uncompSize / compSize) * 10) / 10 : uncompSize > 0 ? 9999 : 1;
    maxEntryRatio = Math.max(maxEntryRatio, ratio);
    declaredUncompressedBytes += uncompSize;
    totalPayloadCompressed += compSize;

    if (entries.length < 250) {
      entries.push({
        fileName,
        compressionMethod: method,
        methodName: methodLabel(method),
        compressedSize: compSize,
        uncompressedSize: uncompSize,
        ratio,
        isNestedZip,
      });
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  const overallRatio =
    Math.round((declaredUncompressedBytes / Math.max(1, zipBytes.byteLength)) * 10) / 10;

  let riskLevel: 'safe' | 'moderate' | 'high' = 'safe';
  let verdictTitle = 'Safe Compression Profile';
  let verdictDetail = `Normal central directory ratio (${overallRatio}:1). No nested archive fan-out anomaly detected.`;

  if (maxEntryRatio >= 100 || overallRatio >= 50 || (nestedZipCount >= 2 && overallRatio >= 8)) {
    riskLevel = 'high';
    verdictTitle = 'High-Risk Decompression Bomb Signature Detected';
    verdictDetail = `Header-only inspection flagged ${
      nestedZipCount > 0 ? `${nestedZipCount} nested .zip layer(s) and ` : ''
    }extreme expansion ratio (max entry ${maxEntryRatio}:1, overall ${overallRatio}:1) without extracting payload bytes.`;
  } else if (maxEntryRatio >= 20 || overallRatio >= 15 || nestedZipCount >= 1) {
    riskLevel = 'moderate';
    verdictTitle = 'Elevated Compression / Nested Archive Warning';
    verdictDetail = `Detected ${nestedZipCount} nested archive(s) and ${maxEntryRatio}:1 entry expansion ratio. Enforce strict decompression size limits.`;
  }

  return {
    validZip: true,
    entryCount: cdEntryCount,
    nestedZipCount,
    totalCompressedBytes: zipBytes.byteLength,
    declaredUncompressedBytes,
    overallRatio,
    maxEntryRatio,
    riskLevel,
    verdictTitle,
    verdictDetail,
    entries,
  };
}
