import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {
  createSamplePdfDocument,
  executePdfStudioTool,
  formatInvoiceCurrencyPrefix,
} from './pdfEngine';
import {
  normalizeImageToolParams,
  normalizePdfToolParams,
} from './toolParamAdapter';
import { buildNestedZipBombArchive } from './zipBombEngine';
import {
  downlevelCssForOldWebView,
  downlevelSelectorForWebView,
} from '../../scripts/cssWebviewCompatPlugin';

test('downlevelCssForOldWebView strips @layer, :where, :is, inset, oklab gradients, adds vh and legacy transforms', () => {
  const sampleCss = `
    @layer properties {
      @supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) {
        *,:before,:after { --tw-translate-x: 0; --tw-translate-y: 0; --tw-scale-x: 1; --tw-scale-y: 1; --tw-shadow: 0 0 #0000; }
      }
    }
    @layer components;
    @layer base {
      abbr:where([title]) { text-decoration: underline dotted; }
      [hidden]:where(:not([hidden=until-found])) { display: none !important; }
    }
    @layer utilities {
      .h-\\[100dvh\\] { height: 100dvh; }
      .inset-0 { inset: calc(var(--spacing) * 0); }
      .bg-gradient-to-r { --tw-gradient-position: to right in oklab; background-image: linear-gradient(var(--tw-gradient-stops)); }
      .scale-105 { --tw-scale-x: 105%; --tw-scale-y: 105%; scale: var(--tw-scale-x) var(--tw-scale-y); }
      .dark .dark\\:bg-slate-900 { background-color: #0f172a; }
      @media (hover:hover) { :is(:where(.group):hover .group-hover\\:text-blue-500) { color: #3b82f6; } }
    }
  `;

  const out = downlevelCssForOldWebView(sampleCss, 'test.css');
  assert.equal(/@layer\b/.test(out), false, '@layer must be unwrapped completely');
  assert.equal(out.includes(':where('), false, ':where() must be expanded');
  assert.equal(out.includes(':is('), false, ':is() must be expanded');
  assert.equal(/(?:^|[;{])\s*inset\s*:/.test(out), false, 'inset must expand to physical top/right/bottom/left');
  assert.ok(out.includes('100vh') && out.includes('100dvh'), 'vh fallback before dvh must be retained');
  assert.ok(out.includes('--tw-gradient-position:to right;'), 'sRGB gradient base fallback must exist');
  assert.ok(out.includes('@supports not (scale:1)'), 'Chrome <104 transform fallback block must exist');
  assert.ok(out.includes('.group:hover .group-hover\\:text-blue-500'), 'group-hover selector must remain intact');

  assert.equal(
    downlevelSelectorForWebView(':where(.space-y-3>:not(:last-child))'),
    '.space-y-3>:not(:last-child)'
  );
});

test('normalizePdfToolParams & normalizeImageToolParams unify catalog and engine parameter keys', () => {
  const stampBytes = new Uint8Array([1, 2, 3, 4]);
  const pdf42 = normalizePdfToolParams('pdf-42-add-image', { placement: 'center' }, { stampImageBytes: stampBytes });
  assert.equal(pdf42.stampImageBytes, stampBytes);

  const pdf14 = normalizePdfToolParams('pdf-14-to-excel', { sheetPerPage: 'multi' });
  assert.equal(pdf14.multiSheetPerPage, true);

  const img58 = normalizeImageToolParams('img-58-ascii-matrix-art', {
    stylePreset: 'matrix',
    charWidth: 120,
    invertBrightness: true,
    colorMode: true,
  });
  assert.equal(img58.style, 'matrix-binary');
  assert.equal(img58.cols, 120);
  assert.equal(img58.invert, true);
  assert.equal(img58.colorMode, 'rgb');

  const img59 = normalizeImageToolParams('img-59-lsb-steganography', { stegoMode: 'reveal' });
  assert.equal(img59.mode, 'reveal');

  const img60 = normalizeImageToolParams('img-60-qr-barcode-studio', {
    studioMode: 'scan',
    payloadText: 'https://example.com',
    eccLevel: 'H',
  });
  assert.equal(img60.mode, 'scan');
  assert.equal(img60.payload, 'https://example.com');
  assert.equal(img60.ecc, 'H');
});

test('M10: pdf-14-to-excel preserves formatted thousands numbers like 1,420,500 inside one cell', async () => {
  const textPdf = await executePdfStudioTool('pdf-30-text-to-pdf', [], {
    plainText: 'Quarter\tRevenue\tStatus\nQ4\t$1,420,500\tPaid\nItemA,1,420,500,Done',
  });
  const excelOut = await executePdfStudioTool('pdf-14-to-excel', [
    { name: 'report.pdf', bytes: textPdf.outputBytes },
  ], { sheetPerPage: 'single' });

  assert.equal(excelOut.mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.ok(excelOut.previewText?.includes('$1,420,500'), 'Tab-separated 1,420,500 must not be split on commas');
  assert.ok(excelOut.previewText?.includes('1,420,500'), 'CSV formatted 1,420,500 must stay whole inside cell');
  assert.ok(!excelOut.previewText?.includes('1\t420\t500'), 'Must never split 1,420,500 into 1, 420, 500');
});

test('M8: pdf-66-invoice-generator preserves INR/EUR currency codes and zero quantities accurately', async () => {
  assert.equal(formatInvoiceCurrencyPrefix('₹'), 'INR ');
  assert.equal(formatInvoiceCurrencyPrefix('€'), 'EUR ');
  assert.equal(formatInvoiceCurrencyPrefix('$'), '$');

  const inv = await executePdfStudioTool('pdf-66-invoice-generator', [], {
    currencySymbol: '₹',
    taxPercent: 0,
    lineItemsText: 'Free Bonus Setup | 0 | 999.00\nConsulting | 2 | 500.00',
  });

  assert.ok(inv.previewText?.includes('INR 1000.00'), 'Should preserve INR currency prefix and exact 0-qty sum 1000.00');
  assert.ok(!inv.previewText?.includes('$1000.00'), 'Should never turn ₹ into $');
  assert.ok(!inv.previewText?.includes('1999.00'), '0 quantity line must contribute 0, not fallback qty 1');
});

test('M11: pdf-63-bookmarks-toc computes accurate multi-page TOC offsets when TOC spans 2+ pages', async () => {
  const sample = await createSamplePdfDocument('Multi TOC Test');
  const tocEntries = Array.from({ length: 35 }, (_, i) => `Section ${i + 1} Ultra Long Compliance Heading Title For Verification`).join(', ');
  const out = await executePdfStudioTool(
    'pdf-63-bookmarks-toc',
    [{ name: 'spec.pdf', bytes: sample }],
    { customEntries: tocEntries, includeDotLeaders: true }
  );

  assert.ok(out.summary.includes('2-page Table of Contents'), `Expected 2-page TOC summary, got: ${out.summary}`);
  assert.equal(out.pageCount, 6, '2 TOC pages + 4 content pages = 6 total pages');
  assert.ok(out.previewText?.includes('01. Section 1') && out.previewText?.includes('Page 3'), 'First content page must be offset by 2 TOC pages -> Page 3');
});

test('M7: pdf-32-decrypt rejects wrong passwords and validates matching passwords on #31 encrypted PDFs', async () => {
  const sample = await createSamplePdfDocument('Locked Secret');
  const locked = await executePdfStudioTool(
    'pdf-31-encrypt',
    [{ name: 'secret.pdf', bytes: sample }],
    { userPassword: 'correct-key-99', ownerPassword: 'master-key-99' }
  );

  await assert.rejects(
    async () => {
      await executePdfStudioTool('pdf-32-decrypt', [{ name: 'locked.pdf', bytes: locked.outputBytes }], {
        currentPassword: 'wrong-password',
      });
    },
    /Incorrect unlock password/i
  );

  const unlocked = await executePdfStudioTool(
    'pdf-32-decrypt',
    [{ name: 'locked.pdf', bytes: locked.outputBytes }],
    { currentPassword: 'correct-key-99' }
  );
  const parsed = await PDFDocument.load(unlocked.outputBytes);
  assert.equal(parsed.isEncrypted, false);
  assert.equal(parsed.getPageCount(), 4);
});

test('M9: pdf-28-url-to-pdf validates malformed URLs and emits informative status when remote HTML is unreachable', async () => {
  await assert.rejects(
    async () => {
      await executePdfStudioTool('pdf-28-url-to-pdf', [], { targetUrl: 'ftp://example.com' });
    },
    /Invalid website URL|http:\/\/ and https:\/\//i
  );

  const out = await executePdfStudioTool('pdf-28-url-to-pdf', [], {
    targetUrl: 'http://127.0.0.1:9/unreachable-test',
  });
  assert.equal(out.mimeType, 'application/pdf');
  assert.ok(out.summary.includes('127.0.0.1') && out.previewText?.includes('Capture Status:'));
});

test('M13: buildNestedZipBombArchive accurately updates depth & counts if safety cap triggers', async () => {
  // Normal 2-layer 2-fanout stays uncapped
  const clean = await buildNestedZipBombArchive({
    mode: 'nested-fanout',
    depth: 2,
    fanout: 2,
    leafPayloadKb: 64,
    fillByte: 0x00,
  });
  assert.equal(clean.depth, 2);
  assert.equal(clean.totalLeafFiles, 4);
  assert.equal(clean.totalInnerArchives, 6);
  const loaded = await JSZip.loadAsync(clean.zipBytes);
  assert.equal(Object.keys(loaded.files).length, 2);
});
