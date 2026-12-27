import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLz77AndHuffman,
  buildNestedZipBombArchive,
  computeCrc32,
  scanZipArchiveHeaders,
} from './zipBombEngine';

test('computeCrc32 matches standard IEEE 802.3 CRC-32 test vector for 123456789', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(computeCrc32(bytes), 0xcbf43926);
});

test('buildNestedZipBombArchive generates valid PK archive and scanZipArchiveHeaders detects high-ratio layers without extraction', async () => {
  const built = await buildNestedZipBombArchive({
    mode: 'nested-fanout',
    depth: 3,
    fanout: 3,
    leafPayloadKb: 256,
    fillByte: 0x00,
  });

  assert.equal(built.zipBytes[0], 0x50); // 'P'
  assert.equal(built.zipBytes[1], 0x4b); // 'K'
  assert.ok(built.compressedBytes > 200);
  assert.ok(built.compressedBytes < 1024 * 1024, 'Archive size stays safely bounded in RAM');
  assert.equal(built.totalLeafFiles, 27);
  assert.ok(built.expansionRatio > 50, `Expected high expansion ratio, got ${built.expansionRatio}`);

  const scan = scanZipArchiveHeaders(built.zipBytes);
  assert.equal(scan.validZip, true);
  assert.equal(scan.entryCount, 3);
  assert.equal(scan.nestedZipCount, 3);
  assert.ok(scan.declaredUncompressedBytes > scan.totalCompressedBytes);
  assert.equal(scan.riskLevel, 'high');
});

test('scanZipArchiveHeaders detects high-risk single-stream expansion bombs safely via headers', async () => {
  const singleBomb = await buildNestedZipBombArchive({
    mode: 'single-payload',
    depth: 1,
    fanout: 1,
    leafPayloadKb: 1024,
    fillByte: 0x00,
  });
  const scan = scanZipArchiveHeaders(singleBomb.zipBytes);
  assert.equal(scan.validZip, true);
  assert.equal(scan.entryCount, 1);
  assert.ok(scan.maxEntryRatio >= 500, `Expected single zero-stream ratio >= 500:1, got ${scan.maxEntryRatio}`);
  assert.equal(scan.riskLevel, 'high');
});

test('analyzeLz77AndHuffman finds LZ77 backreferences and optimal variable-length Huffman codes', () => {
  const res = analyzeLz77AndHuffman('ABRACADABRA_ABRACADABRA');
  assert.ok(res.lz77Tokens.some((t) => t.type === 'match' && (t.length || 0) >= 3));
  assert.ok(res.huffmanTotalBits < res.originalBits);
  assert.ok(res.huffmanTable.length > 0);
  const aCode = res.huffmanTable.find((r) => r.char === 'A');
  const dCode = res.huffmanTable.find((r) => r.char === 'D');
  assert.ok(aCode && dCode && aCode.bitLength <= dCode.bitLength);
});
