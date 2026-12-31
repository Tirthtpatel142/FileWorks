import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Download,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  analyzeLz77AndHuffman,
  buildNestedZipBombArchive,
  scanZipArchiveHeaders,
  ZipBombBuildResult,
  ZipBombScanReport,
} from '../utils/zipBombEngine';
import { saveBytesNativelyOrDownload } from '../utils/nativeAndroidBridge';

interface ZipBombCompressionToolProps {
  onNotify?: (msg: string) => void;
  isGuestMode?: boolean;
  onRequireLogin?: (actionLabel: string) => boolean;
  onCopySummary?: (summary: string) => void;
}

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export const ZipBombCompressionTool: React.FC<ZipBombCompressionToolProps> = memo(
  ({ onNotify, isGuestMode = false, onRequireLogin, onCopySummary }) => {
    const [activeTab, setActiveTab] = useState<'builder' | 'lz77' | 'scanner'>('builder');

    // Tab 1: Nested ZIP Bomb Builder state
    const [buildMode, setBuildMode] = useState<'nested-fanout' | 'single-payload'>('nested-fanout');
    const [depth, setDepth] = useState<number>(3);
    const [fanout, setFanout] = useState<number>(4);
    const [leafKb, setLeafKb] = useState<number>(1024);
    const [fillByte, setFillByte] = useState<number>(0x00);
    const [isBuilding, setIsBuilding] = useState<boolean>(false);
    const [buildProgress, setBuildProgress] = useState<number>(0);
    const [builtResult, setBuiltResult] = useState<ZipBombBuildResult | null>(null);

    // Tab 2: LZ77 & Huffman Visualizer state
    const [lzInput, setLzInput] = useState<string>('ABRACADABRA_ABRACADABRA_COMPRESSION_LAB_2026');
    const lzAnalysis = useMemo(() => analyzeLz77AndHuffman(lzInput), [lzInput]);

    // Tab 3: Zero-Extraction Central Directory Scanner state
    const [scanFileName, setScanFileName] = useState<string>('');
    const [scanReport, setScanReport] = useState<ZipBombScanReport | null>(null);

    const predictedLeafCount = buildMode === 'single-payload' ? 1 : Math.pow(fanout, depth);
    const predictedExpandedBytes = leafKb * 1024 * predictedLeafCount;

    const handleBuildArchive = useCallback(async () => {
      setIsBuilding(true);
      setBuildProgress(10);
      try {
        const res = await buildNestedZipBombArchive(
          {
            mode: buildMode,
            depth,
            fanout,
            leafPayloadKb: leafKb,
            fillByte,
          },
          (pct) => setBuildProgress(pct)
        );
        setBuiltResult(res);
        setScanFileName(res.fileName);
        setScanReport(scanZipArchiveHeaders(res.zipBytes));
        onNotify?.(
          `Built ${res.fileName} (${formatBytesHuman(res.compressedBytes)} → ${formatBytesHuman(
            res.virtualUncompressedBytes
          )} expanded)`
        );
      } catch (err: any) {
        onNotify?.(`Build failed: ${err?.message || 'Unknown error'}`);
      } finally {
        setIsBuilding(false);
      }
    }, [buildMode, depth, fanout, leafKb, fillByte, onNotify]);

    const handleDownloadZip = useCallback(() => {
      if (!builtResult) return;
      if (isGuestMode && onRequireLogin && !onRequireLogin('download compression test archive')) {
        return;
      }
      void saveBytesNativelyOrDownload(
        builtResult.fileName,
        'application/zip',
        builtResult.zipBytes
      ).then((outcome) => {
        if (outcome.ok && outcome.mode === 'android-downloads' && outcome.savedLocation) {
          onNotify?.(`Saved ${builtResult.fileName} to ${outcome.savedLocation}`);
        } else {
          onNotify?.(`Downloaded ${builtResult.fileName}`);
        }
      });
    }, [builtResult, isGuestMode, onRequireLogin, onNotify]);

    const handleScanUploadedZip = useCallback(
      async (file: File) => {
        const buf = new Uint8Array(await file.arrayBuffer());
        const report = scanZipArchiveHeaders(buf);
        setScanFileName(file.name);
        setScanReport(report);
        onNotify?.(`Scanned ${file.name}: ${report.verdictTitle}`);
      },
      [onNotify]
    );

    return (
      <div className="space-y-4">
        {/* Educational & Audit Disclaimer Strip */}
        <div className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold">Security Audit &amp; Compression Educational Lab:</span>{' '}
            Archives use bounded zero-byte DEFLATE streaming so generation stays lightweight in RAM, and the Scanner parses Central Directory headers only without extracting payloads.
          </div>
        </div>

        {/* 3-Tab Switcher */}
        <div className="flex flex-wrap gap-1.5 p-1.5 glass-well rounded-2xl">
          {[
            { id: 'builder' as const, label: '1. Nested ZIP Builder', icon: Archive },
            { id: 'lz77' as const, label: '2. LZ77 & Huffman Codec', icon: Layers },
            { id: 'scanner' as const, label: '3. Safe Bomb Scanner', icon: ShieldAlert },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 min-w-[140px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                  active
                    ? 'liquid-glass-pill-emerald font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: NESTED ZIP BOMB BUILDER */}
        {activeTab === 'builder' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 glass-card rounded-2xl space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Archive Layer Architecture
                </h3>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMode('nested-fanout');
                      setDepth(3);
                      setFanout(4);
                      setLeafKb(512);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Demo 3×4 (32 MB)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMode('nested-fanout');
                      setDepth(4);
                      setFanout(5);
                      setLeafKb(2048);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Fan-Out (1.25 GB)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'nested-fanout' as const, label: 'Nested Tree Fan-Out (42.zip style)' },
                  { id: 'single-payload' as const, label: 'Single High-Ratio Stream' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setBuildMode(m.id)}
                    className={`p-2.5 rounded-xl text-left text-xs font-semibold border transition-colors ${
                      buildMode === m.id
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {buildMode === 'nested-fanout' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Nesting Depth ({depth} layers)
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      value={depth}
                      onChange={(e) => setDepth(Number(e.target.value))}
                      className="w-full accent-emerald-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Branch Fan-Out ({fanout} copies/layer)
                    </label>
                    <input
                      type="range"
                      min={2}
                      max={5}
                      value={fanout}
                      onChange={(e) => setFanout(Number(e.target.value))}
                      className="w-full accent-emerald-600"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Leaf Payload Size ({formatBytesHuman(leafKb * 1024)})
                </label>
                <input
                  type="range"
                  min={64}
                  max={8192}
                  step={64}
                  value={leafKb}
                  onChange={(e) => setLeafKb(Number(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Repetitive Pattern Fill Byte
                </label>
                <div className="flex gap-2">
                  {[
                    { byte: 0x00, label: '0x00 Null Bytes (Max DEFLATE)' },
                    { byte: 0x41, label: '0x41 ASCII "A" Stream' },
                  ].map((opt) => (
                    <button
                      key={opt.byte}
                      type="button"
                      onClick={() => setFillByte(opt.byte)}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-mono border ${
                        fillByte === opt.byte
                          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 font-bold'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleBuildArchive}
                disabled={isBuilding}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white btn-accent-emerald flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                <span>{isBuilding ? `Streaming Deflate... ${buildProgress}%` : 'Generate Audit ZIP Archive'}</span>
              </button>
            </div>

            <div className="p-5 glass-card rounded-2xl space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Projected &amp; Built Telemetry
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl glass-well">
                  <div className="text-[11px] text-slate-500">Projected Expanded Size</div>
                  <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                    {formatBytesHuman(predictedExpandedBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-xl glass-well">
                  <div className="text-[11px] text-slate-500">Recursive Leaf Files</div>
                  <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                    {predictedLeafCount.toLocaleString()}
                  </div>
                </div>
              </div>

              {builtResult ? (
                <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-emerald-900 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      {builtResult.fileName}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {buildMode === 'nested-fanout' && builtResult.depth < depth && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                          Capped at {builtResult.depth}L (&lt;=3.5 MB)
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono">
                        {builtResult.expansionRatio.toLocaleString()}:1 ratio
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                    <div>
                      <div className="text-slate-500">ZIP Size</div>
                      <div className="font-bold">{formatBytesHuman(builtResult.compressedBytes)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Expanded Total</div>
                      <div className="font-bold">{formatBytesHuman(builtResult.virtualUncompressedBytes)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Inner ZIPs ({builtResult.depth}L)</div>
                      <div className="font-bold">{builtResult.totalInnerArchives.toLocaleString()}</div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadZip}
                      className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .zip</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('scanner')}
                      className="px-3 py-2 rounded-lg border border-emerald-400/50 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
                    >
                      Inspect Headers →
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                  Configure nesting depth, fan-out, and payload size on the left, then click Generate Audit ZIP Archive.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: LZ77 + HUFFMAN INTERACTIVE VISUALIZER */}
        {activeTab === 'lz77' && (
          <div className="space-y-4">
            <div className="p-4 glass-card rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-900 dark:text-white">
                  Sample Text Stream (Live DEFLATE LZ77 + Huffman Coding)
                </label>
                {onCopySummary && (
                  <button
                    type="button"
                    onClick={() => onCopySummary(lzAnalysis.encodedBitStreamPreview)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy Huffman Bits
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={lzInput}
                onChange={(e) => setLzInput(e.target.value)}
                className="w-full p-3 rounded-xl glass-well font-mono text-xs border border-slate-200 dark:border-slate-800"
                placeholder="Type repetitive text to watch LZ77 sliding-window backreferences & Huffman tree codes update live..."
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                <div className="p-2.5 rounded-xl glass-well">
                  <div className="text-[10px] text-slate-500">Original (8-bit)</div>
                  <div className="font-bold">{lzAnalysis.originalBits} bits</div>
                </div>
                <div className="p-2.5 rounded-xl glass-well">
                  <div className="text-[10px] text-slate-500">LZ77 Stream</div>
                  <div className="font-bold text-blue-600 dark:text-blue-400">
                    {lzAnalysis.lz77EstimatedBits} bits ({lzAnalysis.lz77SavingsPct}%)
                  </div>
                </div>
                <div className="p-2.5 rounded-xl glass-well">
                  <div className="text-[10px] text-slate-500">Huffman Entropy</div>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">
                    {lzAnalysis.huffmanTotalBits} bits ({lzAnalysis.huffmanSavingsPct}%)
                  </div>
                </div>
                <div className="p-2.5 rounded-xl glass-well">
                  <div className="text-[10px] text-slate-500">LZ77 Matches</div>
                  <div className="font-bold">
                    {lzAnalysis.lz77Tokens.filter((t) => t.type === 'match').length} backrefs
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-4 glass-card rounded-2xl space-y-2.5">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  LZ77 Sliding Window Tokens (Literals vs Backreferences)
                </h4>
                <div className="flex flex-wrap gap-1.5 max-h-[240px] overflow-y-auto p-2 rounded-xl glass-well">
                  {lzAnalysis.lz77Tokens.slice(0, 120).map((tok, i) =>
                    tok.type === 'match' ? (
                      <span
                        key={i}
                        title={`Matched "${tok.matchedText}"`}
                        className="px-2 py-0.5 rounded-md bg-blue-600/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 font-mono text-[11px] font-bold"
                      >
                        ⟨d:{tok.distance}, l:{tok.length}⟩
                      </span>
                    ) : (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                      >
                        {tok.char === ' ' ? '␣' : tok.char}
                      </span>
                    )
                  )}
                </div>
              </div>

              <div className="p-4 glass-card rounded-2xl space-y-2.5">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  Huffman Variable-Length Prefix Codebook
                </h4>
                <div className="max-h-[240px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-[11px] font-mono">
                    <thead className="bg-slate-100 dark:bg-slate-900 sticky top-0">
                      <tr>
                        <th className="p-2 text-left">Symbol</th>
                        <th className="p-2 text-right">Freq</th>
                        <th className="p-2 text-left">Prefix Bits</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {lzAnalysis.huffmanTable.map((row, idx) => (
                        <tr key={idx}>
                          <td className="p-1.5 font-bold">{row.char === ' ' ? 'SPACE' : row.char}</td>
                          <td className="p-1.5 text-right">{row.frequency}</td>
                          <td className="p-1.5 text-emerald-600 dark:text-emerald-400">{row.code}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: ZERO-EXTRACTION CENTRAL DIRECTORY SCANNER */}
        {activeTab === 'scanner' && (
          <div className="space-y-4">
            <div className="p-4 glass-card rounded-2xl flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Header-Only ZIP Bomb Inspector
                </h3>
                <p className="text-[11px] text-slate-500">
                  Inspects PK 05/06 EOCD &amp; Central Directory entries strictly without allocating or decompressing payload bytes.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {builtResult && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanFileName(builtResult.fileName);
                      setScanReport(scanZipArchiveHeaders(builtResult.zipBytes));
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold"
                  >
                    Scan Generated Archive
                  </button>
                )}
                <label className="px-3 py-1.5 rounded-xl btn-accent-emerald text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload .zip to Scan</span>
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleScanUploadedZip(f);
                    }}
                  />
                </label>
              </div>
            </div>

            {scanReport ? (
              <div className="space-y-3">
                <div
                  className={`p-4 rounded-2xl border flex items-start gap-3 ${
                    scanReport.riskLevel === 'high'
                      ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                      : scanReport.riskLevel === 'moderate'
                      ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      : 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  {scanReport.riskLevel === 'safe' ? (
                    <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
                  )}
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-sm">
                      {scanFileName ? `${scanFileName}: ` : ''}
                      {scanReport.verdictTitle}
                    </div>
                    <p>{scanReport.verdictDetail}</p>
                    <div className="flex flex-wrap gap-3 pt-1 font-mono text-[11px] opacity-90">
                      <span>Entries: {scanReport.entryCount}</span>
                      <span>Nested ZIPs: {scanReport.nestedZipCount}</span>
                      <span>Compressed: {formatBytesHuman(scanReport.totalCompressedBytes)}</span>
                      <span>Declared Uncompressed: {formatBytesHuman(scanReport.declaredUncompressedBytes)}</span>
                      <span>Overall Ratio: {scanReport.overallRatio}:1</span>
                    </div>
                  </div>
                </div>

                {scanReport.entries.length > 0 && (
                  <div className="glass-card rounded-2xl overflow-hidden max-h-[280px] overflow-y-auto">
                    <table className="w-full text-[11px] font-mono">
                      <thead className="bg-slate-100 dark:bg-slate-900 sticky top-0">
                        <tr>
                          <th className="p-2 text-left">Central Directory Entry</th>
                          <th className="p-2 text-left">Method</th>
                          <th className="p-2 text-right">Compressed</th>
                          <th className="p-2 text-right">Declared Size</th>
                          <th className="p-2 text-right">Ratio</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {scanReport.entries.map((ent, idx) => (
                          <tr key={idx}>
                            <td className="p-2 truncate max-w-[200px]">
                              {ent.isNestedZip ? '📦 ' : ''}
                              {ent.fileName}
                            </td>
                            <td className="p-2">{ent.methodName}</td>
                            <td className="p-2 text-right">{formatBytesHuman(ent.compressedSize)}</td>
                            <td className="p-2 text-right">{formatBytesHuman(ent.uncompressedSize)}</td>
                            <td className="p-2 text-right font-bold">{ent.ratio}:1</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                Upload any .zip file or build a test archive in Tab 1 to run safe Central Directory bomb inspection.
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
