import React, { useState, useEffect, useRef, useMemo, memo, useCallback, Suspense } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import {
  FileText,
  Image as ImageIcon,
  Layers,
  Activity,
  Search,
  Upload,
  Download,
  Sun,
  Moon,
  Sparkles,
  CheckCircle2,
  ArrowUpRight,
  FolderOpen,
  Sliders,
  Grid,
  Eye,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  X,
  Menu,
  Maximize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ExternalLink,
  Shield,
  Send,
  Calculator,
  Star,
  LogOut,
  Keyboard,
  Archive,
  BookmarkCheck,
  Copy,
  Bell,
  BellOff,
  Settings,
  ChevronLeft,
  ChevronRight,
  Share2,
  ShieldAlert,
  Minimize2,
  Zap,
  Eraser,
  SlidersHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Undo2,
  Redo2,
  NotebookPen,
  Monitor,
  RefreshCw,
  Smartphone,
  Columns2,
  RotateCw,
  FlipHorizontal,
  Crop,
  Check,
  ChevronDown,
  GripVertical,
  Lock,
  EyeOff,
  Clock,
} from 'lucide-react';
import {
  FileWorksLogo,
  AnimatedCircularIcon,
  AnimatedSelfDrawCheckmark,
  MorphActionButton,
  LiquidSwitchPill,
  LiquidOptionPillGroup,
  LiquidThemeBubbleSwitch,
  LiquidGlassDock,
  type LiquidGlassDockTab,
  SettingsDrawer,
  LogoRadialRevealOverlay,
  UserAvatarBadge,
  AnimatedProcessingMeter,
  StageSkeletonLoader,
} from './components/AnimatedMotion';
import {
  PDF_CATEGORIES,
  IMAGE_CATEGORIES,
  EXTRA_CATEGORIES,
  PDF_TOOLS,
  IMAGE_TOOLS,
  EXTRA_TOOLS,
  ALL_312_FILTER_PRESETS,
  ENCRYPTION_104_PROFILES,
  StudioTool,
  isMultiFileToolId,
} from './data/toolsCatalog';
import {
  executePdfStudioTool,
  extractTextFromPdfBytes,
  extractPagesTextFromPdfBytes,
  extractTextFromAnyFile,
  PdfExecutionResult,
  IndividualOutputFile,
  PdfVisualSheetMeta,
  buildPdfVisualMeta,
  formatInvoiceCurrencyPrefix,
  InputFilePayload,
} from './utils/pdfEngine';
import {
  executeImageStudioTool,
  ImageExecutionResult,
  AdditionalImageInput,
  uint8ArrayToDataUrl,
} from './utils/imageWorkerEngine';
import { CommandSearchModal, type CommandPaletteAction } from './components/CommandSearchModal';
import { ExtraToolsWorkbench } from './components/ExtraToolsWorkbench';
import {
  PdfjsCanvasViewer,
  PdfPageCardThumbnail,
  PdfjsVisualSheetsViewer,
  type PdfDrawStroke,
} from './components/PdfjsCanvasViewer';
import { LiveImageInteractiveStage } from './components/LiveImageInteractiveStage';
import type {
  AuditLogEntry,
  ImportedHistoryItem,
  CompletedOutputHistoryItem,
  PipelineStepInstance,
  PipelineInputFile,
} from './components/PipelinesAndSystemView';
import { lazyWithRetry } from './utils/resilientLazy';
import { computePdfFingerprint } from './utils/pdfPreviewCache';
import { resolveInitialTabRoute, persistTabSessionRoute } from './utils/tabSessionRouting';
import { getGuestProtectedImageProps } from './utils/guestGuard';
import { normalizePdfToolParams } from './utils/toolParamAdapter';

const ImageDataArtCodesWorkbench = lazyWithRetry(() =>
  import('./components/ImageDataArtCodesWorkbench').then((m) => ({
    default: m.ImageDataArtCodesWorkbench,
  }))
);
const PipelinesBuilderView = lazyWithRetry(() =>
  import('./components/PipelinesAndSystemView').then((m) => ({ default: m.PipelinesBuilderView }))
);
const SystemAndLogsView = lazyWithRetry(() =>
  import('./components/PipelinesAndSystemView').then((m) => ({ default: m.SystemAndLogsView }))
);
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AuthModal } from './components/AuthModal';
import { OnboardingFlow } from './components/OnboardingFlow';
import {
  loadUserPreferences,
  saveUserPreferences,
  loadUserWorkspaceSnapshot,
  saveUserWorkspaceSnapshot,
  SavedPipelinePreset,
  SavedNamedToolPreset,
  OutputFilenameRule,
  CalcHistoryEntry,
} from './utils/userStorage';
import { StudioErrorBoundary } from './components/StudioErrorBoundary';
import {
  getNotificationPermissionState,
  requestCompletionNotificationPermission,
  sendCompletionNotification,
  copyTextToClipboard,
} from './utils/browserCapabilities';
import {
  usePwaInstall,
  ThemeMode,
  resolveLatestAndroidApkRelease,
  ApkReleaseResolution,
  formatExecutionBadge,
} from './utils/platformRuntime';
import {
  triggerNativeHaptic,
  syncNativeSystemBars,
  saveBytesNativelyOrDownload,
  shareFileNativelyOrWeb,
} from './utils/nativeAndroidBridge';
import {
  analyzeDroppedFilesForRecommendations,
  runPreFlightAudit,
  applyOutputFilenameRule,
  buildWorkspaceRecipeJson,
  parseWorkspaceRecipeJson,
  SmartDropAnalysisResult,
  PreFlightAuditReport,
} from './utils/smartWorkspaceTools';
import {
  SmartDropDetectModal,
  PreFlightAuditorModal,
  CustomPresetsAndNamingBar,
  InteractiveBeforeAfterCanvas,
  ApkDownloadFallbackModal,
  SmartFileInspectorCard,
  UnifiedToolCatalogGrid,
  LiveImageHistogramDiffCard,
  StudioScratchpadDrawer,
} from './components/WorkspaceNewFeatures';

type ActiveSection = 'pdf' | 'image' | 'extra' | 'pipelines' | 'system';

export interface WorkspaceFileItem {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  sizeBytes: number;
  pdfBytes?: Uint8Array;
  rawBytes?: Uint8Array;
  text?: string;
  imageDataUrl?: string;
  canRenderAsImg?: boolean;
  pageCount?: number;
  dimensions?: string;
}

interface PdfPageVisualInfo {
  pageNumber: number;
  width: number;
  height: number;
  rotationDeg: number;
  text: string;
}

interface PdfViewerModalState {
  fileName: string;
  bytes: Uint8Array;
  blobUrl: string | null;
  pages: PdfPageVisualInfo[];
  sizeBytes: number;
  visualMeta?: PdfVisualSheetMeta;
}

interface AssetPreviewModalState {
  title: string;
  subtitle: string;
  mimeType: string;
  fileName: string;
  bytes: Uint8Array;
  imageDataUrl?: string;
  previewText?: string;
}

const DIRECT_INPUT_PDF_TOOL_IDS = new Set([
  'pdf-27-html-to-pdf',
  'pdf-28-url-to-pdf',
  'pdf-29-markdown-to-pdf',
  'pdf-30-text-to-pdf',
  'pdf-66-invoice-generator',
]);

const STANDALONE_IMAGE_TOOL_IDS = new Set([
  'img-37-qr-generator',
  'img-41-gradient-maker',
]);

export const BEFORE_AFTER_COMPARE_TOOL_IDS = new Set([
  // Smart AI Enhancement & Restoration (#20–#27)
  'img-20-ai-bg-remove',
  'img-21-manual-bg-eraser',
  'img-22-spot-heal',
  'img-23-upscaler',
  'img-24-denoise',
  'img-25-colorizer',
  'img-26-docshadow',
  'img-27-dehaze',
  // Dedicated Compare Tool (#42)
  'img-42-compare-slider',
  // Filters & Effects (#45–#49, #52)
  'img-45-blur-tools',
  'img-46-pixelation',
  'img-47-artistic',
  'img-48-color-correction',
  'img-49-glitch-distortion',
  'img-52-duotone-studio',
]);

const TOTAL_TOOLS_COUNT = PDF_TOOLS.length + IMAGE_TOOLS.length + EXTRA_TOOLS.length;

function isRenderableImageUrl(url?: string | null): boolean {
  if (!url) return false;
  return url.startsWith('data:image/') || url.startsWith('blob:');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return new Uint8Array();
  const base64 = parts[1] || '';
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function probeImageDimensions(
  dataUrl: string,
  fileName: string
): Promise<{ dimensions: string; canRenderAsImg: boolean; width?: number; height?: number }> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.enc')) {
    return { dimensions: 'Encrypted Container (.enc)', canRenderAsImg: false };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({
          dimensions: `${img.naturalWidth} × ${img.naturalHeight} px`,
          canRenderAsImg: true,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      } else {
        resolve({ dimensions: 'Raster Image File', canRenderAsImg: false });
      }
    };
    img.onerror = () => {
      const extLabel = lower.split('.').pop()?.toUpperCase() || 'RAW';
      resolve({
        dimensions: `${extLabel} Raster Container`,
        canRenderAsImg: false,
      });
    };
    img.src = dataUrl;
  });
}

const COMBINER_TOOL_IDS = new Set([
  'pdf-1-merge',
  'pdf-52-compare',
  'pdf-54-overlay',
  'img-18-to-pdf',
  'img-33-collage',
  'img-34-stitching',
  'img-35-stacking',
  'img-42-compare-slider',
]);

const MULTI_OUTPUT_TOOL_IDS = new Set([
  'pdf-2-split',
  'pdf-16-to-image',
  'pdf-48-extract-images',
  'img-2-batch-resize',
  'img-4-batch-crop',
  'img-8-cut-out-split',
  'img-19-gif-to-images',
  'img-51-social-kit-zip',
]);

const LIVE_DEBOUNCED_IMAGE_PREVIEW_IDS = new Set([
  'img-20-ai-bg-remove',
  'img-23-upscaler',
  'img-24-denoise',
  'img-25-colorizer',
  'img-26-docshadow',
  'img-27-dehaze',
  'img-40-palette-gen',
  'img-43-screenshot-frame',
  'img-46-pixelation',
  'img-47-artistic',
  'img-49-glitch-distortion',
  'img-52-duotone-studio',
  'img-53-histogram-analyzer',
  'img-55-tile-pattern',
]);

function getAcceptForTool(tool: StudioTool): string {
  if (tool.id === 'img-19-gif-to-images') return '.gif,image/gif';
  if (tool.id === 'img-30-encryption') {
    return '.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg,.tiff,.tif,.heif,.avif,.jxl,.ico,.enc,image/*';
  }
  if (tool.studio === 'image') {
    return 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg,.tiff,.tif,.heif,.avif,.jxl,.ico';
  }
  if (tool.id === 'pdf-26-image-to-pdf') return 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg';
  if (tool.id === 'pdf-27-html-to-pdf') return '.html,.htm,.txt,.pdf';
  if (tool.id === 'pdf-29-markdown-to-pdf') return '.md,.markdown,.txt,.pdf';
  if (tool.id === 'pdf-23-word-to-pdf') return '.doc,.docx,.txt,.rtf,.pdf';
  if (tool.id === 'pdf-24-excel-to-pdf') return '.xls,.xlsx,.csv,.txt,.pdf';
  if (tool.id === 'pdf-25-ppt-to-pdf') return '.ppt,.pptx,.txt,.pdf';
  if (tool.id === 'pdf-30-text-to-pdf') return '.txt,.log,.csv,.md,.json,.pdf';
  return '.pdf,application/pdf,.txt,.md,.html,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.xml';
}

function estimatePdfSplitSummary(pageCount: number, params: Record<string, any>): string {
  const mode = String(params.splitMode || 'every-page');
  const total = Math.max(1, pageCount || 1);
  if (mode === 'every-page') {
    const shown = Array.from({ length: Math.min(3, total) }, (_, i) => `page_${i + 1}.pdf`).join(', ');
    return `Will create ${total} separate PDF${total === 1 ? '' : 's'}: ${shown}${total > 3 ? `, ... (+${total - 3} more)` : ''}`;
  }
  if (mode === 'chunks') {
    const n = Math.max(1, Number(params.chunkSize) || 2);
    const chunks = Math.ceil(total / n);
    return `Will create ${chunks} PDF chunk${chunks === 1 ? '' : 's'} (${n} page${n === 1 ? '' : 's'} each)`;
  }
  const raw = String(params.pageRange || '1-3');
  const groups = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const separate = params.separateRanges !== false;
  if (separate && groups.length > 1) {
    return `Will create ${groups.length} separate PDF files (${groups.slice(0, 3).join(', ')}${groups.length > 3 ? ', ...' : ''})`;
  }
  return `Will combine selected range (${raw}) into 1 PDF`;
}

function createScaledPreviewDataUrl(sourceUrl: string, maxEdge = 420): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 400;
      const h = img.naturalHeight || 300;
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(sourceUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, tw, th);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(sourceUrl);
    img.src = sourceUrl;
  });
}

const PdfSignaturePadCard: React.FC<{
  signatureDataUrl?: string;
  onChange: (dataUrl: string) => void;
}> = ({ signatureDataUrl, onChange }) => {
  const padRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = padRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;
    drawingRef.current = true;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = padRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = padRef.current;
    if (canvas) {
      onChange(canvas.toDataURL('image/png'));
    }
  };

  const handleClear = () => {
    const canvas = padRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    onChange('');
  };

  return (
    <div className="p-3 glass-well rounded-2xl space-y-2 border border-blue-500/20">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
          Draw Handwritten Signature:
        </span>
        <div className="flex items-center gap-1.5">
          {signatureDataUrl && (
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
              Signed ✓
            </span>
          )}
          <button
            type="button"
            onClick={handleClear}
            className="px-2 py-0.5 rounded-full text-[10px] font-mono glass-card hover:text-rose-500 text-slate-600 dark:text-slate-300"
          >
            Clear
          </button>
        </div>
      </div>
      <canvas
        ref={padRef}
        width={480}
        height={130}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-24 rounded-xl bg-white border border-slate-200 dark:border-slate-700 touch-none cursor-crosshair shadow-inner"
      />
    </div>
  );
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function buildDefaultParams(tool: StudioTool): Record<string, any> {
  const defaults: Record<string, any> = {};
  tool.params.forEach((p) => {
    defaults[p.key] = p.defaultValue;
  });
  return defaults;
}

const SWIPE_SECTION_ORDER: readonly ActiveSection[] = ['pdf', 'image', 'extra', 'pipelines', 'system'];

const SidebarToolRow = memo<{
  tool: StudioTool;
  isSelected: boolean;
  isPinned: boolean;
  isPulsing: boolean;
  variant: 'pinned' | 'catalog';
  activeSection: ActiveSection;
  onSelect: (tool: StudioTool) => void;
  onTogglePin: (toolId: string, e: React.MouseEvent) => void;
}>(({ tool, isSelected, isPinned, isPulsing, variant, activeSection, onSelect, onTogglePin }) => {
  if (variant === 'pinned') {
    return (
      <div
        onClick={() => onSelect(tool)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(tool);
          }
        }}
        className={`sidebar-tool-item relative isolate mx-2 my-0.5 rounded-xl px-2.5 py-1.5 transition-colors flex items-center justify-between gap-2 cursor-pointer group z-10 ${
          isSelected
            ? 'font-bold text-amber-900 dark:text-amber-100'
            : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
        }`}
      >
        {isSelected && (
          <motion.span
            layoutId="sidebar-pinned-pill"
            transition={{ type: 'spring', stiffness: 450, damping: 34 }}
            className="absolute inset-0 rounded-xl liquid-glass-pill-amber -z-10 pointer-events-none"
          />
        )}
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
            {String(tool.number).padStart(2, '0')}
          </span>
          <div className="min-w-0">
            <div className="text-[10px] text-amber-700/80 dark:text-amber-400/80 font-mono tabular-nums truncate">
              {tool.studio === 'extra' ? 'CALC' : tool.studio.toUpperCase()}
            </div>
            <div className="text-xs font-semibold truncate">{tool.name}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => onTogglePin(tool.id, e)}
          aria-label={`Unpin ${tool.name}`}
          className={`p-1 text-amber-500 hover:text-amber-600 rounded-full shrink-0 transition-transform duration-150 active:scale-90 ${
            isPulsing ? 'liquid-bubble-pop' : ''
          }`}
        >
          <Star className="w-3.5 h-3.5 fill-amber-400 icon-spring" />
        </button>
      </div>
    );
  }

  const activeGlass =
    activeSection === 'pdf'
      ? 'liquid-glass-pill-blue'
      : activeSection === 'image'
      ? 'liquid-glass-pill-indigo'
      : 'liquid-glass-pill-emerald';

  return (
    <div
      onClick={() => onSelect(tool)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(tool);
        }
      }}
      className={`sidebar-tool-item relative isolate mx-2 my-0.5 rounded-xl px-2.5 py-2 transition-colors flex items-center justify-between gap-2 cursor-pointer group z-10 ${
        isSelected
          ? 'font-bold'
          : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
      }`}
    >
      {isSelected && (
        <motion.span
          layoutId="sidebar-active-pill"
          transition={{ type: 'spring', stiffness: 450, damping: 34 }}
          className={`absolute inset-0 rounded-xl -z-10 pointer-events-none ${activeGlass}`}
        />
      )}
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`w-6 h-6 rounded-full font-mono text-[10px] font-bold flex items-center justify-center shrink-0 transition-colors ${
            isSelected
              ? activeSection === 'pdf'
                ? 'bg-blue-600 text-white shadow-xs'
                : activeSection === 'image'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-emerald-600 text-white shadow-xs'
              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          {String(tool.number).padStart(2, '0')}
        </span>
        <div className="min-w-0">
          <div className="text-[10px] text-slate-400 dark:text-slate-400 font-mono truncate">
            {tool.categoryName}
          </div>
          <div className="text-xs font-semibold truncate mt-0.5">{tool.name}</div>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase px-1.5 py-0.5 rounded-full bg-slate-100/90 dark:bg-slate-800/80">
          {tool.studio === 'extra' ? 'LIVE' : `.${tool.outputExt}`}
        </span>
        <button
          type="button"
          onClick={(e) => onTogglePin(tool.id, e)}
          aria-label={isPinned ? `Unpin ${tool.name}` : `Pin ${tool.name}`}
          className={`p-1 rounded-full transition-transform duration-150 active:scale-90 ${
            isPulsing ? 'liquid-bubble-pop' : ''
          } ${
            isPinned
              ? 'text-amber-500 hover:text-amber-600'
              : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'
          }`}
        >
          <Star className={`w-3.5 h-3.5 icon-spring ${isPinned ? 'fill-amber-400' : ''}`} />
        </button>
      </div>
    </div>
  );
});

const INTERACTIVE_IMAGE_STAGE_TOOL_IDS = new Set([
  'img-3-crop',
  'img-21-manual-bg-eraser',
  'img-22-spot-heal',
  'img-36-draw-markup',
  'img-39-color-picker',
  'img-42-compare-slider',
]);

const LIVE_VISUAL_TOOL_IDS = new Set([
  // 28 Interactive / Live Visual Image Editors
  'img-1-single-resize',
  'img-3-crop',
  'img-5-rotate-flip',
  'img-6-round-corners',
  'img-20-ai-bg-remove',
  'img-21-manual-bg-eraser',
  'img-22-spot-heal',
  'img-23-upscaler',
  'img-24-denoise',
  'img-25-colorizer',
  'img-26-docshadow',
  'img-27-dehaze',
  'img-32-watermark',
  'img-36-draw-markup',
  'img-39-color-picker',
  'img-40-palette-gen',
  'img-41-gradient-maker',
  'img-42-compare-slider',
  'img-43-screenshot-frame',
  'img-45-blur-tools',
  'img-46-pixelation',
  'img-47-artistic',
  'img-48-color-correction',
  'img-49-glitch-distortion',
  'img-50-passport-photo',
  'img-52-duotone-studio',
  'img-53-histogram-analyzer',
  'img-55-tile-pattern',
  // 17 Interactive Visual PDF Editors (Non-visual split/reorder/remove/extract excluded)
  'pdf-5-nup',
  'pdf-6-rotate',
  'pdf-7-crop',
  'pdf-11-booklet',
  'pdf-12-trim-cut',
  'pdf-34-add-watermark',
  'pdf-36-digital-sign',
  'pdf-40-gui-editor',
  'pdf-41-page-numbers',
  'pdf-42-add-image',
  'pdf-43-bates',
  'pdf-44-draw',
  'pdf-45-annotations',
  'pdf-58-header-footer',
  'pdf-59-background-color',
  'pdf-64-exhibit-sticker',
  'pdf-65-invert-dark-pdf',
]);

function shouldShowToolParam(
  toolId: string,
  paramKey: string,
  toolParams: Record<string, any>
): boolean {
  if (
    (toolId === 'pdf-27-html-to-pdf' && paramKey === 'htmlSource') ||
    (toolId === 'pdf-29-markdown-to-pdf' && paramKey === 'markdownText') ||
    (toolId === 'pdf-30-text-to-pdf' && paramKey === 'plainText')
  ) {
    return String(toolParams.inputMode || 'paste') !== 'file';
  }
  if (toolId === 'pdf-2-split') {
    const mode = String(toolParams.splitMode || 'every-page');
    if (paramKey === 'chunkSize') return mode === 'chunks';
    if (paramKey === 'pageRange' || paramKey === 'separateRanges') return mode === 'range';
  }
  if (toolId === 'pdf-36-digital-sign') {
    if (paramKey === 'customPageRange') return String(toolParams.targetPages || 'last') === 'custom';
  }
  if (
    toolId === 'pdf-40-gui-editor' ||
    toolId === 'pdf-42-add-image' ||
    toolId === 'pdf-44-draw' ||
    toolId === 'pdf-45-annotations'
  ) {
    if (paramKey === 'targetPage' && Boolean(toolParams.applyAllPages)) return false;
  }
  if (toolId === 'pdf-5-nup') {
    if (paramKey === 'customCols' || paramKey === 'customRows') {
      return String(toolParams.pagesPerSheet || '2') === 'custom';
    }
  }
  if (toolId === 'pdf-6-rotate') {
    if (paramKey === 'customAngle') return String(toolParams.angle || '90') === 'custom';
    if (paramKey === 'customPageRange') return String(toolParams.targetPages || 'all') === 'custom';
  }
  if (toolId === 'pdf-16-to-image') {
    if (paramKey === 'customDpi') return String(toolParams.dpi || '150') === 'custom';
  }
  if (toolId === 'img-3-crop' || toolId === 'img-4-batch-crop') {
    if (paramKey === 'customWidth' || paramKey === 'customHeight') {
      const fallbackRatio = toolId === 'img-3-crop' ? 'free' : '1:1';
      return String(toolParams.aspectRatio || fallbackRatio) === 'custom';
    }
  }
  if (toolId === 'img-5-rotate-flip') {
    if (paramKey === 'customAngle') return String(toolParams.rotation || '90') === 'custom';
  }
  if (toolId === 'img-59-lsb-steganography') {
    if (paramKey === 'secretMessage') return String(toolParams.stegoMode || 'hide') === 'hide';
  }
  return true;
}

export default function App() {
  return (
    <AuthProvider>
      <FileWorksWorkspace />
    </AuthProvider>
  );
}

function FileWorksWorkspace() {
  const { user, isGuest, loading: authLoading, exitGuestMode, logout } = useAuth();
  const [onboardingCompletedThisSession, setOnboardingCompletedThisSession] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage?.getItem('fileworks_onboarding_seen_v1') === '1';
    } catch {
      return false;
    }
  });
  const markOnboardingCompleted = () => {
    setOnboardingCompletedThisSession(true);
    try {
      window.sessionStorage?.setItem('fileworks_onboarding_seen_v1', '1');
    } catch {
      // ignore storage failure
    }
  };
  const [isGuestAuthModalOpen, setIsGuestAuthModalOpen] = useState<boolean>(false);
  const [authGatePromptMessage, setAuthGatePromptMessage] = useState<string | null>(null);
  const initialTabRoute = useMemo(
    () =>
      resolveInitialTabRoute(
        typeof window !== 'undefined' ? window.sessionStorage : null,
        typeof window !== 'undefined' ? window.location.search : '',
        [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS],
        PDF_TOOLS[0]
      ),
    []
  );
  const [activeSection, setActiveSection] = useState<ActiveSection>(initialTabRoute.activeSection);
  const [viewMode, setViewMode] = useState<'workbench' | 'directory'>(initialTabRoute.viewMode);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(initialTabRoute.selectedCategoryId);
  const [sidebarQuery, setSidebarQuery] = useState<string>('');
  const [activeTool, setActiveTool] = useState<StudioTool>(initialTabRoute.activeTool);
  const [unlockedPdfPasswordByFp, setUnlockedPdfPasswordByFp] = useState<Record<string, string>>({});
  const [paramsByToolId, setParamsByToolId] = useState<Record<string, Record<string, any>>>(() => ({
    [PDF_TOOLS[0].id]: buildDefaultParams(PDF_TOOLS[0]),
  }));
  const [paramHistoryByToolId, setParamHistoryByToolId] = useState<
    Record<string, { past: Record<string, any>[]; future: Record<string, any>[] }>
  >({});
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark';
    try {
      const stored = window.localStorage?.getItem('forma_studio_theme_mode_v1');
      if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    } catch {
      // ignore storage failure
    }
    return 'dark';
  });
  const [sidebarMainGroupOpen, setSidebarMainGroupOpen] = useState<boolean>(false);
  const [sidebarCatsGroupOpen, setSidebarCatsGroupOpen] = useState<boolean>(true);
  const [revealStage, setRevealStage] = useState<'splash' | 'flying' | 'done'>(
    initialTabRoute.restored ? 'done' : 'splash'
  );
  const [revealAnchor, setRevealAnchor] = useState<{
    x: number;
    y: number;
    scale: number;
    radiusPx: number;
  }>({ x: 34, y: 30, scale: 0.5714, radiusPx: 1800 });
  const topLeftLogoRef = useRef<HTMLAnchorElement>(null);
  const mainCenterScrollRef = useRef<HTMLDivElement>(null);
  const initialRevealPlayedRef = useRef<boolean>(initialTabRoute.restored);
  const revealTimersRef = useRef<number[]>([]);
  const revealRafRef = useRef<number | null>(null);
  const revealRafRef2 = useRef<number | null>(null);
  const isRevealActiveRef = useRef<boolean>(!initialTabRoute.restored);
  const revealFinishRanRef = useRef<boolean>(initialTabRoute.restored);
  const deferredSnapshotRef = useRef<{
    uid: string;
    snap: Awaited<ReturnType<typeof loadUserWorkspaceSnapshot>> | null;
  } | null>(null);
  const sawUnauthenticatedGateRef = useRef<boolean>(false);
  const [osPrefersDark, setOsPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );
  const isDark = themeMode === 'dark' || (themeMode === 'system' && osPrefersDark);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isMobileToolDrawerOpen, setIsMobileToolDrawerOpen] = useState<boolean>(false);

  const clearRevealTimers = () => {
    revealTimersRef.current.forEach((id) => window.clearTimeout(id));
    revealTimersRef.current = [];
    if (revealRafRef.current !== null) {
      window.cancelAnimationFrame(revealRafRef.current);
      revealRafRef.current = null;
    }
    if (revealRafRef2.current !== null) {
      window.cancelAnimationFrame(revealRafRef2.current);
      revealRafRef2.current = null;
    }
  };

  const finishRadialReveal = () => {
    if (revealFinishRanRef.current) return;
    revealFinishRanRef.current = true;
    isRevealActiveRef.current = false;
    setRevealStage('done');
    const pending = deferredSnapshotRef.current;
    if (pending) {
      deferredSnapshotRef.current = null;
      React.startTransition(() => {
        applyLoadedSnapshot(pending.uid, pending.snap);
      });
    }
  };

  const measureAndTriggerRadialReveal = (holdMs = 220) => {
    clearRevealTimers();
    revealFinishRanRef.current = false;
    isRevealActiveRef.current = true;
    setRevealStage('splash');
    const t1 = window.setTimeout(() => {
      revealRafRef.current = window.requestAnimationFrame(() => {
        revealRafRef.current = null;
        revealRafRef2.current = window.requestAnimationFrame(() => {
          revealRafRef2.current = null;
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
          const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
          const selectors = [
            '[data-reveal-emblem="onboarding"]',
            '[data-reveal-emblem="workspace"]',
            '[data-reveal-emblem="auth"]',
            '[data-reveal-emblem="auth-mobile"]',
            '[data-reveal-emblem="loading"]',
          ];
          let matchedRect: DOMRect | null = null;
          for (const sel of selectors) {
            const cand = document.querySelector(sel);
            if (cand) {
              const r = cand.getBoundingClientRect();
              if (r.width > 0 && r.height > 0) {
                matchedRect = r;
                break;
              }
            }
          }
          if (!matchedRect && topLeftLogoRef.current) {
            const r = topLeftLogoRef.current.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              matchedRect = new DOMRect(r.left, r.top, 32, r.height);
            }
          }

          const x = matchedRect ? Math.round(matchedRect.left + matchedRect.width / 2) : 34;
          const y = matchedRect ? Math.round(matchedRect.top + matchedRect.height / 2) : 30;
          const scale = matchedRect ? Number((matchedRect.width / 56).toFixed(4)) : 0.5714;
          const radiusPx = Math.ceil(Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y))) + 24;

          setRevealAnchor({ x, y, scale, radiusPx });
          setRevealStage('flying');
        });
      });
    }, holdMs);
    const t2 = window.setTimeout(() => finishRadialReveal(), holdMs + 560);
    revealTimersRef.current = [t1, t2];
  };

  useEffect(() => {
    return () => {
      clearRevealTimers();
      if (scrollRafIdRef.current !== null) {
        window.cancelAnimationFrame(scrollRafIdRef.current);
      }
      if (swipeStateRef.current.rafId !== null) {
        window.cancelAnimationFrame(swipeStateRef.current.rafId);
      }
    };
  }, []);

  useEffect(() => {
    if (authLoading || initialRevealPlayedRef.current) return;
    initialRevealPlayedRef.current = true;
    measureAndTriggerRadialReveal(220);
  }, [authLoading]);

  useEffect(() => {
    if (!authLoading && user && !isGuest) {
      markOnboardingCompleted();
    }
    if (!authLoading && !user && !isGuest) {
      sawUnauthenticatedGateRef.current = true;
    }
  }, [authLoading, user, isGuest]);

  useEffect(() => {
    if ((user || isGuest) && sawUnauthenticatedGateRef.current) {
      sawUnauthenticatedGateRef.current = false;
      measureAndTriggerRadialReveal(260);
    }
  }, [user, isGuest]);

  const requireAuthForAction = (actionLabel = 'complete this action'): boolean => {
    if (user && !isGuest) return true;
    setAuthGatePromptMessage(`Sign in required to ${actionLabel}. Guest Mode is preview-only.`);
    setIsGuestAuthModalOpen(true);
    return false;
  };

  // Per-User Persisted Preferences (Strictly Scoped to user.uid)
  const [pinnedToolIds, setPinnedToolIds] = useState<string[]>([]);
  const [customPipelinePresets, setCustomPipelinePresets] = useState<SavedPipelinePreset[]>([]);
  const [savedToolParamPresets, setSavedToolParamPresets] = useState<
    Record<string, Record<string, any>>
  >({});
  const [customNamedToolPresets, setCustomNamedToolPresets] = useState<
    Record<string, SavedNamedToolPreset[]>
  >({});
  const [outputFilenameRule, setOutputFilenameRule] = useState<OutputFilenameRule>({
    enabled: false,
    pattern: '{orig}_{tool}',
  });
  const [calcHistoryByToolId, setCalcHistoryByToolId] = useState<
    Record<string, CalcHistoryEntry[]>
  >({});
  const [recentToolIds, setRecentToolIds] = useState<string[]>([]);
  const [completionAlertsEnabled, setCompletionAlertsEnabled] = useState<boolean>(false);
  const [studioScratchpad, setStudioScratchpad] = useState<string>('');
  const [hydratedUid, setHydratedUid] = useState<string | null>(null);

  // Per-Tool Isolated File, Queue & Result State (Zero Global Leakage, Zero Pre-loaded Samples)
  const [filesByToolId, setFilesByToolId] = useState<Record<string, WorkspaceFileItem[]>>({});
  const [selectedIdsByToolId, setSelectedIdsByToolId] = useState<Record<string, string[]>>({});
  const [activeFileIdByToolId, setActiveFileIdByToolId] = useState<Record<string, string | null>>({});
  const [approvedOutputByToolId, setApprovedOutputByToolId] = useState<Record<string, boolean>>({});
  const [resultByToolId, setResultByToolId] = useState<
    Record<string, { pdf?: PdfExecutionResult; image?: ImageExecutionResult }>
  >({});
  const [individualFilesByToolId, setIndividualFilesByToolId] = useState<
    Record<string, IndividualOutputFile[]>
  >({});
  const [zipEntriesByToolId, setZipEntriesByToolId] = useState<
    Record<string, { name: string; sizeBytes: number; bytes: Uint8Array }[]>
  >({});
  const [liveImagePreviewByToolId, setLiveImagePreviewByToolId] = useState<
    Record<string, ImageExecutionResult>
  >({});
  const [revealedPasswordKeys, setRevealedPasswordKeys] = useState<Record<string, boolean>>({});
  const [pdfStagePageByToolId, setPdfStagePageByToolId] = useState<Record<string, number>>({});
  const [outputFilenameEdit, setOutputFilenameEdit] = useState<string>('');

  // Dedicated Stamp Image store for PDF Tool #42 (Add Image / Logo to PDF)
  const [stampImages, setStampImages] = useState<WorkspaceFileItem[]>([]);
  const [selectedStampImageId, setSelectedStampImageId] = useState<string>('');

  // Explicit Output Handoff Target Selector
  const [handoffTargetToolId, setHandoffTargetToolId] = useState<string>('current');

  // Dedicated Pipelines (#57) Input Files & Result State
  const [pipelineFiles, setPipelineFiles] = useState<PipelineInputFile[]>([]);
  const [pipelineSummary, setPipelineSummary] = useState<string | null>(null);
  const [pipelineLastResult, setPipelineLastResult] = useState<CompletedOutputHistoryItem | null>(null);

  // Session History (Starts 100% Empty — Strictly User Imports & Completed Outputs)
  const [importedHistory, setImportedHistory] = useState<ImportedHistoryItem[]>([]);
  const [completedOutputs, setCompletedOutputs] = useState<CompletedOutputHistoryItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Execution, Preview, Compare & Modal States
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [workerProgress, setWorkerProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [compareSplit, setCompareSplit] = useState<number>(50);
  const [showCompareCurtain, setShowCompareCurtain] = useState<boolean>(false);
  const [imageStageZoom, setImageStageZoom] = useState<'fit' | 100 | 200>('fit');
  const [isDragOverUpload, setIsDragOverUpload] = useState<boolean>(false);
  const [justDroppedPulse, setJustDroppedPulse] = useState<boolean>(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);

  // Multi-Device Architecture, Drop Detection, Batch Queue, Pre-Flight Auditor, Scratchpad, APK & SW Updates
  const [isFocusCanvasMode, setIsFocusCanvasMode] = useState<boolean>(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 && window.innerWidth < 1024 : false
  );
  const [isWideCanvasRatio, setIsWideCanvasRatio] = useState<boolean>(false);
  const [isMobileInspectorSheetOpen, setIsMobileInspectorSheetOpen] = useState<boolean>(false);
  const [isStageTransitioning, setIsStageTransitioning] = useState<boolean>(false);
  const [isSmartDropOpen, setIsSmartDropOpen] = useState<boolean>(false);
  const [smartDropFiles, setSmartDropFiles] = useState<File[]>([]);
  const [smartDropAnalysis, setSmartDropAnalysis] = useState<SmartDropAnalysisResult | null>(null);
  const [smartDropAnalyzing, setSmartDropAnalyzing] = useState<boolean>(false);
  const [batchQueueStatusByFileId, setBatchQueueStatusByFileId] = useState<
    Record<string, 'queued' | 'processing' | 'ready' | 'error'>
  >({});
  const [preFlightReport, setPreFlightReport] = useState<PreFlightAuditReport | null>(null);
  const [isScratchpadOpen, setIsScratchpadOpen] = useState<boolean>(false);
  const [swWaitingWorker, setSwWaitingWorker] = useState<ServiceWorker | null>(null);
  const [apkChecking, setApkChecking] = useState<boolean>(false);
  const [isApkFallbackOpen, setIsApkFallbackOpen] = useState<boolean>(false);
  const [apkResolution, setApkResolution] = useState<ApkReleaseResolution | null>(null);
  const scrollProgressBarRef = useRef<HTMLDivElement>(null);
  const scrollRafIdRef = useRef<number | null>(null);
  const [inToolViewTab, setInToolViewTab] = useState<'settings' | 'output'>('settings');
  const [tabSlideDir, setTabSlideDir] = useState<1 | -1>(1);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);
  const [runCompletedFlash, setRunCompletedFlash] = useState<boolean>(false);
  const [copiedActionBadge, setCopiedActionBadge] = useState<'copy-img' | 'copy-text' | 'share' | null>(null);
  const [pinPulseToolId, setPinPulseToolId] = useState<string | null>(null);
  const [hoveredRailToolId, setHoveredRailToolId] = useState<string | null>(null);
  const [stageRotateDeg, setStageRotateDeg] = useState<0 | 90 | 180 | 270>(0);
  const [stageFlipH, setStageFlipH] = useState<boolean>(false);
  const [dismissedInstallPill, setDismissedInstallPill] = useState<boolean>(false);
  const [isMobileKeyboardOpen, setIsMobileKeyboardOpen] = useState<boolean>(false);
  const [fileMismatchHint, setFileMismatchHint] = useState<{
    sourceToolId: string;
    fileName: string;
    message: string;
    targetToolId: string;
    targetLabel: string;
    loadedItem: WorkspaceFileItem;
  } | null>(null);

  const pwaInstall = usePwaInstall();

  const [toasts, setToasts] = useState<
    { id: string; message: string; tone: 'success' | 'info' | 'warning' }[]
  >([]);

  // Full-Screen In-App PDF Viewer Modal State
  const [pdfViewerModal, setPdfViewerModal] = useState<PdfViewerModalState | null>(null);
  const [pdfModalZoom, setPdfModalZoom] = useState<number>(100);
  const [pdfModalTab, setPdfModalTab] = useState<'sheets' | 'native'>('sheets');
  const [pdfJumpPageInput, setPdfJumpPageInput] = useState<string>('1');

  // Non-PDF Asset Preview Modal (for History / Pipeline Images, Text, XML, CSV, ZIP)
  const [assetPreviewModal, setAssetPreviewModal] = useState<AssetPreviewModalState | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const stampInputRef = useRef<HTMLInputElement>(null);
  const outputBannerRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const swipeStageRef = useRef<HTMLDivElement>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const tempPreviewBlobUrlsRef = useRef<string[]>([]);
  const uploadedBlobUrlsRef = useRef<string[]>([]);
  const dragQueueIdxRef = useRef<number | null>(null);
  const backHandlerRef = useRef<() => boolean>(() => false);
  const swipeStateRef = useRef<{
    active: boolean;
    lockedAxis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    lastDx: number;
    rafId: number | null;
  }>({ active: false, lockedAxis: 'none', startX: 0, startY: 0, lastDx: 0, rafId: null });
  const selectToolHandlerRef = useRef<(tool: StudioTool) => void>(() => {});
  const togglePinHandlerRef = useRef<(toolId: string, e?: React.MouseEvent) => void>(() => {});
  const hydratedUidRef = useRef<string | null>(null);
  const prevAuthUidRef = useRef<string | null>(null);
  const inMemoryFilesRef = useRef(filesByToolId);
  const inMemoryResultsRef = useRef(resultByToolId);
  inMemoryFilesRef.current = filesByToolId;
  inMemoryResultsRef.current = resultByToolId;
  const scaledPreviewCacheRef = useRef<Record<string, string>>({});
  const [hydratedPrefsUid, setHydratedPrefsUid] = useState<string | null>(null);

  useEffect(() => {
    if (!isUserMenuOpen) return;
    const handleOutsidePress = (e: MouseEvent | TouchEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsidePress);
    document.addEventListener('touchstart', handleOutsidePress);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePress);
      document.removeEventListener('touchstart', handleOutsidePress);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isUserMenuOpen]);

  // Hide mobile bottom navigation dock cleanly when virtual keyboard is open
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isTextEntryEl = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName === 'INPUT') {
        const type = (el as HTMLInputElement).type?.toLowerCase() || 'text';
        return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type);
      }
      return false;
    };
    const updateKeyboardState = () => {
      const mobileScreen = window.innerWidth < 768;
      if (!mobileScreen) {
        document.documentElement.classList.remove('mobile-keyboard-open');
        setIsMobileKeyboardOpen(false);
        return;
      }
      const focusedInput = isTextEntryEl(document.activeElement);
      const vv = window.visualViewport;
      const shrunk = vv ? vv.height < window.innerHeight * 0.8 : false;
      const next = focusedInput && (shrunk || !vv);
      document.documentElement.classList.toggle('mobile-keyboard-open', next);
      setIsMobileKeyboardOpen(next);
    };
    const onFocusOut = () => window.setTimeout(updateKeyboardState, 80);
    document.addEventListener('focusin', updateKeyboardState);
    document.addEventListener('focusout', onFocusOut);
    window.visualViewport?.addEventListener('resize', updateKeyboardState);
    window.addEventListener('resize', updateKeyboardState);
    return () => {
      document.removeEventListener('focusin', updateKeyboardState);
      document.removeEventListener('focusout', onFocusOut);
      window.visualViewport?.removeEventListener('resize', updateKeyboardState);
      window.removeEventListener('resize', updateKeyboardState);
      document.documentElement.classList.remove('mobile-keyboard-open');
    };
  }, []);

  // Global Ctrl+V / Cmd+V screenshot & image paste in Image Studio
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (activeSection !== 'image' || viewMode !== 'workbench') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles: File[] = [];
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
            const named =
              f.name && f.name !== 'image.png'
                ? f
                : new File([f], `pasted_image_${Date.now()}.${ext}`, { type: f.type || 'image/png' });
            imgFiles.push(named);
          }
        }
      }
      if (imgFiles.length > 0) {
        e.preventDefault();
        void processIncomingFiles(imgFiles);
        pushToast(`Pasted ${imgFiles.length} image(s) from clipboard into ${activeTool.name}`, 'success');
      }
    };
    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  });

  // Sync deep-link ?section=... shortcut from PWA / TWA Launcher
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const sec = new URLSearchParams(window.location.search).get('section');
      if (sec === 'pdf' || sec === 'image' || sec === 'extra' || sec === 'pipelines' || sec === 'system') {
        setActiveSection(sec);
      }
    } catch {
      // ignore query parse issues
    }
  }, []);

  // FIX 5: Keep current tab's active section/tool/view in sessionStorage for reload resume
  useEffect(() => {
    if (typeof window === 'undefined') return;
    persistTabSessionRoute(window.sessionStorage, {
      activeSection,
      activeToolId: activeTool.id,
      viewMode,
      selectedCategoryId,
    });
  }, [activeSection, activeTool.id, viewMode, selectedCategoryId]);

  const pushToast = (message: string, tone: 'success' | 'info' | 'warning' = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  };

  const handleTriggerPwaInstall = async () => {
    const outcome = await pwaInstall.triggerInstall();
    if (outcome === 'accepted') {
      pushToast('FileWorks installed! Launch anytime from your home screen.', 'success');
    } else if (outcome === 'manual-ios') {
      pushToast(
        'iOS Install: Tap the Share button in Safari, then choose "Add to Home Screen".',
        'info'
      );
    } else if (outcome === 'unavailable') {
      pushToast(
        pwaInstall.isPwaInstalled
          ? 'Already running in standalone app mode.'
          : 'Open browser menu (⋮) → "Install app" or download the Android APK from Settings.',
        'info'
      );
    }
  };

  const handleToggleCompletionAlerts = async () => {
    const next = !completionAlertsEnabled;
    if (next) {
      const perm = await requestCompletionNotificationPermission();
      setCompletionAlertsEnabled(true);
      if (perm === 'granted') {
        pushToast(
          'Completion Alerts enabled — you will be notified when PDF, Image, or Pipeline jobs finish.',
          'success'
        );
      } else if (perm === 'denied') {
        pushToast(
          'Completion Alerts enabled (in-app mode; browser notifications are blocked in site settings).',
          'info'
        );
      } else {
        pushToast('Completion Alerts enabled for PDF, Image & Pipeline jobs.', 'success');
      }
    } else {
      setCompletionAlertsEnabled(false);
      pushToast('Completion Alerts turned off.', 'info');
    }
  };

  const wipeAllInMemoryWorkspaceState = () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    tempPreviewBlobUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    });
    tempPreviewBlobUrlsRef.current = [];
    uploadedBlobUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    });
    uploadedBlobUrlsRef.current = [];
    setUnlockedPdfPasswordByFp({});
    setFilesByToolId({});
    setSelectedIdsByToolId({});
    setActiveFileIdByToolId({});
    setApprovedOutputByToolId({});
    setResultByToolId({});
    setIndividualFilesByToolId({});
    setZipEntriesByToolId({});
    setLiveImagePreviewByToolId({});
    setPdfStagePageByToolId({});
    setOutputFilenameEdit('');
    setStampImages([]);
    setSelectedStampImageId('');
    setPipelineFiles([]);
    setPipelineSummary(null);
    setPipelineLastResult(null);
    setImportedHistory([]);
    setCompletedOutputs([]);
    setAuditLogs([]);
    setPinnedToolIds([]);
    setRecentToolIds([]);
    setCustomPipelinePresets([]);
    setSavedToolParamPresets({});
    setCustomNamedToolPresets({});
    setOutputFilenameRule({ enabled: false, pattern: '{orig}_{tool}' });
    setBatchQueueStatusByFileId({});
    setCalcHistoryByToolId({});
    setCompletionAlertsEnabled(false);
    setStudioScratchpad('');
    setParamHistoryByToolId({});
    setPdfViewerModal(null);
    setAssetPreviewModal(null);
    setPreFlightReport(null);
    setErrorMessage(null);
    setIsUserMenuOpen(false);
    setShowCompareCurtain(false);
    setInToolViewTab('settings');
    setTabSlideDir(-1);
    setParamsByToolId({
      [PDF_TOOLS[0].id]: buildDefaultParams(PDF_TOOLS[0]),
    });
  };

  useEffect(() => {
    syncNativeSystemBars(isDark);
  }, [isDark]);

  const preserveGuestWorkspaceOnAuthRef = useRef<boolean>(false);

  const applyLoadedSnapshot = (
    uid: string,
    snap: Awaited<ReturnType<typeof loadUserWorkspaceSnapshot>> | null
  ) => {
    const keepGuestActive = preserveGuestWorkspaceOnAuthRef.current;
    preserveGuestWorkspaceOnAuthRef.current = false;
    if (snap) {
      if (keepGuestActive) {
        setFilesByToolId((prev) => ({ ...(snap.filesByToolId || {}), ...prev }));
        setSelectedIdsByToolId((prev) => ({ ...(snap.selectedIdsByToolId || {}), ...prev }));
        setActiveFileIdByToolId((prev) => ({ ...(snap.activeFileIdByToolId || {}), ...prev }));
        setResultByToolId((prev) => ({ ...(snap.resultByToolId || {}), ...prev }));
        setImportedHistory((prev) => [...prev, ...(snap.importedHistory || [])]);
        setCompletedOutputs((prev) => [...prev, ...(snap.completedOutputs || [])]);
        setAuditLogs((prev) => [...prev, ...(snap.auditLogs || [])]);
      } else {
        setFilesByToolId(snap.filesByToolId || {});
        setSelectedIdsByToolId(snap.selectedIdsByToolId || {});
        setActiveFileIdByToolId(snap.activeFileIdByToolId || {});
        setResultByToolId(snap.resultByToolId || {});
        setStampImages(snap.stampImages || []);
        setSelectedStampImageId(snap.selectedStampImageId || '');
        setImportedHistory(snap.importedHistory || []);
        setCompletedOutputs(snap.completedOutputs || []);
        setAuditLogs(snap.auditLogs || []);
        setPipelineFiles(snap.pipelineFiles || []);
        setPipelineSummary(snap.pipelineSummary || null);
        setPipelineLastResult(snap.pipelineLastResult || null);
      }
    }
    setHydratedUid(uid);
  };

  // Hydrate strictly per user.uid on sign-in, preserve active Guest workspace across login, or wipe on sign-out
  useEffect(() => {
    let cancelled = false;
    deferredSnapshotRef.current = null;
    if (!user?.uid) {
      prevAuthUidRef.current = null;
      preserveGuestWorkspaceOnAuthRef.current = false;
      hydratedUidRef.current = null;
      setHydratedPrefsUid(null);
      setHydratedUid(null);
      wipeAllInMemoryWorkspaceState();
      return;
    }

    const uid = user.uid;
    const wasGuestWithWork =
      prevAuthUidRef.current === null &&
      (Object.keys(inMemoryFilesRef.current).length > 0 ||
        Object.keys(inMemoryResultsRef.current).length > 0);
    prevAuthUidRef.current = uid;
    preserveGuestWorkspaceOnAuthRef.current = wasGuestWithWork;
    hydratedUidRef.current = null;
    setHydratedPrefsUid(null);
    setHydratedUid(null);
    if (!wasGuestWithWork) {
      wipeAllInMemoryWorkspaceState();
    }

    const prefs = loadUserPreferences(uid);
    setPinnedToolIds(prefs.pinnedToolIds || []);
    setRecentToolIds(prefs.recentToolIds || []);
    setCustomPipelinePresets(prefs.customPipelinePresets || []);
    setSavedToolParamPresets(prefs.savedToolParamPresets || {});
    setCustomNamedToolPresets(prefs.customNamedToolPresets || {});
    setOutputFilenameRule(
      prefs.outputFilenameRule || { enabled: false, pattern: '{orig}_{tool}' }
    );
    setCalcHistoryByToolId(prefs.calcHistoryByToolId || {});
    setCompletionAlertsEnabled(Boolean(prefs.completionAlertsEnabled));
    if (prefs.themeMode) {
      setThemeMode(prefs.themeMode);
    }
    setStudioScratchpad(prefs.studioScratchpad || '');
    if (prefs.savedToolParamPresets && Object.keys(prefs.savedToolParamPresets).length > 0) {
      setParamsByToolId((prev) => ({
        ...prev,
        ...prefs.savedToolParamPresets,
      }));
    }
    hydratedUidRef.current = uid;
    setHydratedPrefsUid(uid);

    loadUserWorkspaceSnapshot(uid)
      .then((snap) => {
        if (cancelled) return;
        if (isRevealActiveRef.current) {
          deferredSnapshotRef.current = { uid, snap };
          return;
        }
        applyLoadedSnapshot(uid, snap);
      })
      .catch(() => {
        if (!cancelled && !isRevealActiveRef.current) setHydratedUid(uid);
        else if (!cancelled) deferredSnapshotRef.current = { uid, snap: null };
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Persist user preferences strictly under user.uid
  useEffect(() => {
    if (!user?.uid || hydratedPrefsUid !== user.uid || hydratedUidRef.current !== user.uid) return;
    saveUserPreferences(user.uid, {
      pinnedToolIds,
      recentToolIds,
      customPipelinePresets,
      savedToolParamPresets,
      customNamedToolPresets,
      outputFilenameRule,
      calcHistoryByToolId,
      completionAlertsEnabled,
      themeMode,
      studioScratchpad,
    });
  }, [
    user?.uid,
    hydratedPrefsUid,
    pinnedToolIds,
    recentToolIds,
    customPipelinePresets,
    savedToolParamPresets,
    customNamedToolPresets,
    outputFilenameRule,
    calcHistoryByToolId,
    completionAlertsEnabled,
    themeMode,
    studioScratchpad,
  ]);

  // Persist user workspace snapshot strictly under user.uid (debounced by 350ms to avoid main-thread stalls)
  useEffect(() => {
    if (!user?.uid || hydratedUid !== user.uid || hydratedUidRef.current !== user.uid) return;
    const uid = user.uid;
    const timer = window.setTimeout(() => {
      if (hydratedUidRef.current !== uid) return;
      saveUserWorkspaceSnapshot(uid, {
        filesByToolId,
        selectedIdsByToolId,
        activeFileIdByToolId,
        resultByToolId,
        stampImages,
        selectedStampImageId,
        importedHistory,
        completedOutputs,
        auditLogs,
        pipelineFiles,
        pipelineSummary,
        pipelineLastResult,
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    user?.uid,
    hydratedUid,
    filesByToolId,
    selectedIdsByToolId,
    activeFileIdByToolId,
    resultByToolId,
    stampImages,
    selectedStampImageId,
    importedHistory,
    completedOutputs,
    auditLogs,
    pipelineFiles,
    pipelineSummary,
    pipelineLastResult,
  ]);

  const handleSignOut = async () => {
    hydratedUidRef.current = null;
    setHydratedPrefsUid(null);
    setHydratedUid(null);
    wipeAllInMemoryWorkspaceState();
    await logout();
  };

  const togglePinTool = (toolId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!requireAuthForAction('pin or save favorite tools')) return;
    setPinPulseToolId(toolId);
    window.setTimeout(() => setPinPulseToolId((cur) => (cur === toolId ? null : cur)), 520);
    setPinnedToolIds((prev) => {
      const exists = prev.includes(toolId);
      const next = exists ? prev.filter((id) => id !== toolId) : [toolId, ...prev];
      pushToast(exists ? 'Removed tool from Pinned Bar' : 'Pinned tool to quick access', 'info');
      return next;
    });
  };

  // Derived per-tool slices
  const isMultiFileTool = isMultiFileToolId(activeTool.id);
  const toolFiles = filesByToolId[activeTool.id] || [];
  const toolSelectedIds = selectedIdsByToolId[activeTool.id] || [];
  const toolActiveFileId = activeFileIdByToolId[activeTool.id] || null;
  const toolActiveFile =
    toolFiles.find((f) => f.id === toolActiveFileId) || toolFiles[0] || null;
  const toolPdfResult = resultByToolId[activeTool.id]?.pdf || null;
  const toolImageResult = resultByToolId[activeTool.id]?.image || null;
  const toolIndividualFiles = individualFilesByToolId[activeTool.id] || [];
  const toolZipEntries = zipEntriesByToolId[activeTool.id] || [];
  const isApprovedOutput = Boolean(
    approvedOutputByToolId[activeTool.id] &&
      (activeSection === 'pdf' ? toolPdfResult : toolImageResult)
  );
  const stagePdfResult = inToolViewTab === 'output' ? toolPdfResult : null;
  const liveImagePreview = liveImagePreviewByToolId[activeTool.id] || null;
  const stageImageResult =
    inToolViewTab === 'output' ? toolImageResult : liveImagePreview;
  const toolParams =
    paramsByToolId[activeTool.id] ||
    savedToolParamPresets[activeTool.id] ||
    buildDefaultParams(activeTool);

  const activeParamHistory = paramHistoryByToolId[activeTool.id] || { past: [], future: [] };
  const activeParamPast = activeParamHistory.past;
  const activeParamFuture = activeParamHistory.future;

  const updateActiveToolParam = (key: string, value: any) => {
    const snapshot =
      paramsByToolId[activeTool.id] ||
      savedToolParamPresets[activeTool.id] ||
      buildDefaultParams(activeTool);
    if (snapshot[key] === value) return;

    const mergedUpdates: Record<string, any> = { [key]: value };
    if (activeTool.id === 'img-1-single-resize' && Boolean(snapshot.lockAspect)) {
      const ratio =
        Number(snapshot._sourceRatio) > 0
          ? Number(snapshot._sourceRatio)
          : (Number(snapshot.width) || 1920) / Math.max(1, Number(snapshot.height) || 1080);
      if (key === 'width' && typeof value === 'number' && Number.isFinite(value) && value > 0) {
        mergedUpdates.height = Math.max(1, Math.round(value / ratio));
      } else if (key === 'height' && typeof value === 'number' && Number.isFinite(value) && value > 0) {
        mergedUpdates.width = Math.max(1, Math.round(value * ratio));
      }
    }

    if (
      key === 'targetPage' &&
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 1 &&
      (activeTool.id === 'pdf-40-gui-editor' ||
        activeTool.id === 'pdf-42-add-image' ||
        activeTool.id === 'pdf-44-draw' ||
        activeTool.id === 'pdf-45-annotations')
    ) {
      setPdfStagePageByToolId((prev) => ({
        ...prev,
        [activeTool.id]: Math.round(value),
      }));
    }

    setParamHistoryByToolId((prevHist) => {
      const cur = prevHist[activeTool.id] || { past: [], future: [] };
      return {
        ...prevHist,
        [activeTool.id]: {
          past: [...cur.past.slice(-24), { ...snapshot }],
          future: [],
        },
      };
    });
    setParamsByToolId((prev) => ({
      ...prev,
      [activeTool.id]: {
        ...snapshot,
        ...mergedUpdates,
      },
    }));
  };

  const updateActiveToolParamsBatch = (updates: Record<string, any>) => {
    const snapshot =
      paramsByToolId[activeTool.id] ||
      savedToolParamPresets[activeTool.id] ||
      buildDefaultParams(activeTool);
    const hasChanges = Object.entries(updates).some(([k, v]) => snapshot[k] !== v);
    if (!hasChanges) return;
    setParamHistoryByToolId((prevHist) => {
      const cur = prevHist[activeTool.id] || { past: [], future: [] };
      return {
        ...prevHist,
        [activeTool.id]: {
          past: [...cur.past.slice(-24), { ...snapshot }],
          future: [],
        },
      };
    });
    setParamsByToolId((prev) => ({
      ...prev,
      [activeTool.id]: {
        ...snapshot,
        ...updates,
      },
    }));
  };

  const handleUndoToolParam = () => {
    const curHist = paramHistoryByToolId[activeTool.id];
    if (!curHist || curHist.past.length === 0) return;
    const prevSnapshot = curHist.past[curHist.past.length - 1];
    const currentSnapshot = { ...toolParams };
    setParamHistoryByToolId((prevHist) => ({
      ...prevHist,
      [activeTool.id]: {
        past: curHist.past.slice(0, -1),
        future: [currentSnapshot, ...curHist.future.slice(0, 24)],
      },
    }));
    setParamsByToolId((prev) => ({ ...prev, [activeTool.id]: prevSnapshot }));
    pushToast('Reverted previous parameter edit', 'info');
  };

  const handleRedoToolParam = () => {
    const curHist = paramHistoryByToolId[activeTool.id];
    if (!curHist || curHist.future.length === 0) return;
    const nextSnapshot = curHist.future[0];
    const currentSnapshot = { ...toolParams };
    setParamHistoryByToolId((prevHist) => ({
      ...prevHist,
      [activeTool.id]: {
        past: [...curHist.past.slice(-24), currentSnapshot],
        future: curHist.future.slice(1),
      },
    }));
    setParamsByToolId((prev) => ({ ...prev, [activeTool.id]: nextSnapshot }));
    pushToast('Restored parameter edit', 'info');
  };

  const handleChangeThemeMode = (nextMode: ThemeMode) => {
    setThemeMode(nextMode);
    try {
      window.localStorage?.setItem('forma_studio_theme_mode_v1', nextMode);
    } catch {
      // ignore storage errors
    }
    pushToast(
      `Studio Theme: ${
        nextMode === 'system' ? 'Following OS Appearance' : nextMode === 'dark' ? 'Obsidian Dark' : 'Daylight Pearl'
      }`,
      'info'
    );
  };

  const handleCycleThemeMode = () => {
    const order: ThemeMode[] = ['dark', 'light', 'system'];
    const idx = order.indexOf(themeMode);
    handleChangeThemeMode(order[(idx + 1) % order.length]);
  };

  const handleDownloadApk = async (fromRetryModal = false) => {
    setApkChecking(true);
    try {
      const resolution = await resolveLatestAndroidApkRelease();
      setApkResolution(resolution);
      if (resolution.available) {
        const a = document.createElement('a');
        a.href = resolution.downloadUrl;
        a.download = 'fileworks.apk';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setIsApkFallbackOpen(false);
        pushToast(
          `Downloading latest Android APK (${resolution.versionTag || 'latest'})`,
          'success'
        );
      } else {
        setIsApkFallbackOpen(true);
        if (!fromRetryModal) {
          pushToast('APK release status opened — see direct download & GitHub Releases options.', 'warning');
        }
      }
    } finally {
      setApkChecking(false);
    }
  };

  const handleApplySwUpdate = () => {
    if (!swWaitingWorker) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      pushToast('You appear to be offline. Reconnect before refreshing app assets.', 'warning');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          window.location.reload();
        },
        { once: true }
      );
    }
    swWaitingWorker.postMessage({ type: 'SKIP_WAITING' });
    setSwWaitingWorker(null);
  };

  const commandPaletteActions: CommandPaletteAction[] = [
    {
      id: 'cmd-theme-light',
      label: 'Switch to Daylight Light Theme',
      subtitle: 'Adaptive studio theme mode',
      icon: 'theme-light',
      onRun: () => handleChangeThemeMode('light'),
    },
    {
      id: 'cmd-theme-dark',
      label: 'Switch to Obsidian Dark Theme',
      subtitle: 'Adaptive studio theme mode',
      icon: 'theme-dark',
      onRun: () => handleChangeThemeMode('dark'),
    },
    {
      id: 'cmd-theme-system',
      label: 'Follow OS System Theme',
      subtitle: 'Auto-sync Light/Dark with device settings',
      icon: 'theme-system',
      onRun: () => handleChangeThemeMode('system'),
    },
    {
      id: 'cmd-toggle-sidebar',
      label: isSidebarCollapsed ? 'Expand Tool Sidebar' : 'Collapse Tool Sidebar',
      subtitle: 'Toggle sidebar between full panel and icon rail',
      icon: 'sidebar',
      onRun: () => setIsSidebarCollapsed((c) => !c),
    },
    {
      id: 'cmd-open-catalog',
      label: 'Browse Unified Tool Catalog',
      subtitle: 'View All Tools with category pills & staggered cards',
      icon: 'catalog',
      onRun: () => setViewMode('directory'),
    },
    {
      id: 'cmd-open-settings',
      label: 'Open Profile & Settings',
      subtitle: 'Account, theme controls, APK & PWA install',
      icon: 'settings',
      onRun: () => setIsSettingsOpen(true),
    },
    {
      id: 'cmd-smart-drop',
      label: 'Launch Smart File Auto-Detector',
      subtitle: 'Drop any PDF or image for recommended tools',
      icon: 'smart-drop',
      onRun: () => setIsSmartDropOpen(true),
    },
    {
      id: 'cmd-scratchpad',
      label: 'Open Studio Scratchpad Notes',
      subtitle: 'Persistent conversion notes, page ranges & HEX snippets',
      icon: 'scratchpad',
      onRun: () => setIsScratchpadOpen(true),
    },
    {
      id: 'cmd-download-apk',
      label: 'Download Android APK (Standalone)',
      subtitle: 'Offline-capable native Capacitor Android release binary',
      icon: 'apk',
      onRun: () => void handleDownloadApk(false),
    },
  ];

  // Auto-adapt sidebar rail when crossing Tablet (< 1024px) vs Desktop (>= 1024px) breakpoints
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let prevIsTablet = window.innerWidth >= 768 && window.innerWidth < 1024;
    const onResize = () => {
      const nextIsTablet = window.innerWidth >= 768 && window.innerWidth < 1024;
      if (nextIsTablet !== prevIsTablet) {
        prevIsTablet = nextIsTablet;
        setIsSidebarCollapsed(nextIsTablet);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Listen to OS color scheme changes & sync <html> dark class smoothly
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setOsPrefersDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  // Listen to Service Worker Live Update Toast event from src/main.tsx
  useEffect(() => {
    const onSwUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ waitingWorker?: ServiceWorker }>).detail;
      if (detail?.waitingWorker) {
        setSwWaitingWorker(detail.waitingWorker);
      }
    };
    window.addEventListener('fileworks-sw-update-available', onSwUpdate);
    return () => window.removeEventListener('fileworks-sw-update-available', onSwUpdate);
  }, []);

  // Section 5 Independent Center Pane Scroll Progress Hairline Handler (rAF + direct DOM transform; zero React re-renders)
  const handlePaneScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (scrollRafIdRef.current !== null) return;
    scrollRafIdRef.current = window.requestAnimationFrame(() => {
      scrollRafIdRef.current = null;
      const bar = scrollProgressBarRef.current;
      if (!bar) return;
      const maxScroll = el.scrollHeight - el.clientHeight;
      const ratio = maxScroll <= 0 ? 0 : Math.max(0, Math.min(1, el.scrollTop / maxScroll));
      bar.style.transform = `scaleX(${ratio})`;
    });
  };

  // Global Cmd+K / Ctrl+K, Alt+1..5 studio switchers, ? shortcuts modal, and Esc to close modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        if (e.key === '1') {
          e.preventDefault();
          handleStudioSwitch('pdf');
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          handleStudioSwitch('image');
          return;
        }
        if (e.key === '3') {
          e.preventDefault();
          handleStudioSwitch('extra');
          return;
        }
        if (e.key === '4') {
          e.preventDefault();
          handleStudioSwitch('pipelines');
          return;
        }
        if (e.key === '5') {
          e.preventDefault();
          handleStudioSwitch('system');
          return;
        }
      }
      if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setIsShortcutsOpen(false);
        setIsSettingsOpen(false);
        setIsMobileToolDrawerOpen(false);
        setIsUserMenuOpen(false);
        setIsScratchpadOpen(false);
        setIsApkFallbackOpen(false);
        setPdfViewerModal(null);
        setAssetPreviewModal(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isEditable && e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Maintain live Blob URL for the PDF preview <iframe /> scoped to the active tool & step
  useEffect(() => {
    let bytesToPreview: Uint8Array | undefined;
    if (
      activeSection === 'pdf' &&
      stagePdfResult &&
      stagePdfResult.mimeType === 'application/pdf' &&
      stagePdfResult.outputBytes.byteLength > 0
    ) {
      bytesToPreview = stagePdfResult.outputBytes;
    } else if (
      activeSection === 'pdf' &&
      toolActiveFile?.pdfBytes &&
      toolActiveFile.pdfBytes.byteLength > 0
    ) {
      const header = new TextDecoder('latin1').decode(toolActiveFile.pdfBytes.slice(0, 8));
      if (header.startsWith('%PDF-')) {
        bytesToPreview = toolActiveFile.pdfBytes;
      }
    }

    if (!bytesToPreview) {
      setPdfPreviewUrl(null);
      return;
    }

    const blob = new Blob([bytesToPreview as unknown as BlobPart], {
      type: 'application/pdf',
    });
    const url = URL.createObjectURL(blob);
    setPdfPreviewUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [activeSection, activeTool.id, toolActiveFile, stagePdfResult]);

  // Cleanup PDF Modal Blob URL on close/replace
  useEffect(() => {
    return () => {
      if (pdfViewerModal?.blobUrl) {
        URL.revokeObjectURL(pdfViewerModal.blobUrl);
      }
    };
  }, [pdfViewerModal]);

  // Part 5 Audit Fix: Cleanup temporary blob: URL on Asset Preview Modal close/replace to prevent memory leak
  useEffect(() => {
    const url = assetPreviewModal?.imageDataUrl;
    if (!url || !url.startsWith('blob:')) return;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [assetPreviewModal?.imageDataUrl]);

  // Part 4 Upgrade 3: Native Android Hardware Back Button Navigation Handler
  backHandlerRef.current = () => {
    if (isGuestAuthModalOpen) {
      setIsGuestAuthModalOpen(false);
      setAuthGatePromptMessage(null);
      return true;
    }
    if (preFlightReport) {
      setPreFlightReport(null);
      return true;
    }
    if (pdfViewerModal) {
      setPdfViewerModal(null);
      return true;
    }
    if (assetPreviewModal) {
      setAssetPreviewModal(null);
      return true;
    }
    if (isSettingsOpen) {
      setIsSettingsOpen(false);
      return true;
    }
    if (isMobileInspectorSheetOpen) {
      setIsMobileInspectorSheetOpen(false);
      return true;
    }
    if (isMobileToolDrawerOpen) {
      setIsMobileToolDrawerOpen(false);
      return true;
    }
    if (isSearchOpen) {
      setIsSearchOpen(false);
      return true;
    }
    if (isSmartDropOpen) {
      setIsSmartDropOpen(false);
      return true;
    }
    if (isShortcutsOpen) {
      setIsShortcutsOpen(false);
      return true;
    }
    if (isScratchpadOpen) {
      setIsScratchpadOpen(false);
      return true;
    }
    if (isApkFallbackOpen) {
      setIsApkFallbackOpen(false);
      return true;
    }
    if (isUserMenuOpen) {
      setIsUserMenuOpen(false);
      return true;
    }
    if ((activeSection === 'pdf' || activeSection === 'image') && viewMode === 'workbench') {
      if (inToolViewTab === 'output') {
        handleSwitchStepTab('settings');
        return true;
      }
    }
    if (viewMode === 'directory') {
      setViewMode('workbench');
      return true;
    }
    if (activeSection !== 'pdf') {
      handleStudioSwitch('pdf');
      return true;
    }
    return false;
  };

  useEffect(() => {
    window.__fileworksHandleBack = () => (backHandlerRef.current() ? 'handled' : 'exit');
    return () => {
      if (window.__fileworksHandleBack) {
        delete window.__fileworksHandleBack;
      }
    };
  }, []);

  const openFullScreenPdfModal = async (
    fileName: string,
    bytes: Uint8Array,
    visualMeta?: PdfVisualSheetMeta
  ) => {
    const pagesInfo: PdfPageVisualInfo[] = [];

    try {
      const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = pdfDoc.getPages();
      for (let i = 0; i < pages.length; i++) {
        const size = pages[i].getSize();
        const rot = pages[i].getRotation().angle || 0;
        pagesInfo.push({
          pageNumber: i + 1,
          width: Math.round(size.width),
          height: Math.round(size.height),
          rotationDeg: rot,
          text: '',
        });
      }
    } catch {
      pagesInfo.push({
        pageNumber: 1,
        width: 595,
        height: 842,
        rotationDeg: 0,
        text: '',
      });
    }

    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);
    setPdfModalZoom(0);
    setPdfJumpPageInput('1');
    setPdfModalTab('native');
    setPdfViewerModal({
      fileName,
      bytes,
      blobUrl,
      pages: pagesInfo,
      sizeBytes: bytes.byteLength,
      visualMeta:
        visualMeta ||
        (activeSection === 'pdf'
          ? toolPdfResult?.visualMeta || buildPdfVisualMeta(activeTool.id, toolParams)
          : undefined),
    });
  };

  const triggerBriefStageShimmer = () => {
    setIsStageTransitioning(true);
    window.setTimeout(() => setIsStageTransitioning(false), 180);
  };

  const handleSelectTool = (tool: StudioTool) => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    triggerNativeHaptic('tap');
    setIsProcessing(false);
    setWorkerProgress(0);
    setActiveTool(tool);
    setParamsByToolId((prev) =>
      prev[tool.id] ? prev : { ...prev, [tool.id]: buildDefaultParams(tool) }
    );
    setErrorMessage(null);
    setShowCompareCurtain(false);
    setHandoffTargetToolId('current');
    setIsSearchOpen(false);
    setIsMobileToolDrawerOpen(false);
    setIsMobileInspectorSheetOpen(false);
    setTabSlideDir(-1);
    setInToolViewTab('settings');
    setOutputFilenameEdit('');
    setRunCompletedFlash(false);
    setStageRotateDeg(0);
    setStageFlipH(false);
    setRecentToolIds((prev) => [tool.id, ...prev.filter((id) => id !== tool.id)].slice(0, 8));
    triggerBriefStageShimmer();

    if (tool.studio === 'extra') {
      setActiveSection('extra');
      setViewMode('workbench');
    } else if (tool.studio === 'pdf' && tool.number === 57) {
      setActiveSection('pipelines');
    } else {
      setActiveSection(tool.studio);
      setViewMode('workbench');
    }

    if (scrollProgressBarRef.current) {
      scrollProgressBarRef.current.style.transform = 'scaleX(0)';
    }
    mainCenterScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStudioSwitch = (sec: ActiveSection) => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    setIsProcessing(false);
    setWorkerProgress(0);
    setActiveSection(sec);
    setViewMode('workbench');
    setSelectedCategoryId('all');
    setSidebarQuery('');
    setErrorMessage(null);
    setIsMobileToolDrawerOpen(false);
    setIsMobileInspectorSheetOpen(false);
    setTabSlideDir(-1);
    setInToolViewTab('settings');
    setRunCompletedFlash(false);
    setStageRotateDeg(0);
    setStageFlipH(false);
    triggerBriefStageShimmer();
    if (sec === 'pdf' && (activeTool.studio !== 'pdf' || activeTool.number === 57)) {
      const nextTool = PDF_TOOLS[0];
      setActiveTool(nextTool);
      setParamsByToolId((prev) =>
        prev[nextTool.id] ? prev : { ...prev, [nextTool.id]: buildDefaultParams(nextTool) }
      );
    } else if (sec === 'image' && activeTool.studio !== 'image') {
      const nextTool = IMAGE_TOOLS[0];
      setActiveTool(nextTool);
      setParamsByToolId((prev) =>
        prev[nextTool.id] ? prev : { ...prev, [nextTool.id]: buildDefaultParams(nextTool) }
      );
    } else if (sec === 'extra' && activeTool.studio !== 'extra') {
      const nextTool = EXTRA_TOOLS[0];
      setActiveTool(nextTool);
      setParamsByToolId((prev) =>
        prev[nextTool.id] ? prev : { ...prev, [nextTool.id]: buildDefaultParams(nextTool) }
      );
    }
  };

  const handleMainTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    if (
      isMobileToolDrawerOpen ||
      isMobileInspectorSheetOpen ||
      isSettingsOpen ||
      isSearchOpen ||
      isGuestAuthModalOpen ||
      isSmartDropOpen ||
      isShortcutsOpen ||
      isScratchpadOpen ||
      isApkFallbackOpen ||
      Boolean(pdfViewerModal) ||
      Boolean(assetPreviewModal)
    ) {
      return;
    }
    const touch = e.touches[0];
    const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
    if (touch.clientX < 14 || touch.clientX > vw - 14) return;

    let node = e.target as HTMLElement | null;
    while (node && node !== e.currentTarget) {
      if (
        node.dataset?.swipeIgnore === 'true' ||
        node.tagName === 'INPUT' ||
        node.tagName === 'TEXTAREA' ||
        node.tagName === 'SELECT' ||
        node.tagName === 'CANVAS' ||
        node.getAttribute('role') === 'slider'
      ) {
        return;
      }
      if (node.scrollWidth > node.clientWidth + 4) {
        const ox = window.getComputedStyle(node).overflowX;
        if (ox === 'auto' || ox === 'scroll') {
          return;
        }
      }
      node = node.parentElement;
    }

    const stage = swipeStageRef.current;
    if (stage) {
      stage.style.transition = 'none';
    }
    swipeStateRef.current = {
      active: true,
      lockedAxis: 'none',
      startX: touch.clientX,
      startY: touch.clientY,
      lastDx: 0,
      rafId: null,
    };
  };

  const handleMainTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const st = swipeStateRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;
    if (st.lockedAxis === 'none') {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.4) {
        st.lockedAxis = 'x';
      } else {
        st.lockedAxis = 'y';
        st.active = false;
        return;
      }
    }
    if (st.lockedAxis !== 'x') return;
    st.lastDx = dx;
    if (st.rafId !== null) return;
    st.rafId = window.requestAnimationFrame(() => {
      st.rafId = null;
      const stage = swipeStageRef.current;
      if (!stage) return;
      const idx = SWIPE_SECTION_ORDER.indexOf(activeSection);
      const atStart = idx <= 0 && st.lastDx > 0;
      const atEnd = idx >= SWIPE_SECTION_ORDER.length - 1 && st.lastDx < 0;
      const damp = atStart || atEnd ? 0.16 : 0.42;
      const clampedX = Math.max(-96, Math.min(96, st.lastDx * damp));
      const fade = Math.max(0.84, 1 - Math.abs(clampedX) / 480);
      stage.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      stage.style.opacity = String(fade);
    });
  };

  const handleMainTouchEnd = () => {
    const st = swipeStateRef.current;
    if (st.rafId !== null) {
      window.cancelAnimationFrame(st.rafId);
      st.rafId = null;
    }
    const shouldCommit = st.active && st.lockedAxis === 'x' && Math.abs(st.lastDx) > 52;
    const dir = st.lastDx < 0 ? 1 : -1;
    st.active = false;
    st.lockedAxis = 'none';
    st.lastDx = 0;

    const stage = swipeStageRef.current;
    if (stage) {
      stage.style.transition =
        'transform 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
      stage.style.transform = 'translate3d(0, 0, 0)';
      stage.style.opacity = '1';
    }

    if (shouldCommit) {
      const curIdx = SWIPE_SECTION_ORDER.indexOf(activeSection);
      const nextIdx = curIdx + dir;
      if (nextIdx >= 0 && nextIdx < SWIPE_SECTION_ORDER.length) {
        handleStudioSwitch(SWIPE_SECTION_ORDER[nextIdx]);
      }
    }
  };

  // Shared File Processor for File Input & Drag-and-Drop (Enforces Single vs. Multi-File Rules)
  const processIncomingFiles = async (rawFiles: File[], targetToolOverride?: StudioTool) => {
    if (!rawFiles || rawFiles.length === 0) return;

    const targetTool = targetToolOverride || activeTool;
    const targetIsMulti = isMultiFileToolId(targetTool.id);

    if (!targetIsMulti && rawFiles.length > 1) {
      pushToast(
        `Single-file tool: loaded "${rawFiles[0].name}" and ignored ${rawFiles.length - 1} extra file(s).`,
        'info'
      );
    }

    const filesToProcess = targetIsMulti ? rawFiles : rawFiles.slice(0, 1);
    const newItems: WorkspaceFileItem[] = [];
    const newImportRecords: ImportedHistoryItem[] = [];
    const nowTime = new Date().toTimeString().slice(0, 8);

    for (let i = 0; i < filesToProcess.length; i++) {
      const file = filesToProcess[i];
      if (file.size === 0) {
        pushToast(`Skipped empty 0-byte file "${file.name}". Please choose a valid file.`, 'warning');
        continue;
      }
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const lower = file.name.toLowerCase();

      const isPdfMagic =
        bytes.byteLength >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d;
      const isPdfUpload =
        isPdfMagic || file.type === 'application/pdf' || /\.pdf$/i.test(lower);
      const isImageExtOrMime =
        !isPdfUpload &&
        (file.type.startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|svg|tiff?|heif|avif|jxl|ico|enc)$/i.test(lower));

      if (targetTool.studio === 'image' && isPdfUpload) {
        let pdfPages = 1;
        try {
          const d = await PDFDocument.load(bytes, { ignoreEncryption: true });
          pdfPages = Math.max(1, d.getPageCount());
        } catch {
          pdfPages = 1;
        }
        const mismatchItem: WorkspaceFileItem = {
          id: `file-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          kind: 'pdf',
          sizeBytes: file.size,
          pdfBytes: bytes,
          rawBytes: bytes,
          text: '',
          pageCount: pdfPages,
        };
        setFileMismatchHint({
          sourceToolId: targetTool.id,
          fileName: file.name,
          message: `"${file.name}" is a PDF document, but Image Studio tools edit raster photos. Convert PDF pages to images first?`,
          targetToolId: 'pdf-16-to-image',
          targetLabel: 'Open in #16 PDF to Image',
          loadedItem: mismatchItem,
        });
        pushToast('Wrong file type: PDF dropped into Image tool — 1-tap switch available.', 'warning');
        continue;
      }

      const skipHeavyHistoryBytes = file.size > 2 * 1024 * 1024;
      const isImageStudioUpload = targetTool.studio === 'image';
      if (isImageStudioUpload || isImageExtOrMime) {
        const dataUrl = URL.createObjectURL(file);
        uploadedBlobUrlsRef.current.push(dataUrl);
        const { dimensions, canRenderAsImg, width: natW, height: natH } = await probeImageDimensions(dataUrl, file.name);
        if (targetTool.id === 'img-1-single-resize' && i === 0 && natW && natH) {
          setParamsByToolId((prev) => ({
            ...prev,
            [targetTool.id]: {
              ...(prev[targetTool.id] || buildDefaultParams(targetTool)),
              width: natW,
              height: natH,
              _sourceRatio: natW / Math.max(1, natH),
            },
          }));
        }
        const id = `file-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        const item: WorkspaceFileItem = {
          id,
          name: file.name,
          kind: 'image',
          sizeBytes: file.size,
          rawBytes: bytes,
          pdfBytes: bytes,
          imageDataUrl: dataUrl,
          canRenderAsImg,
          dimensions,
        };
        newItems.push(item);
        newImportRecords.push({
          id: `imp-${id}`,
          name: file.name,
          kind: 'image',
          sizeBytes: file.size,
          uploadedAt: nowTime,
          dimensions,
          bytes: skipHeavyHistoryBytes ? new Uint8Array() : bytes,
          imageDataUrl: dataUrl,
          sourceToolId: targetTool.id,
          sourceToolName: `${targetTool.studio.toUpperCase()} #${targetTool.number} ${targetTool.name}`,
        });
      } else {
        let actualPageCount = 1;
        let extractedText = '';
        const header = new TextDecoder('latin1').decode(bytes.slice(0, 8));
        if (header.startsWith('%PDF-')) {
          try {
            const loadedDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
            actualPageCount = Math.max(1, loadedDoc.getPageCount());
            if (targetTool.id === 'pdf-55-metadata' && i === 0) {
              const docTitle = loadedDoc.getTitle();
              const docAuthor = loadedDoc.getAuthor();
              const docSubject = loadedDoc.getSubject();
              const docKeywords = loadedDoc.getKeywords();
              if (docTitle || docAuthor || docSubject || docKeywords) {
                setParamsByToolId((prev) => {
                  const base = prev[targetTool.id] || buildDefaultParams(targetTool);
                  return {
                    ...prev,
                    [targetTool.id]: {
                      ...base,
                      ...(docTitle ? { title: docTitle } : {}),
                      ...(docAuthor ? { author: docAuthor } : {}),
                      ...(docSubject ? { subject: docSubject } : {}),
                      ...(docKeywords ? { keywords: docKeywords } : {}),
                    },
                  };
                });
              }
            }
          } catch {
            actualPageCount = 1;
          }
          extractedText = '';
        } else {
          extractedText = await extractTextFromAnyFile(file.name, bytes);
          const lineCount = extractedText.split(/\r?\n/).length;
          actualPageCount = Math.max(1, Math.ceil(lineCount / 42));
        }

        const id = `file-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        const item: WorkspaceFileItem = {
          id,
          name: file.name,
          kind: 'pdf',
          sizeBytes: file.size,
          pdfBytes: bytes,
          rawBytes: bytes,
          text: extractedText,
          pageCount: actualPageCount,
        };
        newItems.push(item);
        newImportRecords.push({
          id: `imp-${id}`,
          name: file.name,
          kind: 'pdf',
          sizeBytes: file.size,
          uploadedAt: nowTime,
          pageCount: actualPageCount,
          bytes: skipHeavyHistoryBytes ? new Uint8Array() : bytes,
          text: extractedText,
          sourceToolId: targetTool.id,
          sourceToolName: `${targetTool.studio.toUpperCase()} #${targetTool.number} ${targetTool.name}`,
        });
      }
    }

    setErrorMessage(null);
    setShowCompareCurtain(false);

    if (newItems.length === 0) return;

    const firstUploaded = newItems[0];
    if (
      targetTool.studio === 'pdf' &&
      targetTool.id !== 'pdf-26-image-to-pdf' &&
      targetTool.id !== 'pdf-42-add-image' &&
      firstUploaded.kind === 'image'
    ) {
      setFileMismatchHint({
        sourceToolId: targetTool.id,
        fileName: firstUploaded.name,
        message: `"${firstUploaded.name}" is an image file. Looking to turn this image into a PDF?`,
        targetToolId: 'pdf-26-image-to-pdf',
        targetLabel: 'Open in #26 Image to PDF',
        loadedItem: firstUploaded,
      });
      pushToast('Image uploaded into a PDF tool — 1-tap switch to #26 Image to PDF ready.', 'info');
    } else {
      setFileMismatchHint((cur) => (cur?.sourceToolId === targetTool.id ? null : cur));
    }

    if (
      targetTool.id === 'pdf-27-html-to-pdf' ||
      targetTool.id === 'pdf-29-markdown-to-pdf' ||
      targetTool.id === 'pdf-30-text-to-pdf'
    ) {
      setParamsByToolId((prev) => ({
        ...prev,
        [targetTool.id]: {
          ...(prev[targetTool.id] || buildDefaultParams(targetTool)),
          inputMode: 'file',
        },
      }));
    }

    setBatchQueueStatusByFileId((prev) => {
      const next = { ...prev };
      newItems.forEach((it) => {
        next[it.id] = 'queued';
      });
      return next;
    });

    // Store strictly scoped to targetTool.id
    if (targetIsMulti) {
      setFilesByToolId((prev) => ({
        ...prev,
        [targetTool.id]: [...(prev[targetTool.id] || []), ...newItems],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [targetTool.id]: [...(prev[targetTool.id] || []), ...newItems.map((it) => it.id)],
      }));
      setActiveFileIdByToolId((prev) => ({
        ...prev,
        [targetTool.id]: prev[targetTool.id] || newItems[0].id,
      }));
    } else {
      const single = newItems[0];
      setFilesByToolId((prev) => ({
        ...prev,
        [targetTool.id]: [single],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [targetTool.id]: [single.id],
      }));
      setActiveFileIdByToolId((prev) => ({
        ...prev,
        [targetTool.id]: single.id,
      }));
    }

    // Reset previous output for this tool when new input arrives
    setApprovedOutputByToolId((prev) => ({ ...prev, [targetTool.id]: false }));
    setPdfStagePageByToolId((prev) => ({ ...prev, [targetTool.id]: 1 }));
    if (targetTool.id === activeTool.id) {
      setTabSlideDir(-1);
      setInToolViewTab('settings');
      setOutputFilenameEdit('');
    }
    setResultByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });
    setIndividualFilesByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });
    setLiveImagePreviewByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });
    setZipEntriesByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });

    // Record user upload into Imported Studio Documents history
    setImportedHistory((prev) => [...newImportRecords, ...prev].slice(0, 20));

    // Trigger dropzone radial confirmation ripple
    triggerNativeHaptic('tap');
    setJustDroppedPulse(true);
    window.setTimeout(() => setJustDroppedPulse(false), 900);
  };

  // Per-Tool Isolated File Upload Handler
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);
    e.target.value = '';
    await processIncomingFiles(rawFiles);
  };

  // Dedicated Stamp Image upload handler for PDF Tool #42 (Add Image / Logo to PDF)
  const handleStampImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dataUrl = URL.createObjectURL(file);
    uploadedBlobUrlsRef.current.push(dataUrl);
    const { dimensions, canRenderAsImg } = await probeImageDimensions(dataUrl, file.name);
    const id = `stamp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const stampItem: WorkspaceFileItem = {
      id,
      name: file.name,
      kind: 'image',
      sizeBytes: file.size,
      rawBytes: bytes,
      imageDataUrl: dataUrl,
      canRenderAsImg,
      dimensions,
    };
    e.target.value = '';
    setStampImages((prev) => [stampItem, ...prev]);
    setSelectedStampImageId(stampItem.id);
    const skipHeavyBytes = file.size > 2 * 1024 * 1024;
    setImportedHistory((prev) => [
      {
        id: `imp-${id}`,
        name: file.name,
        kind: 'image',
        sizeBytes: file.size,
        uploadedAt: new Date().toTimeString().slice(0, 8),
        dimensions,
        bytes: skipHeavyBytes ? new Uint8Array() : bytes,
        imageDataUrl: dataUrl,
        sourceToolId: 'pdf-42-add-image',
        sourceToolName: 'PDF #42 Add Image (Stamp Asset)',
      },
      ...prev.slice(0, 19),
    ]);
  };

  // Multi-File Selection & Reorder Helpers scoped to activeTool.id
  const handleToggleSelectFile = (fileItem: WorkspaceFileItem) => {
    const tid = activeTool.id;
    setActiveFileIdByToolId((prev) => ({ ...prev, [tid]: fileItem.id }));
    setSelectedIdsByToolId((prev) => {
      const cur = prev[tid] || [];
      if (cur.includes(fileItem.id)) {
        return { ...prev, [tid]: cur.filter((id) => id !== fileItem.id) };
      }
      return { ...prev, [tid]: [...cur, fileItem.id] };
    });
  };

  const handleMoveSelectedFile = (fileId: string, direction: 'up' | 'down') => {
    const tid = activeTool.id;
    triggerNativeHaptic('tick');
    setFilesByToolId((prev) => {
      const list = prev[tid] || [];
      const idx = list.findIndex((f) => f.id === fileId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= list.length) return prev;
      const copy = [...list];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return { ...prev, [tid]: copy };
    });
    setSelectedIdsByToolId((prev) => {
      const list = prev[tid] || [];
      const idx = list.indexOf(fileId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= list.length) return prev;
      const copy = [...list];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return { ...prev, [tid]: copy };
    });
  };

  const handleReorderToolFiles = (fromIdx: number, toIdx: number) => {
    const tid = activeTool.id;
    if (fromIdx === toIdx) return;
    triggerNativeHaptic('tick');
    setFilesByToolId((prev) => {
      const list = prev[tid] || [];
      if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length) return prev;
      const copy = [...list];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      const reorderedIds = new Set(copy.map((f) => f.id));
      setSelectedIdsByToolId((sprev) => {
        const curSel = new Set(sprev[tid] || []);
        const orderedSel = copy.filter((f) => curSel.has(f.id) || reorderedIds.has(f.id) && curSel.has(f.id)).map((f) => f.id);
        return { ...sprev, [tid]: orderedSel };
      });
      return { ...prev, [tid]: copy };
    });
  };

  const handleJumpToCompressForLargeFile = () => {
    if (!toolActiveFile) return;
    const compressId = activeSection === 'pdf' ? 'pdf-46-compress' : 'img-7-resize-bytes';
    const target = [...PDF_TOOLS, ...IMAGE_TOOLS].find((t) => t.id === compressId);
    if (!target) return;
    const clonedId = `${toolActiveFile.id}-opt-${Date.now()}`;
    const clonedItem: WorkspaceFileItem = { ...toolActiveFile, id: clonedId };
    setFilesByToolId((prev) => ({ ...prev, [target.id]: [clonedItem] }));
    setSelectedIdsByToolId((prev) => ({ ...prev, [target.id]: [clonedId] }));
    setActiveFileIdByToolId((prev) => ({ ...prev, [target.id]: clonedId }));
    setApprovedOutputByToolId((prev) => ({ ...prev, [target.id]: false }));
    setResultByToolId((prev) => {
      const copy = { ...prev };
      delete copy[target.id];
      return copy;
    });
    setIndividualFilesByToolId((prev) => {
      const copy = { ...prev };
      delete copy[target.id];
      return copy;
    });
    handleSelectTool(target);
    pushToast(`Loaded ${toolActiveFile.name} into ${target.name} to optimize size`, 'info');
  };

  const handleRemoveToolFile = (fileId: string) => {
    const tid = activeTool.id;
    setFilesByToolId((prev) => {
      const remaining = (prev[tid] || []).filter((f) => f.id !== fileId);
      setActiveFileIdByToolId((aprev) => ({
        ...aprev,
        [tid]: aprev[tid] === fileId ? remaining[0]?.id || null : aprev[tid],
      }));
      if (
        remaining.length === 0 &&
        (tid === 'pdf-27-html-to-pdf' || tid === 'pdf-29-markdown-to-pdf' || tid === 'pdf-30-text-to-pdf')
      ) {
        setParamsByToolId((pp) => ({
          ...pp,
          [tid]: { ...(pp[tid] || buildDefaultParams(activeTool)), inputMode: 'paste' },
        }));
      }
      return { ...prev, [tid]: remaining };
    });
    setSelectedIdsByToolId((prev) => ({
      ...prev,
      [tid]: (prev[tid] || []).filter((id) => id !== fileId),
    }));
    setApprovedOutputByToolId((prev) => ({ ...prev, [tid]: false }));
    setLiveImagePreviewByToolId((prev) => {
      const copy = { ...prev };
      delete copy[tid];
      return copy;
    });
  };

  const handleClearToolFiles = () => {
    const tid = activeTool.id;
    setFileMismatchHint((cur) => (cur?.sourceToolId === tid ? null : cur));
    if (
      tid === 'pdf-27-html-to-pdf' ||
      tid === 'pdf-29-markdown-to-pdf' ||
      tid === 'pdf-30-text-to-pdf'
    ) {
      setParamsByToolId((prev) => ({
        ...prev,
        [tid]: { ...(prev[tid] || buildDefaultParams(activeTool)), inputMode: 'paste' },
      }));
    }
    const removedIds = new Set((filesByToolId[tid] || []).map((f) => f.id));
    setFilesByToolId((prev) => ({ ...prev, [tid]: [] }));
    setSelectedIdsByToolId((prev) => ({ ...prev, [tid]: [] }));
    setActiveFileIdByToolId((prev) => ({ ...prev, [tid]: null }));
    setBatchQueueStatusByFileId((prev) => {
      const next = { ...prev };
      removedIds.forEach((id) => delete next[id]);
      return next;
    });
    setApprovedOutputByToolId((prev) => ({ ...prev, [tid]: false }));
    setTabSlideDir(-1);
    setInToolViewTab('settings');
    setOutputFilenameEdit('');
    setResultByToolId((prev) => {
      const copy = { ...prev };
      delete copy[tid];
      return copy;
    });
    setIndividualFilesByToolId((prev) => {
      const copy = { ...prev };
      delete copy[tid];
      return copy;
    });
    setLiveImagePreviewByToolId((prev) => {
      const copy = { ...prev };
      delete copy[tid];
      return copy;
    });
  };

  const handleQuickClearQueue = () => {
    const count = toolFiles.length;
    handleClearToolFiles();
    if (count > 0) {
      pushToast(`Quick-cleared ${count} queued file(s) from ${activeTool.name}`, 'info');
    }
  };

  const handleSwitchStepTab = (nextTab: 'settings' | 'output') => {
    const order = { settings: 0, output: 1 } as const;
    setTabSlideDir(order[nextTab] >= order[inToolViewTab] ? 1 : -1);
    setInToolViewTab(nextTab);
  };

  const revokeTempPreviewUrls = () => {
    if (tempPreviewBlobUrlsRef.current.length > 0) {
      tempPreviewBlobUrlsRef.current.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore revoke error
        }
      });
      tempPreviewBlobUrlsRef.current = [];
    }
  };

  const handleCancelProcessing = () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    revokeTempPreviewUrls();
    setIsProcessing(false);
    setWorkerProgress(0);
    setBatchQueueStatusByFileId((prev) => {
      const next = { ...prev };
      toolFiles.forEach((f) => {
        if (next[f.id] === 'processing') next[f.id] = 'queued';
      });
      return next;
    });
    setTabSlideDir(-1);
    setInToolViewTab('settings');
    triggerNativeHaptic('tap');
    pushToast('Processing canceled', 'info');
  };

  const buildEffectivePdfParams = (
    toolId: string,
    rawParams: Record<string, any>
  ): Record<string, any> => {
    let stampImageBytes: Uint8Array | undefined;
    if (toolId === 'pdf-42-add-image') {
      const chosenStamp =
        stampImages.find((s) => s.id === selectedStampImageId) || stampImages[0];
      if (chosenStamp?.rawBytes && chosenStamp.rawBytes.byteLength > 0) {
        stampImageBytes = chosenStamp.rawBytes;
      } else if (chosenStamp?.imageDataUrl && chosenStamp.imageDataUrl.startsWith('data:')) {
        stampImageBytes = dataUrlToUint8Array(chosenStamp.imageDataUrl);
      }
    }
    return normalizePdfToolParams(toolId, rawParams, {
      stampImageBytes,
      auditLogs,
    });
  };

  const handleRunActiveTool = async () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
    }
    const controller = new AbortController();
    activeAbortRef.current = controller;

    const t0 = performance.now();
    const tid = activeTool.id;
    setIsProcessing(true);
    setWorkerProgress(12);
    setErrorMessage(null);

    if (completionAlertsEnabled && getNotificationPermissionState() === 'default') {
      void requestCompletionNotificationPermission();
    }

    try {
      const nowTime = new Date().toTimeString().slice(0, 8);
      if (activeTool.studio === 'pdf') {
        const orderedSelectedItems: WorkspaceFileItem[] = [];
        for (const id of toolSelectedIds) {
          const found = toolFiles.find((w) => w.id === id);
          if (found) orderedSelectedItems.push(found);
        }
        if (orderedSelectedItems.length === 0 && toolActiveFile) {
          orderedSelectedItems.push(toolActiveFile);
        }

        const isDirectInputTool = DIRECT_INPUT_PDF_TOOL_IDS.has(tid);
        if (!isDirectInputTool && orderedSelectedItems.length === 0) {
          throw new Error(
            `No input file uploaded for "${activeTool.name}". Please upload a file first.`
          );
        }

        if (orderedSelectedItems.length > 0) {
          setBatchQueueStatusByFileId((prev) => {
            const next = { ...prev };
            orderedSelectedItems.forEach((it) => {
              next[it.id] = 'processing';
            });
            return next;
          });
        }

        const selectedFilesPayload: InputFilePayload[] = orderedSelectedItems.map((item) => ({
          name: item.name,
          bytes: item.pdfBytes || item.rawBytes || new Uint8Array(),
          text: item.text,
        }));

        const effectiveParams = buildEffectivePdfParams(tid, toolParams);

        if (controller.signal.aborted) return;
        const rawRes = await executePdfStudioTool(tid, selectedFilesPayload, effectiveParams);
        if (controller.signal.aborted) return;

        const appliedName = applyOutputFilenameRule(
          rawRes.fileName,
          selectedFilesPayload[0]?.name,
          activeTool,
          outputFilenameRule,
          `${rawRes.pageCount}p`
        );
        const res: PdfExecutionResult = { ...rawRes, fileName: appliedName };

        const totalInputBytes = selectedFilesPayload.reduce(
          (acc, f) => acc + f.bytes.byteLength,
          0
        );
        const inputNamesLabel =
          selectedFilesPayload.length === 0
            ? 'Direct Studio Text / URL Input'
            : selectedFilesPayload.length > 1
            ? `${selectedFilesPayload[0].name} (+${selectedFilesPayload.length - 1} more)`
            : selectedFilesPayload[0].name;
        const elapsedMs = Math.max(8, Math.round(performance.now() - t0));

        setWorkerProgress(100);
        setResultByToolId((prev) => ({ ...prev, [tid]: { pdf: res } }));
        setIndividualFilesByToolId((prev) => ({
          ...prev,
          [tid]: res.individualFiles || [],
        }));
        if (tid === 'pdf-53-auto-rename') {
          setOutputFilenameEdit(res.fileName);
        }

        if (res.fileName.toLowerCase().endsWith('.zip') || res.mimeType.includes('zip')) {
          try {
            const loadedZip = await JSZip.loadAsync(res.outputBytes);
            const entries: { name: string; sizeBytes: number; bytes: Uint8Array }[] = [];
            for (const [entryName, zipObj] of Object.entries(loadedZip.files)) {
              if (!zipObj.dir) {
                const raw = await zipObj.async('uint8array');
                entries.push({ name: entryName, sizeBytes: raw.byteLength, bytes: raw });
              }
            }
            setZipEntriesByToolId((prev) => ({ ...prev, [tid]: entries }));
          } catch {
            setZipEntriesByToolId((prev) => ({ ...prev, [tid]: [] }));
          }
        } else {
          setZipEntriesByToolId((prev) => ({ ...prev, [tid]: [] }));
        }

        if (orderedSelectedItems.length > 0) {
          setBatchQueueStatusByFileId((prev) => {
            const next = { ...prev };
            orderedSelectedItems.forEach((it) => {
              next[it.id] = 'ready';
            });
            return next;
          });
        }

        setCompletedOutputs((prev) => [
          {
            id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fileName: res.fileName,
            mimeType: res.mimeType,
            outputBytes: res.outputBytes,
            sizeBytes: res.outputBytes.byteLength,
            completedAt: nowTime,
            studio: 'PDF',
            toolNumber: activeTool.number,
            toolName: activeTool.name,
            pageCount: res.pageCount,
            previewText: res.previewText,
            summary: res.summary,
          },
          ...prev,
        ]);

        setAuditLogs((prev) => [
          {
            id: `log-${Date.now()}`,
            timestamp: nowTime,
            studio: 'PDF',
            toolNumber: activeTool.number,
            toolName: activeTool.name,
            inputName: inputNamesLabel,
            inputBytes: totalInputBytes,
            outputName: res.fileName,
            outputBytes: res.outputBytes.byteLength,
            durationMs: elapsedMs,
            status: 'Completed',
          },
          ...prev,
        ]);

        sendCompletionNotification({
          studio: 'PDF',
          toolName: activeTool.name,
          fileName: res.fileName,
          isMultiFile: selectedFilesPayload.length > 1 || (res.individualFiles?.length || 0) > 1,
          enabledByUser: completionAlertsEnabled,
        });
        if (completionAlertsEnabled || (res.individualFiles?.length || 0) > 1) {
          pushToast(
            `FileWorks — Ready: ${res.fileName}`,
            'success'
          );
        }
      } else {
        const isStandalone = STANDALONE_IMAGE_TOOL_IDS.has(tid);
        const orderedImages: WorkspaceFileItem[] = [];
        for (const id of toolSelectedIds) {
          const found = toolFiles.find((w) => w.id === id);
          if (found) orderedImages.push(found);
        }
        if (orderedImages.length === 0 && toolActiveFile) {
          orderedImages.push(toolActiveFile);
        }

        if (!isStandalone && orderedImages.length === 0) {
          throw new Error(
            `No image uploaded for "${activeTool.name}". Please upload an image first.`
          );
        }

        const primaryImage = orderedImages[0];
        const srcDataUrl = primaryImage?.imageDataUrl || '';
        const srcName = primaryImage?.name || 'generated';
        const effectiveParams: Record<string, any> = {
          ...toolParams,
          rawBytes: primaryImage?.rawBytes,
        };
        const additionalImages: AdditionalImageInput[] = orderedImages.slice(1).map((item) => ({
          name: item.name,
          dataUrl: item.imageDataUrl || '',
        }));

        if (orderedImages.length > 0) {
          setBatchQueueStatusByFileId((prev) => {
            const next = { ...prev };
            orderedImages.forEach((it) => {
              next[it.id] = 'processing';
            });
            return next;
          });
        }

        if (controller.signal.aborted) return;
        const rawImgRes = await executeImageStudioTool(
          tid,
          srcDataUrl,
          srcName,
          effectiveParams,
          (pct) => {
            if (!controller.signal.aborted) setWorkerProgress(pct);
          },
          additionalImages
        );
        if (controller.signal.aborted) return;

        const appliedImgName = applyOutputFilenameRule(
          rawImgRes.fileName,
          primaryImage?.name,
          activeTool,
          outputFilenameRule,
          `${rawImgRes.width}x${rawImgRes.height}`
        );
        const res: ImageExecutionResult = { ...rawImgRes, fileName: appliedImgName };

        const isRenderableVisualOutput =
          res.mimeType.startsWith('image/') &&
          !res.fileName.endsWith('.json') &&
          !res.fileName.endsWith('.enc') &&
          !res.fileName.endsWith('.zip') &&
          !res.fileName.endsWith('.pdf');
        const isCompareSupportedTool = BEFORE_AFTER_COMPARE_TOOL_IDS.has(tid);
        setShowCompareCurtain(
          Boolean(
            isCompareSupportedTool &&
              primaryImage?.canRenderAsImg &&
              isRenderableVisualOutput
          )
        );

        const elapsedMs = Math.max(12, Math.round(performance.now() - t0));
        const inputBytesTotal = orderedImages.reduce((acc, it) => acc + it.sizeBytes, 0);
        const inputNamesLabel =
          orderedImages.length === 0
            ? 'Standalone Parameter Generator'
            : orderedImages.length > 1
            ? `${orderedImages[0].name} (+${orderedImages.length - 1} more)`
            : orderedImages[0].name;

        setWorkerProgress(100);
        setResultByToolId((prev) => ({ ...prev, [tid]: { image: res } }));
        setIndividualFilesByToolId((prev) => ({
          ...prev,
          [tid]: res.individualFiles || [],
        }));

        if (res.fileName.toLowerCase().endsWith('.zip') || res.mimeType.includes('zip')) {
          try {
            const loadedZip = await JSZip.loadAsync(res.outputBytes);
            const entries: { name: string; sizeBytes: number; bytes: Uint8Array }[] = [];
            for (const [entryName, zipObj] of Object.entries(loadedZip.files)) {
              if (!zipObj.dir) {
                const raw = await zipObj.async('uint8array');
                entries.push({ name: entryName, sizeBytes: raw.byteLength, bytes: raw });
              }
            }
            setZipEntriesByToolId((prev) => ({ ...prev, [tid]: entries }));
          } catch {
            setZipEntriesByToolId((prev) => ({ ...prev, [tid]: [] }));
          }
        } else {
          setZipEntriesByToolId((prev) => ({ ...prev, [tid]: [] }));
        }

        if (orderedImages.length > 0) {
          setBatchQueueStatusByFileId((prev) => {
            const next = { ...prev };
            orderedImages.forEach((it) => {
              next[it.id] = 'ready';
            });
            return next;
          });
        }

        setCompletedOutputs((prev) => [
          {
            id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fileName: res.fileName,
            mimeType: res.mimeType,
            outputBytes: res.outputBytes,
            sizeBytes: res.outputBytes.byteLength,
            completedAt: nowTime,
            studio: 'IMAGE',
            toolNumber: activeTool.number,
            toolName: activeTool.name,
            imageDataUrl: res.mimeType.startsWith('image/') ? res.outputDataUrl : undefined,
            summary: res.summary,
          },
          ...prev,
        ]);

        setAuditLogs((prev) => [
          {
            id: `log-${Date.now()}`,
            timestamp: nowTime,
            studio: 'IMAGE',
            toolNumber: activeTool.number,
            toolName: activeTool.name,
            inputName: inputNamesLabel,
            inputBytes: inputBytesTotal,
            outputName: res.fileName,
            outputBytes: res.outputBytes.byteLength,
            durationMs: elapsedMs,
            status: 'Completed',
          },
          ...prev,
        ]);

        sendCompletionNotification({
          studio: 'IMAGE',
          toolName: activeTool.name,
          fileName: res.fileName,
          isMultiFile: orderedImages.length > 1 || (res.individualFiles?.length || 0) > 1,
          enabledByUser: completionAlertsEnabled,
        });
        if (completionAlertsEnabled || (res.individualFiles?.length || 0) > 1) {
          pushToast(
            `FileWorks — Ready: ${res.fileName}`,
            'success'
          );
        }
      }

      setApprovedOutputByToolId((prev) => ({ ...prev, [tid]: true }));
      setRunCompletedFlash(true);
      triggerNativeHaptic('success');
      handleSwitchStepTab('output');
      window.setTimeout(() => setRunCompletedFlash(false), 2200);

      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setTimeout(() => {
          outputBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 120);
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      triggerNativeHaptic('warning');
      setBatchQueueStatusByFileId((prev) => {
        const next = { ...prev };
        toolFiles.forEach((f) => {
          if (next[f.id] === 'processing') next[f.id] = 'error';
        });
        return next;
      });
      setErrorMessage(err?.message || 'An unexpected error occurred while processing.');
    } finally {
      if (!controller.signal.aborted) {
        setIsProcessing(false);
      }
    }
  };

  const triggerDownloadBytes = (fileName: string, mimeType: string, bytes: Uint8Array) => {
    if (!requireAuthForAction('download or export files')) return;
    void saveBytesNativelyOrDownload(fileName, mimeType, bytes).then((outcome) => {
      if (outcome.ok && outcome.mode === 'android-downloads' && outcome.savedLocation) {
        pushToast(`Saved ${fileName} to ${outcome.savedLocation}`, 'success');
      }
    });
  };

  const handleDownloadOutput = () => {
    if (activeSection === 'pdf' && toolPdfResult) {
      const effectiveName =
        activeTool.id === 'pdf-53-auto-rename' && outputFilenameEdit.trim()
          ? (outputFilenameEdit.trim().toLowerCase().endsWith('.pdf')
              ? outputFilenameEdit.trim()
              : `${outputFilenameEdit.trim()}.pdf`)
          : toolPdfResult.fileName;
      triggerDownloadBytes(
        effectiveName,
        toolPdfResult.mimeType,
        toolPdfResult.outputBytes
      );
    } else if (activeSection === 'image' && toolImageResult) {
      triggerDownloadBytes(
        toolImageResult.fileName,
        toolImageResult.mimeType,
        toolImageResult.outputBytes
      );
    }
  };

  // Part 2 Function 2: Batch Multi-File Individual ZIP Exporter
  const handleBatchExportQueueFiles = async () => {
    if (!requireAuthForAction('batch process and export queued files')) return;
    const selected = toolFiles.filter((f) => toolSelectedIds.includes(f.id));
    const queue = selected.length > 0 ? selected : toolFiles;
    if (queue.length === 0) {
      pushToast('Add at least one file to the queue first.', 'warning');
      return;
    }

    setIsProcessing(true);
    setWorkerProgress(5);
    setErrorMessage(null);
    const tid = activeTool.id;

    try {
      const zip = new JSZip();
      for (let idx = 0; idx < queue.length; idx++) {
        const item = queue[idx];
        setBatchQueueStatusByFileId((prev) => ({ ...prev, [item.id]: 'processing' }));
        setWorkerProgress(Math.round(((idx + 0.4) / queue.length) * 100));

        if (activeTool.studio === 'pdf') {
          const singleOut = await executePdfStudioTool(
            tid,
            [{ name: item.name, bytes: item.pdfBytes || item.rawBytes || new Uint8Array(), text: item.text }],
            buildEffectivePdfParams(tid, toolParams)
          );
          const finalName = applyOutputFilenameRule(
            singleOut.fileName,
            item.name,
            activeTool,
            outputFilenameRule,
            `${singleOut.pageCount}p`
          );
          zip.file(`${String(idx + 1).padStart(2, '0')}_${finalName}`, singleOut.outputBytes);
        } else {
          const singleImgOut = await executeImageStudioTool(
            tid,
            item.imageDataUrl || '',
            item.name,
            { ...toolParams, rawBytes: item.rawBytes },
            () => {},
            []
          );
          const finalName = applyOutputFilenameRule(
            singleImgOut.fileName,
            item.name,
            activeTool,
            outputFilenameRule,
            `${singleImgOut.width}x${singleImgOut.height}`
          );
          zip.file(`${String(idx + 1).padStart(2, '0')}_${finalName}`, singleImgOut.outputBytes);
        }

        setBatchQueueStatusByFileId((prev) => ({ ...prev, [item.id]: 'ready' }));
        setWorkerProgress(Math.round(((idx + 1) / queue.length) * 100));
      }

      const zipBytes = await zip.generateAsync({ type: 'uint8array' });
      const bundleName = `fileworks_batch_${activeTool.id}_${queue.length}_files.zip`;
      triggerDownloadBytes(bundleName, 'application/zip', zipBytes);
      pushToast(`Batch exported ${queue.length} processed files (${bundleName})`, 'success');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Batch export failed for one or more queued files.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Part 2 Function 4: Native Device Quick Share (Web Share API, strictly gated in Guest Mode)
  const handleShareOutput = async () => {
    if (!requireAuthForAction('share processed outputs')) return;
    const activeRes =
      activeSection === 'pdf' && toolPdfResult
        ? {
            fileName: toolPdfResult.fileName,
            mimeType: toolPdfResult.mimeType,
            bytes: toolPdfResult.outputBytes,
          }
        : activeSection === 'image' && toolImageResult
        ? {
            fileName: toolImageResult.fileName,
            mimeType: toolImageResult.mimeType,
            bytes: toolImageResult.outputBytes,
          }
        : null;
    if (!activeRes) return;

    try {
      const outcome = await shareFileNativelyOrWeb(
        activeRes.fileName,
        activeRes.mimeType,
        activeRes.bytes,
        `Processed with #${activeTool.number} ${activeTool.name} on FileWorks`
      );
      if (outcome === 'native-android' || outcome === 'web-files' || outcome === 'web-text') {
        triggerNativeHaptic('success');
        pushToast(`Shared "${activeRes.fileName}"`, 'success');
      } else if (outcome === 'unsupported') {
        await copyTextToClipboard(`${activeRes.fileName} (${(activeRes.bytes.byteLength / 1024).toFixed(1)} KB)`);
        pushToast('Native share unavailable — copied output summary to clipboard.', 'info');
      }
    } catch {
      pushToast('Quick Share canceled or unsupported on this device.', 'info');
    }
  };

  // Part 2 Function 1: Smart Universal File Drop & Auto-Tool Detection
  const handleSmartDropPickFiles = async (files: File[]) => {
    if (!files || files.length === 0) return;
    setIsSmartDropOpen(true);
    setSmartDropFiles(files);
    setSmartDropAnalyzing(true);
    try {
      const result = await analyzeDroppedFilesForRecommendations(files);
      setSmartDropAnalysis(result);
    } finally {
      setSmartDropAnalyzing(false);
    }
  };

  const handleLaunchRecommendedTool = async (tool: StudioTool) => {
    const filesToLoad = [...smartDropFiles];
    setIsSmartDropOpen(false);
    handleSelectTool(tool);
    if (filesToLoad.length > 0) {
      await processIncomingFiles(filesToLoad, tool);
      pushToast(`Pre-loaded ${filesToLoad.length} file(s) into #${tool.number} ${tool.name}`, 'success');
    }
  };

  // Part 2 Original Function A: Pre-Flight Privacy & Spec Audit
  const handleRunPreFlightAudit = async () => {
    if (!toolActiveFile) {
      pushToast('Upload a PDF or Image first to run the Pre-Flight Auditor.', 'info');
      return;
    }
    const raw = toolActiveFile.pdfBytes || toolActiveFile.rawBytes;
    if (!raw) return;
    const report = await runPreFlightAudit(
      toolActiveFile.name,
      raw,
      toolActiveFile.kind,
      toolActiveFile.dimensions
    );
    setPreFlightReport(report);
  };

  // Part 2 Function 3 & Original Functions B/C: Custom Named Presets & Portable Workspace Recipe
  const handleSaveNamedPreset = (name: string) => {
    if (!requireAuthForAction('save custom named presets')) return;
    const item: SavedNamedToolPreset = {
      id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      toolId: activeTool.id,
      name,
      updatedAt: new Date().toLocaleTimeString(),
      params: { ...toolParams },
    };
    setCustomNamedToolPresets((prev) => ({
      ...prev,
      [activeTool.id]: [item, ...(prev[activeTool.id] || []).slice(0, 9)],
    }));
    pushToast(`Saved preset "${name}" for #${activeTool.number} ${activeTool.name}`, 'success');
  };

  const handleApplyNamedPreset = (preset: SavedNamedToolPreset) => {
    setParamsByToolId((prev) => ({
      ...prev,
      [preset.toolId]: { ...preset.params },
    }));
    pushToast(`Applied preset "${preset.name}"`, 'success');
  };

  const handleDeleteNamedPreset = (presetId: string) => {
    if (!requireAuthForAction('delete saved presets')) return;
    setCustomNamedToolPresets((prev) => ({
      ...prev,
      [activeTool.id]: (prev[activeTool.id] || []).filter((p) => p.id !== presetId),
    }));
    pushToast('Removed saved preset', 'info');
  };

  const handleExportRecipe = () => {
    if (!requireAuthForAction('export workspace recipes')) return;
    const rawJson = buildWorkspaceRecipeJson({
      pinnedToolIds,
      customNamedToolPresets,
      customPipelinePresets,
      outputFilenameRule,
    });
    const bytes = new TextEncoder().encode(rawJson);
    triggerDownloadBytes(
      `fileworks_workspace_recipe_${new Date().toISOString().slice(0, 10)}.fileworks-recipe.json`,
      'application/json',
      bytes
    );
    pushToast('Exported portable Workspace Recipe Snapshot', 'success');
  };

  const handleImportRecipeFile = async (file: File) => {
    if (!requireAuthForAction('import workspace recipes')) return;
    try {
      const text = await file.text();
      const recipe = parseWorkspaceRecipeJson(text);
      setPinnedToolIds(recipe.pinnedToolIds);
      setCustomNamedToolPresets(recipe.customNamedToolPresets);
      setCustomPipelinePresets(recipe.customPipelinePresets);
      setOutputFilenameRule(recipe.outputFilenameRule);
      pushToast(`Imported Workspace Recipe (${recipe.pinnedToolIds.length} pinned tools)`, 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Unable to parse Workspace Recipe file.', 'warning');
    }
  };

  // 1-Click "Use Output as Input" Strictly Scoped to activeTool.id (Zero Cross-Tool Leakage)
  const handleUseOutputInCurrentTool = async () => {
    const tid = activeTool.id;
    if (activeSection === 'pdf' && toolPdfResult && toolPdfResult.mimeType === 'application/pdf') {
      const extractedText = await extractTextFromPdfBytes(toolPdfResult.outputBytes);
      const nextItem: WorkspaceFileItem = {
        id: `chained-${Date.now()}`,
        name: toolPdfResult.fileName,
        kind: 'pdf',
        sizeBytes: toolPdfResult.outputBytes.byteLength,
        pdfBytes: toolPdfResult.outputBytes,
        rawBytes: toolPdfResult.outputBytes,
        text: extractedText,
        pageCount: toolPdfResult.pageCount,
      };
      setFilesByToolId((prev) => ({
        ...prev,
        [tid]: isMultiFileToolId(tid) ? [...(prev[tid] || []), nextItem] : [nextItem],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [tid]: isMultiFileToolId(tid) ? [...(prev[tid] || []), nextItem.id] : [nextItem.id],
      }));
      setActiveFileIdByToolId((prev) => ({ ...prev, [tid]: nextItem.id }));
      setResultByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setIndividualFilesByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setZipEntriesByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setApprovedOutputByToolId((prev) => ({ ...prev, [tid]: false }));
      setOutputFilenameEdit('');
      setInToolViewTab('settings');
      pushToast(`Loaded "${nextItem.name}" as input in #${activeTool.number} ${activeTool.name}`, 'success');
    } else if (activeSection === 'image' && toolImageResult) {
      const canImg =
        toolImageResult.mimeType.startsWith('image/') &&
        toolImageResult.mimeType !== 'image/tiff';
      const nextItem: WorkspaceFileItem = {
        id: `chained-${Date.now()}`,
        name: toolImageResult.fileName,
        kind: 'image',
        sizeBytes: toolImageResult.outputBytes.byteLength,
        rawBytes: toolImageResult.outputBytes,
        imageDataUrl: toolImageResult.outputDataUrl,
        canRenderAsImg: canImg,
        dimensions: `${toolImageResult.width} × ${toolImageResult.height} px`,
      };
      setFilesByToolId((prev) => ({
        ...prev,
        [tid]: isMultiFileToolId(tid) ? [...(prev[tid] || []), nextItem] : [nextItem],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [tid]: isMultiFileToolId(tid) ? [...(prev[tid] || []), nextItem.id] : [nextItem.id],
      }));
      setActiveFileIdByToolId((prev) => ({ ...prev, [tid]: nextItem.id }));
      setResultByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setIndividualFilesByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setZipEntriesByToolId((prev) => {
        const copy = { ...prev };
        delete copy[tid];
        return copy;
      });
      setApprovedOutputByToolId((prev) => ({ ...prev, [tid]: false }));
      setInToolViewTab('settings');
      pushToast(`Loaded "${nextItem.name}" as input in #${activeTool.number} ${activeTool.name}`, 'success');
    }
  };

  // Explicit Cross-Tool Output Handoff & Tool-to-Tool Chaining ("Continue in Another Tool")
  const handleSendOutputToTool = async (overrideToolId?: string) => {
    const resolvedTargetId = overrideToolId ?? handoffTargetToolId;
    const destTool =
      resolvedTargetId === 'current'
        ? activeTool
        : [...PDF_TOOLS, ...IMAGE_TOOLS].find((t) => t.id === resolvedTargetId) || activeTool;

    if (activeSection === 'pdf' && toolPdfResult && toolPdfResult.mimeType === 'application/pdf') {
      const extractedText = await extractTextFromPdfBytes(toolPdfResult.outputBytes);
      const nextItem: WorkspaceFileItem = {
        id: `handoff-${Date.now()}`,
        name: toolPdfResult.fileName,
        kind: 'pdf',
        sizeBytes: toolPdfResult.outputBytes.byteLength,
        pdfBytes: toolPdfResult.outputBytes,
        rawBytes: toolPdfResult.outputBytes,
        text: extractedText,
        pageCount: toolPdfResult.pageCount,
      };
      setFilesByToolId((prev) => ({
        ...prev,
        [destTool.id]: isMultiFileToolId(destTool.id)
          ? [...(prev[destTool.id] || []), nextItem]
          : [nextItem],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [destTool.id]: isMultiFileToolId(destTool.id)
          ? [...(prev[destTool.id] || []), nextItem.id]
          : [nextItem.id],
      }));
      setActiveFileIdByToolId((prev) => ({ ...prev, [destTool.id]: nextItem.id }));
      setResultByToolId((prev) => {
        const copy = { ...prev };
        delete copy[destTool.id];
        return copy;
      });
      if (destTool.id !== activeTool.id) {
        handleSelectTool(destTool);
        pushToast(`Chained PDF output into #${destTool.number} ${destTool.name}`, 'success');
      }
    } else if (activeSection === 'image' && toolImageResult) {
      const canImg =
        toolImageResult.mimeType.startsWith('image/') &&
        toolImageResult.mimeType !== 'image/tiff';
      const nextItem: WorkspaceFileItem = {
        id: `handoff-${Date.now()}`,
        name: toolImageResult.fileName,
        kind: 'image',
        sizeBytes: toolImageResult.outputBytes.byteLength,
        rawBytes: toolImageResult.outputBytes,
        imageDataUrl: toolImageResult.outputDataUrl,
        canRenderAsImg: canImg,
        dimensions: `${toolImageResult.width} × ${toolImageResult.height} px`,
      };
      setFilesByToolId((prev) => ({
        ...prev,
        [destTool.id]: isMultiFileToolId(destTool.id)
          ? [...(prev[destTool.id] || []), nextItem]
          : [nextItem],
      }));
      setSelectedIdsByToolId((prev) => ({
        ...prev,
        [destTool.id]: isMultiFileToolId(destTool.id)
          ? [...(prev[destTool.id] || []), nextItem.id]
          : [nextItem.id],
      }));
      setActiveFileIdByToolId((prev) => ({ ...prev, [destTool.id]: nextItem.id }));
      setResultByToolId((prev) => {
        const copy = { ...prev };
        delete copy[destTool.id];
        return copy;
      });
      if (destTool.id !== activeTool.id) {
        handleSelectTool(destTool);
        pushToast(`Chained image output into #${destTool.number} ${destTool.name}`, 'success');
      }
    }
  };

  // Pipeline Isolated File Upload Handler
  const handleUploadPipelineFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    const added: PipelineInputFile[] = [];
    const imports: ImportedHistoryItem[] = [];
    const nowTime = new Date().toTimeString().slice(0, 8);

    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isImage =
        f.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp|svg|tiff?|heif|avif|jxl|ico|enc)$/i.test(f.name);
      const id = `pipefile-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;

      if (isImage) {
        const dataUrl = URL.createObjectURL(f);
        uploadedBlobUrlsRef.current.push(dataUrl);
        const { dimensions } = await probeImageDimensions(dataUrl, f.name);
        added.push({
          id,
          name: f.name,
          kind: 'image',
          bytes,
          sizeBytes: f.size,
          imageDataUrl: dataUrl,
        });
        const skipHeavyHistoryBytes = f.size > 2 * 1024 * 1024;
        imports.push({
          id: `imp-${id}`,
          name: f.name,
          kind: 'image',
          sizeBytes: f.size,
          uploadedAt: nowTime,
          dimensions,
          bytes: skipHeavyHistoryBytes ? new Uint8Array() : bytes,
          imageDataUrl: dataUrl,
          sourceToolId: 'pdf-57-pipelines',
          sourceToolName: 'Pipelines (#57 Input)',
        });
      } else {
        let pageCount = 1;
        let text = '';
        const header = new TextDecoder('latin1').decode(bytes.slice(0, 8));
        if (header.startsWith('%PDF-')) {
          try {
            const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
            pageCount = Math.max(1, doc.getPageCount());
          } catch {
            pageCount = 1;
          }
          text = '';
        } else {
          text = await extractTextFromAnyFile(f.name, bytes);
        }
        added.push({
          id,
          name: f.name,
          kind: 'pdf',
          bytes,
          sizeBytes: f.size,
          pageCount,
          text,
        });
        const skipHeavyHistoryBytes = f.size > 2 * 1024 * 1024;
        imports.push({
          id: `imp-${id}`,
          name: f.name,
          kind: 'pdf',
          sizeBytes: f.size,
          uploadedAt: nowTime,
          pageCount,
          bytes: skipHeavyHistoryBytes ? new Uint8Array() : bytes,
          text,
          sourceToolId: 'pdf-57-pipelines',
          sourceToolName: 'Pipelines (#57 Input)',
        });
      }
    }

    setErrorMessage(null);
    setPipelineFiles((prev) => [...prev, ...added]);
    setImportedHistory((prev) => [...imports, ...prev]);
  };

  // Customizable Sequential Pipeline Runner
  const handleExecutePipeline = async (steps: PipelineStepInstance[]) => {
    if (!requireAuthForAction('run pipelines and generate outputs')) return;
    setIsProcessing(true);
    setErrorMessage(null);
    const t0 = performance.now();

    if (completionAlertsEnabled && getNotificationPermissionState() === 'default') {
      void requestCompletionNotificationPermission();
    }

    try {
      if (pipelineFiles.length === 0) {
        throw new Error(
          'Please upload at least one PDF or Image file into the Pipeline Input area before running.'
        );
      }
      if (steps.length === 0) {
        throw new Error('Add at least one step to the pipeline before running.');
      }

      const primary = pipelineFiles[0];
      let currentBytes = primary.bytes;
      let currentName = primary.name;
      let currentMime = primary.kind === 'pdf' ? 'application/pdf' : 'image/png';
      let currentPageCount = primary.pageCount || 1;
      let currentPreviewText = primary.text || '';
      let currentImageDataUrl = primary.imageDataUrl || '';

      for (const stepInst of steps) {
        const { tool, params } = stepInst;
        if (tool.studio === 'pdf') {
          const expectsImageInput = tool.id === 'pdf-26-image-to-pdf';
          if (expectsImageInput && !currentMime.startsWith('image/') && !currentImageDataUrl) {
            throw new Error(
              `Pipeline step "${tool.name}" requires an image input from the previous step or upload.`
            );
          }
          let filesPayload: InputFilePayload[] = [
            { name: currentName, bytes: currentBytes, text: currentPreviewText },
          ];
          if (
            tool.id === 'pdf-1-merge' ||
            tool.id === 'pdf-52-compare' ||
            tool.id === 'pdf-54-overlay'
          ) {
            const restPdfs = pipelineFiles.slice(1).filter((f) => f.kind === 'pdf');
            if (restPdfs.length === 0 && tool.id !== 'pdf-54-overlay') {
              throw new Error(
                `Pipeline step "${tool.name}" requires at least 2 uploaded PDF files in Pipeline Input.`
              );
            }
            for (const extraPdf of restPdfs) {
              filesPayload.push({
                name: extraPdf.name,
                bytes: extraPdf.bytes,
                text: extraPdf.text,
              });
            }
          }

          const out = await executePdfStudioTool(
            tool.id,
            filesPayload,
            buildEffectivePdfParams(tool.id, params)
          );
          currentBytes = out.outputBytes;
          currentName = out.fileName;
          currentMime = out.mimeType;
          currentPageCount = out.pageCount;
          currentPreviewText = out.previewText || '';
          const firstImgPreview = out.individualFiles?.find((f) => f.mimeType.startsWith('image/') && f.previewUrl);
          if (firstImgPreview?.previewUrl) {
            currentImageDataUrl = firstImgPreview.previewUrl;
            currentBytes = firstImgPreview.bytes;
            currentName = firstImgPreview.fileName;
            currentMime = firstImgPreview.mimeType;
          }
        } else {
          if (!currentImageDataUrl || (currentMime !== '' && !currentMime.startsWith('image/') && !currentImageDataUrl)) {
            throw new Error(
              `Pipeline step "${tool.name}" requires an image input (previous step returned ${currentMime}).`
            );
          }
          const imgOut = await executeImageStudioTool(
            tool.id,
            currentImageDataUrl,
            currentName,
            { ...params, rawBytes: currentBytes },
            (pct) => setWorkerProgress(pct),
            pipelineFiles.slice(1).filter((f) => f.kind === 'image' && f.imageDataUrl).map((f) => ({
              name: f.name,
              dataUrl: f.imageDataUrl!,
            }))
          );
          currentImageDataUrl = imgOut.outputDataUrl;
          currentBytes = imgOut.outputBytes;
          currentName = imgOut.fileName;
          currentMime = imgOut.mimeType;
          currentPageCount = 1;
        }
      }

      const elapsed = Math.max(15, Math.round(performance.now() - t0));
      const nowTime = new Date().toTimeString().slice(0, 8);
      const summary = `Completed ${steps.length}-step custom pipeline (${steps
        .map((s) => s.tool.name)
        .join(' → ')}) in ${elapsed} ms. Output: ${currentName} (${(
        currentBytes.byteLength / 1024
      ).toFixed(1)} KB).`;

      const outputRecord: CompletedOutputHistoryItem = {
        id: `pipe-out-${Date.now()}`,
        fileName: currentName,
        mimeType: currentMime,
        outputBytes: currentBytes,
        sizeBytes: currentBytes.byteLength,
        completedAt: nowTime,
        studio: 'PIPELINE',
        toolNumber: 57,
        toolName: `Pipeline (${steps.length} steps)`,
        pageCount: currentPageCount,
        previewText: currentPreviewText || undefined,
        imageDataUrl: currentMime.startsWith('image/') ? currentImageDataUrl : undefined,
        summary,
      };

      setPipelineSummary(summary);
      setPipelineLastResult(outputRecord);
      setCompletedOutputs((prev) => [outputRecord, ...prev]);
      setAuditLogs((prev) => [
        {
          id: `pipe-${Date.now()}`,
          timestamp: nowTime,
          studio: 'PIPELINE',
          toolNumber: 57,
          toolName: `Pipeline (${steps.length} steps)`,
          inputName: primary.name,
          inputBytes: primary.sizeBytes,
          outputName: currentName,
          outputBytes: currentBytes.byteLength,
          durationMs: elapsed,
          status: 'Completed',
        },
        ...prev,
      ]);

      sendCompletionNotification({
        studio: 'PIPELINE',
        toolName: `Pipeline (${steps.length} steps)`,
        fileName: currentName,
        isMultiFile: pipelineFiles.length > 1,
        enabledByUser: completionAlertsEnabled,
      });
      pushToast(
        `FileWorks — Ready: Your processed pipeline output (${currentName}) is ready to download.`,
        'success'
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Pipeline execution failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Preview & Rehydration Handlers for History & Pipeline Outputs
  const resolveImportedHistoryBytes = async (item: ImportedHistoryItem): Promise<Uint8Array> => {
    if (item.bytes && item.bytes.byteLength > 0) return item.bytes;

    for (const list of Object.values(filesByToolId)) {
      const match = list.find(
        (f) =>
          f.name === item.name &&
          f.sizeBytes === item.sizeBytes &&
          ((f.pdfBytes && f.pdfBytes.byteLength > 0) || (f.rawBytes && f.rawBytes.byteLength > 0))
      );
      if (match) {
        return match.pdfBytes?.byteLength ? match.pdfBytes : match.rawBytes!;
      }
    }

    const stampMatch = stampImages.find(
      (f) => f.name === item.name && f.sizeBytes === item.sizeBytes && f.rawBytes && f.rawBytes.byteLength > 0
    );
    if (stampMatch?.rawBytes) return stampMatch.rawBytes;

    if (item.kind === 'image' && item.imageDataUrl) {
      try {
        const resp = await fetch(item.imageDataUrl);
        if (resp.ok) {
          return new Uint8Array(await resp.arrayBuffer());
        }
      } catch {
        // Ignore expired object URL
      }
    }

    return new Uint8Array();
  };

  const inferImportedMimeType = (item: ImportedHistoryItem): string => {
    const lower = item.name.toLowerCase();
    if (item.kind === 'pdf' && lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    if (lower.endsWith('.bmp')) return 'image/bmp';
    if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv') || lower.endsWith('.log')) {
      return 'text/plain;charset=utf-8';
    }
    return item.kind === 'pdf' ? 'application/pdf' : 'image/png';
  };

  const handleDownloadImportedItem = async (item: ImportedHistoryItem) => {
    if (!requireAuthForAction('download or export files')) return;
    let resolved = await resolveImportedHistoryBytes(item);
    if (resolved.byteLength === 0 && item.text && !item.name.toLowerCase().endsWith('.pdf')) {
      resolved = new TextEncoder().encode(item.text);
    }
    if (resolved.byteLength === 0) {
      pushToast(
        `Original file "${item.name}" (>2 MB) was evicted after reload to save storage. Please re-upload it directly.`,
        'warning'
      );
      return;
    }
    triggerDownloadBytes(item.name, inferImportedMimeType(item), resolved);
  };

  const handlePreviewImportedItem = async (item: ImportedHistoryItem) => {
    const resolvedBytes = await resolveImportedHistoryBytes(item);
    if (item.kind === 'pdf') {
      const header = new TextDecoder('latin1').decode(resolvedBytes.slice(0, 8));
      if (header.startsWith('%PDF-')) {
        await openFullScreenPdfModal(item.name, resolvedBytes);
        return;
      }
      setAssetPreviewModal({
        title: item.name,
        subtitle: `Imported Document (${item.sourceToolName})`,
        mimeType: 'text/plain',
        fileName: item.name,
        bytes: resolvedBytes,
        previewText:
          item.text ||
          (resolvedBytes.byteLength > 0
            ? new TextDecoder('utf-8', { fatal: false }).decode(resolvedBytes)
            : `Original binary (>2 MB) was evicted after reload to keep storage compact (${(item.sizeBytes / (1024 * 1024)).toFixed(2)} MB). Re-upload the PDF to preview pages.`),
      });
    } else {
      setAssetPreviewModal({
        title: item.name,
        subtitle: `Imported Image (${item.dimensions || 'Image Asset'})`,
        mimeType: inferImportedMimeType(item),
        fileName: item.name,
        bytes: resolvedBytes,
        imageDataUrl: item.imageDataUrl,
      });
    }
  };

  const handlePreviewCompletedItem = async (item: CompletedOutputHistoryItem) => {
    if (item.mimeType === 'application/pdf') {
      await openFullScreenPdfModal(item.fileName, item.outputBytes);
      return;
    }
    const textPreview =
      item.previewText ||
      (item.mimeType.startsWith('text/') ||
      item.mimeType.includes('json') ||
      item.mimeType.includes('xml') ||
      item.mimeType.includes('svg')
        ? new TextDecoder('utf-8', { fatal: false }).decode(item.outputBytes)
        : undefined);
    setAssetPreviewModal({
      title: item.fileName,
      subtitle: `${item.studio} #${item.toolNumber} ${item.toolName} · ${item.summary}`,
      mimeType: item.mimeType,
      fileName: item.fileName,
      bytes: item.outputBytes,
      imageDataUrl: item.imageDataUrl,
      previewText: textPreview,
    });
  };

  const loadWorkspaceItemIntoTool = async (
    targetTool: StudioTool,
    item: WorkspaceFileItem
  ) => {
    setFilesByToolId((prev) => ({
      ...prev,
      [targetTool.id]: isMultiFileToolId(targetTool.id)
        ? [...(prev[targetTool.id] || []), item]
        : [item],
    }));
    setSelectedIdsByToolId((prev) => ({
      ...prev,
      [targetTool.id]: isMultiFileToolId(targetTool.id)
        ? [...(prev[targetTool.id] || []), item.id]
        : [item.id],
    }));
    setActiveFileIdByToolId((prev) => ({ ...prev, [targetTool.id]: item.id }));
    setApprovedOutputByToolId((prev) => ({ ...prev, [targetTool.id]: false }));
    setResultByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });
    setIndividualFilesByToolId((prev) => {
      const copy = { ...prev };
      delete copy[targetTool.id];
      return copy;
    });
    if (
      targetTool.id === 'pdf-27-html-to-pdf' ||
      targetTool.id === 'pdf-29-markdown-to-pdf' ||
      targetTool.id === 'pdf-30-text-to-pdf'
    ) {
      setParamsByToolId((prev) => ({
        ...prev,
        [targetTool.id]: {
          ...(prev[targetTool.id] || buildDefaultParams(targetTool)),
          inputMode: 'file',
        },
      }));
    }
    setFileMismatchHint(null);
    setActiveSection(targetTool.studio === 'image' ? 'image' : 'pdf');
    handleSelectTool(targetTool);
    setViewMode('workbench');
    setInToolViewTab('settings');
    pushToast(`Loaded "${item.name}" into #${targetTool.number} ${targetTool.name}`, 'success');
  };

  const handleSendImportedToTool = async (
    item: ImportedHistoryItem,
    preferredTool?: StudioTool
  ) => {
    const fallbackTool =
      item.kind === 'image'
        ? preferredTool?.studio === 'image' || preferredTool?.id === 'pdf-26-image-to-pdf'
          ? preferredTool
          : IMAGE_TOOLS[0]
        : preferredTool && preferredTool.studio === 'pdf' && preferredTool.id !== 'pdf-26-image-to-pdf'
        ? preferredTool
        : PDF_TOOLS.find((t) => t.id === item.sourceToolId) || PDF_TOOLS[1] || PDF_TOOLS[0];
    if (!fallbackTool) return;
    const resolvedBytes = await resolveImportedHistoryBytes(item);
    if (item.kind === 'pdf' && resolvedBytes.byteLength === 0 && !item.text) {
      pushToast('Re-upload large PDF (>2 MB) directly; compact history keeps metadata only.', 'info');
      return;
    }
    if (item.kind === 'image' && resolvedBytes.byteLength === 0 && !item.imageDataUrl) {
      pushToast('Re-upload large image (>2 MB) directly; cached blob expired.', 'info');
      return;
    }
    const cloned: WorkspaceFileItem = {
      id: `recent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: item.name,
      kind: item.kind,
      sizeBytes: item.sizeBytes,
      rawBytes: resolvedBytes,
      pdfBytes: resolvedBytes,
      text: item.text,
      pageCount: item.pageCount,
      dimensions: item.dimensions,
      imageDataUrl: item.imageDataUrl,
      canRenderAsImg: Boolean(item.imageDataUrl),
    };
    await loadWorkspaceItemIntoTool(fallbackTool, cloned);
  };

  const handleSendCompletedToTool = async (item: CompletedOutputHistoryItem) => {
    const isPdfOut = item.mimeType === 'application/pdf';
    const isImgOut = item.mimeType.startsWith('image/');
    if (!isPdfOut && !isImgOut) return;
    const targetTool = isPdfOut
      ? PDF_TOOLS.find((t) => t.id === 'pdf-46-compress') || PDF_TOOLS[0]
      : IMAGE_TOOLS[0];
    if (!targetTool) return;
    let imgDataUrl = item.imageDataUrl;
    if (isImgOut && !imgDataUrl) {
      imgDataUrl = uint8ArrayToDataUrl(item.outputBytes, item.mimeType);
    }
    const extracted = isPdfOut ? await extractTextFromPdfBytes(item.outputBytes).catch(() => item.previewText || '') : undefined;
    const cloned: WorkspaceFileItem = {
      id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: item.fileName,
      kind: isPdfOut ? 'pdf' : 'image',
      sizeBytes: item.sizeBytes,
      rawBytes: item.outputBytes,
      pdfBytes: item.outputBytes,
      text: extracted,
      pageCount: item.pageCount,
      imageDataUrl: imgDataUrl,
      canRenderAsImg: isImgOut && item.mimeType !== 'image/tiff',
    };
    await loadWorkspaceItemIntoTool(targetTool, cloned);
  };

  const activeStudioCategories =
    activeSection === 'image'
      ? IMAGE_CATEGORIES
      : activeSection === 'extra'
      ? EXTRA_CATEGORIES
      : PDF_CATEGORIES;
  const activeStudioTools =
    activeSection === 'image'
      ? IMAGE_TOOLS
      : activeSection === 'extra'
      ? EXTRA_TOOLS
      : PDF_TOOLS;

  const handleStepTool = (delta: -1 | 1) => {
    if (activeStudioTools.length === 0) return;
    const curIdx = activeStudioTools.findIndex((t) => t.id === activeTool.id);
    const nextIdx =
      curIdx < 0
        ? 0
        : (curIdx + delta + activeStudioTools.length) % activeStudioTools.length;
    handleSelectTool(activeStudioTools[nextIdx]);
  };

  selectToolHandlerRef.current = handleSelectTool;
  togglePinHandlerRef.current = togglePinTool;

  const handleSelectToolStable = useCallback((tool: StudioTool) => {
    selectToolHandlerRef.current(tool);
  }, []);

  const togglePinToolStable = useCallback((toolId: string, e?: React.MouseEvent) => {
    togglePinHandlerRef.current(toolId, e);
  }, []);

  const filteredTools = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    return activeStudioTools.filter((tool) => {
      const matchesCat = selectedCategoryId === 'all' || tool.categoryId === selectedCategoryId;
      const matchesQuery =
        !q ||
        tool.name.toLowerCase().includes(q) ||
        tool.shortDesc.toLowerCase().includes(q) ||
        String(tool.number) === q;
      return matchesCat && matchesQuery;
    });
  }, [activeStudioTools, selectedCategoryId, sidebarQuery]);

  const isDirectPdfTool =
    activeSection === 'pdf' && DIRECT_INPUT_PDF_TOOL_IDS.has(activeTool.id);
  const isStandaloneImgTool =
    activeSection === 'image' && STANDALONE_IMAGE_TOOL_IDS.has(activeTool.id);

  const allStudioTools = useMemo(() => [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS], []);
  const allToolsById = useMemo(() => {
    const map = new Map<string, StudioTool>();
    for (const t of allStudioTools) map.set(t.id, t);
    return map;
  }, [allStudioTools]);
  const pinnedToolSet = useMemo(() => new Set(pinnedToolIds), [pinnedToolIds]);
  const pinnedToolsList = useMemo(
    () =>
      pinnedToolIds
        .map((id) => allToolsById.get(id))
        .filter((t): t is StudioTool => Boolean(t)),
    [pinnedToolIds, allToolsById]
  );

  // Render helper for tool list inside both desktop sidebar & mobile drawer (backed by React.memo SidebarToolRow)
  const renderToolListItems = () => (
    <>
      {pinnedToolsList.length > 0 && !sidebarQuery.trim() && (
        <div className="bg-amber-50/60 dark:bg-amber-950/20 border-b border-amber-200/70 dark:border-amber-900/40 py-1.5">
          <div className="px-3.5 py-1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-amber-700 dark:text-amber-400 font-bold">
            <span className="flex items-center gap-1">
              <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
              <span>Pinned Favorites ({pinnedToolsList.length})</span>
            </span>
          </div>
          {pinnedToolsList.map((tool) => (
            <SidebarToolRow
              key={`pinned-${tool.id}`}
              tool={tool}
              isSelected={activeTool.id === tool.id && viewMode === 'workbench'}
              isPinned={true}
              isPulsing={pinPulseToolId === tool.id}
              variant="pinned"
              activeSection={activeSection}
              onSelect={handleSelectToolStable}
              onTogglePin={togglePinToolStable}
            />
          ))}
        </div>
      )}

      {filteredTools.map((tool) => (
        <SidebarToolRow
          key={tool.id}
          tool={tool}
          isSelected={activeTool.id === tool.id && viewMode === 'workbench'}
          isPinned={pinnedToolSet.has(tool.id)}
          isPulsing={pinPulseToolId === tool.id}
          variant="catalog"
          activeSection={activeSection}
          onSelect={handleSelectToolStable}
          onTogglePin={togglePinToolStable}
        />
      ))}
    </>
  );

  const studioDockTabs: readonly LiquidGlassDockTab<ActiveSection>[] = [
    {
      id: 'pdf',
      icon: FileText,
      label: 'PDF',
      compactLabel: `PDF (${PDF_TOOLS.length})`,
      fullLabel: `PDF Studio (${PDF_TOOLS.length})`,
      pillClass: 'liquid-glass-pill-blue',
      activeTextClass: 'text-blue-700 dark:text-blue-50 font-bold',
    },
    {
      id: 'image',
      icon: ImageIcon,
      label: 'Image',
      compactLabel: `Image (${IMAGE_TOOLS.length})`,
      fullLabel: `Image Studio (${IMAGE_TOOLS.length})`,
      pillClass: 'liquid-glass-pill-indigo',
      activeTextClass: 'text-indigo-700 dark:text-indigo-50 font-bold',
    },
    {
      id: 'extra',
      icon: Calculator,
      label: 'Calc',
      compactLabel: `Calc (${EXTRA_TOOLS.length})`,
      fullLabel: `Calculator & Converter (${EXTRA_TOOLS.length})`,
      pillClass: 'liquid-glass-pill-emerald',
      activeTextClass: 'text-emerald-700 dark:text-emerald-50 font-bold',
    },
    {
      id: 'pipelines',
      icon: Layers,
      label: 'Flows',
      compactLabel: 'Pipelines',
      fullLabel: 'Pipelines (#57)',
      pillClass: 'liquid-glass-pill-blue',
      activeTextClass: 'text-blue-700 dark:text-blue-50 font-bold',
    },
    {
      id: 'system',
      icon: Activity,
      label: 'Logs',
      compactLabel: 'History',
      fullLabel: 'History & Logs',
      pillClass: 'liquid-glass-pill-blue',
      activeTextClass: 'text-blue-700 dark:text-blue-50 font-bold',
    },
  ];

  const activeCategoryMeta = activeStudioCategories.find((c) => c.id === selectedCategoryId) || null;

  const renderLiquidSidebarBody = (isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full min-h-0">
      {/* Top Brand Bar & Search Trigger */}
      <div className="px-3 py-2.5 border-b border-slate-200/75 dark:border-slate-800/80 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileWorksLogo size="sm" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold tracking-tight text-slate-900 dark:text-white font-display truncate">
                FileWorks
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {activeSection === 'extra'
                  ? `Calc (${EXTRA_TOOLS.length})`
                  : `${activeSection.toUpperCase()} (${activeStudioTools.length})`}
              </div>
            </div>
          </div>
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setIsMobileToolDrawerOpen(false)}
              aria-label="Close tool drawer"
              className="w-7 h-7 rounded-full glass-well text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center shrink-0 transition-colors tactile-press"
            >
              <X className="w-3.5 h-3.5 icon-spring" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(true)}
              aria-label="Collapse sidebar to icon rail"
              title="Collapse sidebar"
              data-testid="sidebar-collapse-toggle"
              className="w-7 h-7 rounded-full glass-well text-slate-500 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400 flex items-center justify-center shrink-0 transition-colors tactile-press"
            >
              <ChevronLeft className="w-3.5 h-3.5 icon-spring" />
            </button>
          )}
        </div>

        {/* Quick Command Trigger & Filter Input */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 liquid-input-shell glass-well rounded-xl flex items-center">
            <Search className="w-3.5 h-3.5 text-slate-400 ml-2.5 shrink-0" />
            <input
              type="text"
              value={sidebarQuery}
              onChange={(e) => setSidebarQuery(e.target.value)}
              placeholder={`Filter ${activeStudioTools.length} tools...`}
              aria-label="Filter tools in sidebar"
              className="w-full bg-transparent px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (isMobileDrawer) setIsMobileToolDrawerOpen(false);
              setIsSearchOpen(true);
            }}
            title="Open Command Palette (Cmd+K)"
            aria-label="Open Command Palette"
            className="px-2 py-1.5 glass-well hover:border-blue-500/60 rounded-xl text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-300 shrink-0 transition-colors"
          >
            ⌘K
          </button>
        </div>

        {/* Main Studio Collapsible Accordion Group */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setSidebarMainGroupOpen((o) => !o)}
            aria-expanded={sidebarMainGroupOpen}
            className="w-full flex items-center justify-between px-1 py-0.5 text-[10px] font-mono uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <span>Main Studios</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                sidebarMainGroupOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          <AnimatePresence initial={false}>
            {sidebarMainGroupOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="ml-2 pl-2 border-l border-slate-200/80 dark:border-slate-700/75 space-y-0.5 py-0.5">
                  {studioDockTabs.map((tab, idx) => {
                    const TabIcon = tab.icon;
                    const isSecActive = activeSection === tab.id;
                    return (
                      <motion.button
                        key={`sb-sec-${tab.id}`}
                        initial={{ opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: idx * 0.025, duration: 0.16 }}
                        type="button"
                        onClick={() => {
                          handleStudioSwitch(tab.id);
                          if (isMobileDrawer && (tab.id === 'pipelines' || tab.id === 'system')) {
                            setIsMobileToolDrawerOpen(false);
                          }
                        }}
                        className={`relative isolate w-full px-2.5 py-1.5 rounded-xl text-[11px] font-semibold flex items-center justify-between gap-2 transition-colors z-10 ${
                          isSecActive
                            ? tab.activeTextClass
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {isSecActive && (
                          <motion.span
                            layoutId={
                              isMobileDrawer ? 'drawer-studio-pill' : 'sidebar-studio-pill'
                            }
                            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                            className={`absolute inset-0 rounded-xl -z-10 pointer-events-none ${tab.pillClass}`}
                          />
                        )}
                        <span className="flex items-center gap-2 min-w-0">
                          <TabIcon className="w-3.5 h-3.5 shrink-0 icon-spring" />
                          <span className="truncate">{tab.compactLabel || tab.label}</span>
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Category Accordion + Horizontal Slide Sub-Panel */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => setSidebarCatsGroupOpen((o) => !o)}
              aria-expanded={sidebarCatsGroupOpen}
              className="flex items-center gap-1.5 px-1 py-0.5 text-[10px] font-mono uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <span>Categories</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  sidebarCatsGroupOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            <select
              aria-label="Select tool category"
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="max-w-[140px] glass-well rounded-lg px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200 focus:outline-none truncate"
            >
              <option value="all">All ({activeStudioTools.length})</option>
              {activeStudioCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  0{cat.index}. {cat.name}
                </option>
              ))}
            </select>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            {selectedCategoryId !== 'all' ? (
              <motion.div
                key={`subpanel-${selectedCategoryId}`}
                initial={{ opacity: 0, x: 14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-xl glass-well border border-blue-500/20"
              >
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full liquid-glass-pill-blue text-[10px] font-bold shrink-0 tactile-press"
                >
                  <ChevronLeft className="w-3 h-3" />
                  <span>Back</span>
                </button>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {activeCategoryMeta?.name || 'Category'}
                </span>
              </motion.div>
            ) : (
              sidebarCatsGroupOpen && (
                <motion.div
                  key="cats-list-overview"
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5"
                >
                  {activeStudioCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className="px-2 py-0.5 rounded-full glass-well hover:border-blue-500/60 text-[10px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors"
                    >
                      <span>{cat.name}</span>
                      <ChevronRight className="w-2.5 h-2.5 opacity-60" />
                    </button>
                  ))}
                </motion.div>
              )
            )}
          </AnimatePresence>
        </div>

        {(pinnedToolIds.length > 0 || recentToolIds.length > 0) && (
          <div className="pt-0.5 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Quick Access</span>
              <span>
                {pinnedToolIds.length > 0
                  ? `${pinnedToolIds.length} pinned`
                  : `${recentToolIds.length} recent`}
              </span>
            </div>
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              {[...pinnedToolIds, ...recentToolIds.filter((id) => !pinnedToolIds.includes(id))]
                .slice(0, 6)
                .map((qId) => {
                  const found = allToolsById.get(qId);
                  if (!found) return null;
                  const isPin = pinnedToolSet.has(found.id);
                  return (
                    <button
                      key={found.id}
                      type="button"
                      onClick={() => handleSelectToolStable(found)}
                      className={`px-2 py-0.5 text-[10px] font-mono rounded-full border whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors ${
                        activeTool.id === found.id
                          ? 'liquid-glass-pill-blue font-bold border-transparent'
                          : 'glass-well text-slate-600 dark:text-slate-300 hover:border-blue-500'
                      }`}
                    >
                      {isPin && <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />}
                      <span>#{found.number}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Tool List */}
      <div className="flex-1 independent-scroll py-1 pb-2">
        {renderToolListItems()}
      </div>

      {/* Synced 3-Way Liquid Theme Bubble & Clean Anchored User Profile Footer */}
      <div className="p-2.5 border-t border-slate-200/75 dark:border-slate-800/80 space-y-2 shrink-0 bg-slate-50/40 dark:bg-slate-950/30">
        <LiquidThemeBubbleSwitch
          variant="inline"
          showLabels
          themeMode={themeMode}
          onChangeThemeMode={handleChangeThemeMode}
          layoutId={isMobileDrawer ? 'drawer-theme-bubble' : 'sidebar-theme-bubble'}
          testIdPrefix={isMobileDrawer ? 'drawer-theme' : 'sidebar-theme'}
        />
        <button
          type="button"
          onClick={() => {
            if (isMobileDrawer) setIsMobileToolDrawerOpen(false);
            setIsSettingsOpen(true);
          }}
          className="w-full p-2 rounded-xl glass-well hover:border-blue-500/50 flex items-center justify-between gap-2 text-left transition-all group"
        >
          <div className="flex items-center gap-2 min-w-0">
            <UserAvatarBadge user={user} isGuest={isGuest} size="sm" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-900 dark:text-white truncate">
                {isGuest ? 'Guest Preview' : user?.displayName || 'Studio User'}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {isGuest ? 'Preview-Only Session' : user?.email}
              </div>
            </div>
          </div>
          <Settings className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 icon-gear-spin shrink-0" />
        </button>
      </div>
    </div>
  );

  const workspaceCacheStats = React.useMemo(() => {
    let tempBlobsCount = stampImages.length + tempPreviewBlobUrlsRef.current.length;
    let estimatedCacheBytes = 0;

    Object.values(filesByToolId).forEach((list) => {
      tempBlobsCount += list.length;
      list.forEach((f) => {
        estimatedCacheBytes += f.sizeBytes || 0;
      });
    });
    Object.values(individualFilesByToolId).forEach((list) => {
      tempBlobsCount += list.length;
      list.forEach((f) => {
        estimatedCacheBytes += f.sizeBytes || 0;
      });
    });
    Object.values(resultByToolId).forEach((res) => {
      if (res.pdf?.outputBytes) estimatedCacheBytes += res.pdf.outputBytes.byteLength;
      if (res.image?.outputBytes) estimatedCacheBytes += res.image.outputBytes.byteLength;
    });
    pipelineFiles.forEach((pf) => {
      tempBlobsCount += 1;
      estimatedCacheBytes += pf.sizeBytes || 0;
    });
    completedOutputs.forEach((c) => {
      estimatedCacheBytes += c.outputBytes?.byteLength || 0;
    });
    importedHistory.forEach((imp) => {
      estimatedCacheBytes += imp.bytes?.byteLength || 0;
    });

    const presetsCount =
      Object.values(customNamedToolPresets).reduce((acc, arr) => acc + arr.length, 0) +
      Object.keys(savedToolParamPresets).length +
      customPipelinePresets.length;

    return {
      tempBlobsCount,
      estimatedCacheBytes,
      historyCount: importedHistory.length + completedOutputs.length + auditLogs.length,
      presetsCount,
    };
  }, [
    filesByToolId,
    individualFilesByToolId,
    resultByToolId,
    pipelineFiles,
    completedOutputs,
    importedHistory,
    auditLogs.length,
    stampImages.length,
    customNamedToolPresets,
    savedToolParamPresets,
    customPipelinePresets.length,
  ]);

  // Debounced reactive preview effect for non-interactive Format 2 image visual tools
  useEffect(() => {
    if (
      activeSection !== 'image' ||
      inToolViewTab !== 'settings' ||
      !LIVE_DEBOUNCED_IMAGE_PREVIEW_IDS.has(activeTool.id) ||
      !toolActiveFile?.canRenderAsImg ||
      !toolActiveFile.imageDataUrl
    ) {
      return;
    }

    const controller = new AbortController();
    const tid = activeTool.id;
    const fileId = toolActiveFile.id;
    const srcUrl = toolActiveFile.imageDataUrl;
    const fileName = toolActiveFile.name;
    const paramsCopy = { ...toolParams };

    const timer = window.setTimeout(async () => {
      try {
        let proxyUrl = scaledPreviewCacheRef.current[fileId];
        if (!proxyUrl) {
          proxyUrl = await createScaledPreviewDataUrl(srcUrl, 420);
          scaledPreviewCacheRef.current[fileId] = proxyUrl;
        }
        if (controller.signal.aborted) return;
        const previewRes = await executeImageStudioTool(
          tid,
          proxyUrl,
          fileName,
          paramsCopy,
          undefined,
          []
        );
        if (controller.signal.aborted) return;
        setLiveImagePreviewByToolId((prev) => ({
          ...prev,
          [tid]: previewRes,
        }));
      } catch {
        // non-blocking preview fallback
      }
    }, 110);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    activeSection,
    inToolViewTab,
    activeTool.id,
    toolActiveFile?.id,
    toolActiveFile?.imageDataUrl,
    toolParams,
  ]);

  const handleCleanTemporaryWorkspaceCache = () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    tempPreviewBlobUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore revoke failure
      }
    });
    tempPreviewBlobUrlsRef.current = [];
    setFilesByToolId({});
    setSelectedIdsByToolId({});
    setActiveFileIdByToolId({});
    setApprovedOutputByToolId({});
    setResultByToolId({});
    setIndividualFilesByToolId({});
    setLiveImagePreviewByToolId({});
    setPdfStagePageByToolId({});
    setZipEntriesByToolId({});
    setStampImages([]);
    setSelectedStampImageId('');
    setImportedHistory([]);
    setCompletedOutputs([]);
    setAuditLogs([]);
    setPipelineFiles([]);
    setPipelineSummary(null);
    setPipelineLastResult(null);
    setBatchQueueStatusByFileId({});
    setPdfPreviewUrl(null);
    setPdfViewerModal(null);
    setAssetPreviewModal(null);
    setIsProcessing(false);
    setWorkerProgress(0);
    setInToolViewTab('settings');
    pushToast('Workspace temporary cache & blobs cleaned', 'success');
  };

  const revealClipStyle: React.CSSProperties | undefined =
    revealStage === 'done'
      ? undefined
      : {
          clipPath:
            revealStage === 'splash'
              ? `circle(0px at ${revealAnchor.x}px ${revealAnchor.y}px)`
              : `circle(${revealAnchor.radiusPx}px at ${revealAnchor.x}px ${revealAnchor.y}px)`,
          transition:
            revealStage === 'flying'
              ? 'clip-path 520ms cubic-bezier(0.22, 1, 0.36, 1)'
              : 'none',
        };

  if (authLoading || (!user && !isGuest)) {
    return (
      <div className="h-[100dvh] max-h-[100dvh] w-full overflow-hidden relative bg-[#f6f8fb] dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
        <div className="studio-backdrop" />
        <LogoRadialRevealOverlay
          stage={revealStage}
          anchorX={revealAnchor.x}
          anchorY={revealAnchor.y}
          anchorScale={revealAnchor.scale}
          onFinish={finishRadialReveal}
        />
        <div
          style={revealClipStyle}
          className={`${
            revealStage !== 'done' ? 'radial-reveal-surface ' : ''
          }h-[100dvh] max-h-[100dvh] w-full overflow-hidden`}
        >
          {authLoading ? (
            <div className="h-full flex items-center justify-center relative">
              <div className="glass-card rounded-2xl px-8 py-7 flex flex-col items-center gap-3.5">
                <span data-reveal-emblem="loading" className="inline-flex shrink-0">
                  <FileWorksLogo size="lg" isLoading animateEntrance />
                </span>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Initializing FileWorks Security Gate...
                </div>
              </div>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {!onboardingCompletedThisSession ? (
                <OnboardingFlow
                  key="onboarding-stage"
                  onComplete={markOnboardingCompleted}
                />
              ) : (
                <motion.div
                  key="auth-gate-stage"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full w-full"
                >
                  <AuthModal
                    mode="fullscreen-gate"
                    isDark={isDark}
                    themeMode={themeMode}
                    onChangeThemeMode={handleChangeThemeMode}
                    onToggleTheme={handleCycleThemeMode}
                    onSuccessToast={(msg) => pushToast(msg, 'success')}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] max-h-[100dvh] w-full overflow-hidden relative bg-[#f6f8fb] dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      <div className="studio-backdrop" />
      <LogoRadialRevealOverlay
        stage={revealStage}
        anchorX={revealAnchor.x}
        anchorY={revealAnchor.y}
        anchorScale={revealAnchor.scale}
        onFinish={finishRadialReveal}
      />
      <div
        style={revealClipStyle}
        className={`${
          revealStage !== 'done' ? 'radial-reveal-surface ' : ''
        }h-[100dvh] max-h-[100dvh] flex flex-col overflow-hidden max-w-full relative`}
      >
        {/* Top Live Scroll Progress Hairline (GPU transform-only scaleX via rAF ref) */}
        <div
          aria-hidden="true"
          style={{ top: 'var(--safe-top)' }}
          className="fixed left-0 right-0 h-[2.5px] z-50 pointer-events-none bg-transparent overflow-hidden"
        >
          <div
            ref={scrollProgressBarRef}
            className="h-full w-full origin-left bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-500 will-change-transform"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>

        {/* Hidden Input Elements */}
        <input
          ref={fileInputRef}
          type="file"
          multiple={isMultiFileTool}
          accept={getAcceptForTool(activeTool)}
          onChange={handleFileUpload}
          className="hidden"
        />
        <input
          ref={stampInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.svg"
          onChange={handleStampImageUpload}
          className="hidden"
        />

        {/* Floating Unified Top Navigation Bar with Edge-to-Edge Status Bar Surface */}
        <div className="apk-safe-top-bar shrink-0 z-30 bg-[#f6f8fb]/75 dark:bg-[#070b14]/75">
        <motion.header
          initial={false}
          className="compact-header-bar mx-2 sm:mx-3 mt-1.5 sm:mt-2 px-3 sm:px-3.5 lg:px-4 py-1.5 rounded-2xl glass-panel border shrink-0 z-30"
        >
          <div className="flex items-center justify-between gap-2">
            {/* Left: Crisp FileWorks Emblem + Title (Clean single-row Mobile & Desktop anchor) */}
            <div className="flex items-center gap-2 shrink-0 min-w-0">
              <a
                ref={topLeftLogoRef}
                href="#top"
                onClick={(e) => {
                  e.preventDefault();
                  handleStudioSwitch('pdf');
                }}
                className="flex items-center gap-2 text-sm xl:text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 font-display group"
              >
                <span data-reveal-emblem="workspace" className="inline-flex shrink-0">
                  <FileWorksLogo size="sm" />
                </span>
                <span>FileWorks</span>
              </a>
            </div>

          {/* Center (Tablet & Desktop >= 768px): Liquid Glass Name Pill + Fast-Glide Magnification Dock */}
          <nav aria-label="Primary studio navigation">
            <LiquidGlassDock
              tabs={studioDockTabs}
              activeId={activeSection}
              onSelect={handleStudioSwitch}
              mode="desktop"
              layoutId="studio-nav-pill"
            />
          </nav>

          {/* Right: Clean Mobile Action Pills (< md: Search + Menu/Profile), Full Toolbar on Tablet/Desktop */}
          <div className="flex items-center gap-2 md:gap-1.5 shrink-0">
            {(activeSection === 'pdf' ||
              activeSection === 'image' ||
              activeSection === 'extra') && (
              <div className="hidden md:flex items-center gap-0.5 lg:gap-1 p-0.5 glass-well rounded-full relative border border-slate-200/60 dark:border-slate-800/70">
                <button
                  type="button"
                  onClick={() => setViewMode('workbench')}
                  className={`relative isolate px-2.5 py-1 text-xs font-semibold rounded-full flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors z-10 group ${
                    viewMode === 'workbench'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {viewMode === 'workbench' && (
                    <motion.span
                      layoutId="view-mode-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
                      className="absolute inset-0 liquid-glass-pill-neutral rounded-full -z-10 pointer-events-none"
                    />
                  )}
                  <Sliders className="w-3 h-3 icon-spring" />
                  <span className="hidden lg:inline">Workbench</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('directory')}
                  data-testid="header-all-tools-button"
                  className={`relative isolate px-2.5 py-1 text-xs font-semibold rounded-full flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors z-10 group ${
                    viewMode === 'directory'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {viewMode === 'directory' && (
                    <motion.span
                      layoutId="view-mode-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
                      className="absolute inset-0 liquid-glass-pill-neutral rounded-full -z-10 pointer-events-none"
                    />
                  )}
                  <Grid className="w-3 h-3 icon-spring" />
                  <span className="hidden lg:inline">All Tools</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleToggleCompletionAlerts}
              aria-label={
                completionAlertsEnabled
                  ? 'Disable completion notifications'
                  : 'Enable Completion Alerts'
              }
              title={
                completionAlertsEnabled
                  ? 'Completion Alerts Active (click to turn off)'
                  : 'Enable Completion Alerts for PDF, Image & Pipeline jobs'
              }
              data-testid="toggle-completion-alerts-button"
              className={`hidden xl:flex p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-semibold rounded-full items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 group ${
                completionAlertsEnabled
                  ? 'liquid-glass-pill-emerald'
                  : 'glass-well text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              {completionAlertsEnabled ? (
                <span className="relative flex items-center justify-center">
                  <Bell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300 icon-spring" />
                  <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                </span>
              ) : (
                <BellOff className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 icon-spring" />
              )}
              <span className="hidden 2xl:inline">
                {completionAlertsEnabled ? 'Alerts On' : 'Alerts'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleCycleThemeMode}
              aria-label={`Studio Theme: ${themeMode} (click to switch Light / Dark / System)`}
              title={`Theme: ${themeMode.toUpperCase()} — click to cycle Light / Dark / System`}
              data-testid="header-theme-toggle"
              className="hidden md:flex p-1.5 lg:px-2.5 lg:py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 glass-well hover:bg-white dark:hover:bg-slate-800 rounded-full items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 group"
            >
              {themeMode === 'system' ? (
                <Monitor className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 icon-spring" />
              ) : isDark ? (
                <Sun className="w-3.5 h-3.5 text-amber-400 icon-spring" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-600 icon-spring" />
              )}
              <span className="hidden 2xl:inline capitalize">{themeMode}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSmartDropOpen(true)}
              aria-label="Smart Universal File Drop & Auto-Detector"
              title="Smart Drop any file to auto-match best tools"
              data-testid="open-smart-drop-button"
              className="hidden lg:flex px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 glass-well hover:bg-white dark:hover:bg-slate-800 rounded-full items-center gap-1.5 transition-all whitespace-nowrap shrink-0 tactile-press group"
            >
              <Zap className="w-3.5 h-3.5 text-indigo-500 icon-spring" />
              <span className="hidden xl:inline">Smart Drop</span>
            </button>

            {pwaInstall.canPromptNativeInstall && !pwaInstall.isPwaInstalled && (
              <button
                type="button"
                onClick={handleTriggerPwaInstall}
                data-testid="header-install-pwa-button"
                className="hidden lg:flex px-2.5 py-1.5 text-xs font-bold liquid-glass-pill-emerald rounded-full items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press group"
              >
                <Download className="w-3.5 h-3.5 icon-spring" />
                <span>Install App</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              aria-label="Quick Search & Command Palette (Cmd+K)"
              data-testid="header-search-button"
              className="p-2 lg:px-2.5 lg:py-1.5 text-xs font-semibold text-white btn-accent-blue rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press group"
            >
              <Search className="w-3.5 h-3.5 icon-spring" />
              <span className="hidden lg:inline 2xl:hidden">Search</span>
              <span className="hidden 2xl:inline">Command (Cmd+K)</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              aria-label="Open Studio Settings"
              title="Open Studio Settings"
              data-testid="open-settings-button"
              className={`${
                isGuest ? 'flex' : 'hidden md:flex'
              } p-2 lg:px-2.5 lg:py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 glass-well hover:bg-white dark:hover:bg-slate-800 rounded-full items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 tactile-press group`}
            >
              <Settings
                className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${
                  isSettingsOpen ? 'icon-gear-active' : 'icon-gear-spin'
                }`}
              />
              <span className="hidden xl:inline">Settings</span>
            </button>

            {isGuest ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-600 dark:text-amber-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                  <span>Guest</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthGatePromptMessage(null);
                    setIsGuestAuthModalOpen(true);
                  }}
                  data-testid="guest-sign-in-button"
                  className="px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white btn-accent-indigo rounded-xl whitespace-nowrap shrink-0 tactile-press"
                >
                  Sign In
                </button>
              </div>
            ) : (
              /* Full User Profile Avatar (photoURL + Initial Fallback) + Smooth Sliding Account Menu */
              <div ref={userMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setIsUserMenuOpen((prev) => !prev)}
                  aria-label="Open account menu"
                  data-testid="user-profile-menu-button"
                  className="p-1 pr-2 md:pr-1 sm:px-2 sm:py-1 glass-well hover:bg-white dark:hover:bg-slate-800 rounded-full flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors shrink-0 tactile-press group"
                >
                  <UserAvatarBadge user={user} isGuest={isGuest} size="xs" />
                  <Menu className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 md:hidden" />
                  <span className="hidden xl:inline max-w-[96px] 2xl:max-w-[140px] truncate">
                    {user?.displayName || user?.email}
                  </span>
                </button>

                <AnimatePresence>
                  {isUserMenuOpen && user && (
                    <motion.div
                      initial={{ opacity: 0, y: -8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.96 }}
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] glass-card glass-specular rounded-2xl p-3.5 z-50 space-y-2.5 origin-top-right"
                    >
                      <div className="pb-2.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
                        <UserAvatarBadge user={user} isGuest={isGuest} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {user.displayName || 'Authenticated User'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {user.email}
                          </div>
                          <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 mt-0.5 flex items-center gap-1.5 truncate">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                            <span>
                              {pwaInstall.isTwa
                                ? 'Chrome Session Synced'
                                : 'UID-Scoped Vault Active'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-mono">
                        <div className="p-1.5 glass-well rounded-lg">
                          <div className="font-bold text-slate-800 dark:text-slate-100">
                            {pinnedToolIds.length}
                          </div>
                          <div className="text-slate-400">Pinned</div>
                        </div>
                        <div className="p-1.5 glass-well rounded-lg">
                          <div className="font-bold text-slate-800 dark:text-slate-100">
                            {recentToolIds.length}
                          </div>
                          <div className="text-slate-400">Recent</div>
                        </div>
                        <div className="p-1.5 glass-well rounded-lg">
                          <div className="font-bold text-slate-800 dark:text-slate-100">
                            {completedOutputs.length}
                          </div>
                          <div className="text-slate-400">Outputs</div>
                        </div>
                      </div>
                      {(activeSection === 'pdf' ||
                        activeSection === 'image' ||
                        activeSection === 'extra') && (
                        <div className="md:hidden grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              setIsMobileToolDrawerOpen(true);
                            }}
                            className="py-1.5 px-2.5 glass-well hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium rounded-xl text-[11px] flex items-center justify-center gap-1 transition-colors"
                          >
                            <Menu className="w-3 h-3 text-blue-500" />
                            <span>Tools ({activeStudioTools.length})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              setViewMode((vm) => (vm === 'directory' ? 'workbench' : 'directory'));
                            }}
                            className="py-1.5 px-2.5 glass-well hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium rounded-xl text-[11px] flex items-center justify-center gap-1 transition-colors"
                          >
                            <Grid className="w-3 h-3 text-indigo-500" />
                            <span>{viewMode === 'directory' ? 'Workbench' : 'All Tools'}</span>
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setIsSettingsOpen(true);
                        }}
                        className="w-full py-1.5 px-3 glass-well hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors group"
                      >
                        <Settings className="w-3.5 h-3.5 text-blue-500 icon-gear-spin" />
                        <span>Profile, Presets &amp; Settings</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCompletionAlerts}
                        className={`w-full py-1.5 px-3 font-medium rounded-xl text-xs flex items-center justify-between transition-colors border group ${
                          completionAlertsEnabled
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'glass-well text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          {completionAlertsEnabled ? (
                            <Bell className="w-3.5 h-3.5 text-emerald-500 icon-spring" />
                          ) : (
                            <BellOff className="w-3.5 h-3.5 text-slate-400 icon-spring" />
                          )}
                          <span>Enable Completion Alerts</span>
                        </span>
                        <span className="font-mono text-[10px] font-bold">
                          {completionAlertsEnabled ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFilesByToolId({});
                          setSelectedIdsByToolId({});
                          setActiveFileIdByToolId({});
                          setResultByToolId({});
                          setZipEntriesByToolId({});
                          setImportedHistory([]);
                          setCompletedOutputs([]);
                          setAuditLogs([]);
                          setPipelineFiles([]);
                          setPipelineSummary(null);
                          setPipelineLastResult(null);
                          setIsUserMenuOpen(false);
                          pushToast('Cleared workspace files and history for your account', 'info');
                        }}
                        className="w-full py-1.5 px-3 glass-well hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors group"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-slate-400 icon-spring" />
                        <span>Clear Workspace History</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSignOut}
                        data-testid="header-sign-out-button"
                        className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors group"
                      >
                        <LogOut className="w-3.5 h-3.5 icon-spring" />
                        <span>Sign Out &amp; Lock Workspace</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>
      </motion.header>
      </div>

      {/* Mobile Anchored Floating "04 — Name Pill" + Fast-Slide "Glass Dock" Magnification Wave (< 768px) */}
      <nav
        aria-label="Mobile studio navigation dock"
        style={{ bottom: 'calc(0.625rem + var(--safe-bottom))' }}
        className={`md:hidden fixed inset-x-2.5 z-30 glass-panel border border-slate-200/75 dark:border-slate-800/80 rounded-full p-1.5 shadow-2xl transition-all duration-200 ${
          isMobileKeyboardOpen ? 'mobile-dock-autohide translate-y-24 opacity-0 pointer-events-none' : ''
        }`}
      >
        <LiquidGlassDock
          tabs={studioDockTabs}
          activeId={activeSection}
          onSelect={handleStudioSwitch}
          mode="mobile"
          layoutId="mobile-dock-pill"
        />
      </nav>

      {/* Mobile Smooth Sliding Liquid Glass Tool Drawer (< 768px) */}
      <AnimatePresence>
        {isMobileToolDrawerOpen &&
          (activeSection === 'pdf' ||
            activeSection === 'image' ||
            activeSection === 'extra') && (
            <div
              className="fixed inset-0 z-40 md:hidden flex"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile Studio Tool Drawer"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onWheel={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.preventDefault()}
                className="fixed inset-0 bg-slate-950/70 scroll-lock-backdrop"
                onClick={() => setIsMobileToolDrawerOpen(false)}
              />
              <motion.aside
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ type: 'spring', stiffness: 380, damping: 36 }}
                onWheel={(e) => e.stopPropagation()}
                style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}
                className="relative z-10 w-80 max-w-[85vw] h-full glass-panel glass-specular border-r flex flex-col shadow-2xl overflow-hidden overscroll-contain"
              >
                {renderLiquidSidebarBody(true)}
              </motion.aside>
            </div>
          )}
      </AnimatePresence>

      {/* Main Content Area (Strictly Locked Within 100dvh Viewport; 1:1 Horizontal Section Swipe Gesture) */}
      <main
        data-testid="workspace-swipe-main"
        onTouchStart={handleMainTouchStart}
        onTouchMove={handleMainTouchMove}
        onTouchEnd={handleMainTouchEnd}
        onTouchCancel={handleMainTouchEnd}
        className="flex-1 min-h-0 flex flex-col min-w-0 max-w-full overflow-hidden"
      >
        <div
          ref={swipeStageRef}
          className="swipe-workspace-stage flex-1 min-h-0 flex flex-col min-w-0 max-w-full overflow-hidden"
        >
        {activeSection === 'pipelines' ? (
          <div
            ref={mainCenterScrollRef}
            onScroll={handlePaneScroll}
            className="flex-1 independent-scroll pb-24 md:pb-6 mobile-scroll-clearance"
          >
            <motion.div
              key="view-pipelines"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6"
            >
              {errorMessage && (
                <div className="mb-4 p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>{errorMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorMessage(null)}
                    className="p-1 hover:bg-rose-100 dark:hover:bg-rose-900 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <Suspense fallback={<StageSkeletonLoader title="Loading studio workspace..." />}>
                <PipelinesBuilderView
                  pipelineFiles={pipelineFiles}
                  onUploadPipelineFiles={handleUploadPipelineFiles}
                  onRemovePipelineFile={(id) =>
                    setPipelineFiles((prev) => prev.filter((f) => f.id !== id))
                  }
                  onClearPipelineFiles={() => {
                    setPipelineFiles([]);
                    setPipelineLastResult(null);
                    setPipelineSummary(null);
                  }}
                  onRunPipeline={handleExecutePipeline}
                  isRunning={isProcessing}
                  lastSummary={pipelineSummary}
                  lastResultOutput={pipelineLastResult}
                  onOpenOutputPreview={handlePreviewCompletedItem}
                  onDownloadOutputItem={(item) =>
                    triggerDownloadBytes(item.fileName, item.mimeType, item.outputBytes)
                  }
                  customPresets={customPipelinePresets}
                  onSaveCustomPreset={(name, steps) => {
                    if (!requireAuthForAction('save custom pipeline presets')) return;
                    const preset: SavedPipelinePreset = {
                      id: `preset-${Date.now()}`,
                      name,
                      createdAt: new Date().toTimeString().slice(0, 8),
                      steps,
                    };
                    setCustomPipelinePresets((prev) => [preset, ...prev]);
                    pushToast(`Saved pipeline preset "${name}"`, 'success');
                  }}
                  onDeleteCustomPreset={(presetId) => {
                    if (!requireAuthForAction('delete pipeline presets')) return;
                    setCustomPipelinePresets((prev) => prev.filter((p) => p.id !== presetId));
                    pushToast('Deleted custom pipeline preset', 'info');
                  }}
                  isGuestMode={isGuest}
                  onRequireLogin={requireAuthForAction}
                />
              </Suspense>
            </motion.div>
          </div>
        ) : activeSection === 'system' ? (
          <div
            ref={mainCenterScrollRef}
            onScroll={handlePaneScroll}
            className="flex-1 independent-scroll pb-24 md:pb-6 mobile-scroll-clearance"
          >
            <motion.div
              key="view-system"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6"
            >
              <Suspense fallback={<StageSkeletonLoader title="Loading studio workspace..." />}>
                <SystemAndLogsView
                  importedFiles={importedHistory}
                  completedOutputs={completedOutputs}
                  logs={auditLogs}
                  onPreviewImported={handlePreviewImportedItem}
                  onSendImportedToTool={(item) => void handleSendImportedToTool(item)}
                  onDownloadImported={(item) => void handleDownloadImportedItem(item)}
                  onRemoveImported={(id) =>
                    setImportedHistory((prev) => prev.filter((item) => item.id !== id))
                  }
                  onPreviewCompleted={handlePreviewCompletedItem}
                  onSendCompletedToTool={(item) => void handleSendCompletedToTool(item)}
                  onDownloadCompleted={(item) =>
                    triggerDownloadBytes(item.fileName, item.mimeType, item.outputBytes)
                  }
                  onRemoveCompleted={(id) =>
                    setCompletedOutputs((prev) => prev.filter((item) => item.id !== id))
                  }
                  onClearHistory={() => {
                    setImportedHistory([]);
                    setCompletedOutputs([]);
                    setAuditLogs([]);
                  }}
                  tempBlobsCount={workspaceCacheStats.tempBlobsCount}
                  estimatedCacheBytes={workspaceCacheStats.estimatedCacheBytes}
                  presetsCount={workspaceCacheStats.presetsCount}
                  isDark={isDark}
                  onCleanWorkspace={handleCleanTemporaryWorkspaceCache}
                  isGuestMode={isGuest}
                  onRequireLogin={requireAuthForAction}
                />
              </Suspense>
            </motion.div>
          </div>
        ) : (
          /* PDF Studio, Image Studio & Calc Studio Responsive Layout */
          <div className="flex-1 min-h-0 flex flex-col md:flex-row min-w-0 overflow-hidden">
            {/* Tablet & Desktop Collapsible Liquid Glass Sidebar (Morphs smoothly between Slim Glass Rail and Expanded Panel) */}
            {!isFocusCanvasMode && (
              <aside
                aria-label="Studio tools sidebar"
                data-testid="desktop-collapsible-sidebar"
                onMouseLeave={() => setHoveredRailToolId(null)}
                style={{ width: isSidebarCollapsed ? 68 : 276 }}
                className={`hidden md:flex shrink-0 glass-panel glass-specular border md:my-2.5 md:ml-3 md:mr-0 md:rounded-2xl flex-col min-h-0 self-stretch z-20 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isSidebarCollapsed ? 'overflow-visible' : 'overflow-hidden'
                }`}
              >
                {isSidebarCollapsed ? (
                  <div className="relative flex-1 flex flex-col items-center py-2.5 gap-2 min-h-0">
                    <AnimatePresence>
                      {hoveredRailToolId && (() => {
                        const hoveredTool = filteredTools.find((t) => t.id === hoveredRailToolId);
                        if (!hoveredTool) return null;
                        const hoverPillClass =
                          activeSection === 'pdf'
                            ? 'liquid-glass-pill-blue'
                            : activeSection === 'image'
                            ? 'liquid-glass-pill-indigo'
                            : 'liquid-glass-pill-emerald';
                        return (
                          <motion.div
                            key={hoveredTool.id}
                            initial={{ opacity: 0, x: -6, scale: 0.94 }}
                            animate={{ opacity: 1, x: 0, scale: 1 }}
                            exit={{ opacity: 0, x: -6, scale: 0.94 }}
                            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                            className={`hidden md:flex items-center gap-1.5 absolute left-[calc(100%+10px)] top-3 z-40 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap pointer-events-none shadow-lg ${hoverPillClass}`}
                          >
                            <span className="font-mono text-[10px] opacity-80">
                              #{String(hoveredTool.number).padStart(2, '0')}
                            </span>
                            <span>{hoveredTool.name}</span>
                          </motion.div>
                        );
                      })()}
                    </AnimatePresence>

                    <div className="flex flex-col items-center gap-1.5 shrink-0">
                      <FileWorksLogo size="xs" />
                      <button
                        type="button"
                        onClick={() => {
                          setHoveredRailToolId(null);
                          setIsSidebarCollapsed(false);
                        }}
                        aria-label="Expand sidebar"
                        title="Expand sidebar"
                        data-testid="sidebar-collapse-toggle"
                        className="w-8 h-8 rounded-full glass-well text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 flex items-center justify-center transition-colors tactile-press"
                      >
                        <ChevronRight className="w-4 h-4 icon-spring" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsSearchOpen(true)}
                        aria-label="Open Command Search"
                        title="Search Tools (Cmd+K)"
                        className="w-8 h-8 rounded-full glass-well text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 flex items-center justify-center transition-colors"
                      >
                        <Search className="w-3.5 h-3.5 icon-spring" />
                      </button>
                    </div>

                    <div className="flex-1 w-full independent-scroll flex flex-col items-center gap-1.5 px-1.5 py-1 no-scrollbar">
                      {filteredTools.map((tool) => {
                        const isSelected = activeTool.id === tool.id && viewMode === 'workbench';
                        const railPillClass =
                          activeSection === 'pdf'
                            ? 'liquid-glass-pill-blue text-blue-700 dark:text-blue-50'
                            : activeSection === 'image'
                            ? 'liquid-glass-pill-indigo text-indigo-700 dark:text-indigo-50'
                            : 'liquid-glass-pill-emerald text-emerald-700 dark:text-emerald-50';
                        return (
                          <button
                            key={`rail-${tool.id}`}
                            type="button"
                            onClick={() => handleSelectTool(tool)}
                            onMouseEnter={() => setHoveredRailToolId(tool.id)}
                            title={`#${String(tool.number).padStart(2, '0')} ${tool.name}`}
                            className={`relative isolate z-10 w-10 h-10 rounded-full font-mono text-[11px] font-bold flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? activeSection === 'pdf'
                                  ? 'text-blue-700 dark:text-blue-50'
                                  : activeSection === 'image'
                                  ? 'text-indigo-700 dark:text-indigo-50'
                                  : 'text-emerald-700 dark:text-emerald-50'
                                : 'glass-well text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {isSelected && (
                              <motion.span
                                layoutId="collapsed-rail-active-pill"
                                transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
                                className={`absolute inset-0 rounded-full -z-10 pointer-events-none ${railPillClass}`}
                              />
                            )}
                            {String(tool.number).padStart(2, '0')}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-col items-center gap-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 shrink-0">
                      <button
                        type="button"
                        onClick={handleCycleThemeMode}
                        aria-label={`Cycle studio theme (${themeMode})`}
                        title={`Theme: ${themeMode.toUpperCase()} — click to cycle`}
                        className="w-8 h-8 rounded-full glass-well flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-blue-500 transition-colors"
                      >
                        {themeMode === 'system' ? (
                          <Monitor className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-300" />
                        ) : isDark ? (
                          <Sun className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Moon className="w-3.5 h-3.5 text-slate-600" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsSettingsOpen(true)}
                        aria-label="Open User Profile & Settings"
                        title={isGuest ? 'Guest Preview · Open Settings' : user?.displayName || 'Profile'}
                        className="rounded-full p-0.5 hover:scale-105 transition-transform"
                      >
                        <UserAvatarBadge user={user} isGuest={isGuest} size="sm" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <motion.div
                    key="expanded-sidebar-pane"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.16 }}
                    className="flex flex-col h-full min-h-0"
                  >
                    {renderLiquidSidebarBody(false)}
                  </motion.div>
                )}
              </aside>
            )}

            {/* Center & Right Stage */}
            {viewMode === 'directory' ? (
              <motion.div
                ref={mainCenterScrollRef}
                onScroll={handlePaneScroll}
                key={`directory-${activeSection}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="flex-1 p-3 sm:p-5 pb-24 md:pb-6 mobile-scroll-clearance independent-scroll space-y-4 min-w-0"
              >
                <div className="glass-card bento-card-wash bento-wash-blue rounded-2xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <AnimatedCircularIcon
                      icon={Grid}
                      tone={
                        activeSection === 'pdf'
                          ? 'blue'
                          : activeSection === 'image'
                          ? 'indigo'
                          : 'emerald'
                      }
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] text-blue-600 dark:text-blue-400 font-mono truncate">
                        Unified Studio Catalog · {allStudioTools.length} Tools ·{' '}
                        {ALL_312_FILTER_PRESETS.length} Filter Presets
                      </div>
                      <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5 font-display truncate">
                        All FileWorks Tools
                      </h1>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('workbench')}
                      className="px-3.5 py-2 text-xs font-semibold text-white btn-accent-blue rounded-xl whitespace-nowrap shrink-0 tactile-press"
                    >
                      Back to Workbench
                    </button>
                  </div>
                </div>

                <UnifiedToolCatalogGrid
                  tools={allStudioTools}
                  activeToolId={activeTool.id}
                  pinnedToolIds={pinnedToolIds}
                  recentToolIds={recentToolIds}
                  onSelectTool={handleSelectToolStable}
                  onTogglePinTool={togglePinToolStable}
                />
              </motion.div>
            ) : activeSection === 'extra' ? (
              /* Calculator and Converter Studio Workbench */
              <div className="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden">
                {/* Mobile Tool Command Card (< 768px) */}
                <div className="md:hidden mx-3 mt-2.5 p-3 glass-panel border rounded-2xl space-y-2 shrink-0">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                        #{String(activeTool.number).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 truncate uppercase tracking-wider">
                          {activeTool.categoryName}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate font-display">
                          {activeTool.name}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStepTool(-1)}
                        aria-label="Previous tool"
                        className="p-1.5 rounded-full glass-well text-slate-600 dark:text-slate-300 hover:text-emerald-600 group"
                      >
                        <ChevronLeft className="w-3.5 h-3.5 icon-spring" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStepTool(1)}
                        aria-label="Next tool"
                        className="p-1.5 rounded-full glass-well text-slate-600 dark:text-slate-300 hover:text-emerald-600 group"
                      >
                        <ChevronRight className="w-3.5 h-3.5 icon-spring" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {activeStudioTools.length} Instant Calculators
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewMode('directory')}
                        className="px-2.5 py-1 text-xs font-medium glass-well rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors"
                      >
                        Catalog
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsMobileToolDrawerOpen(true)}
                        className="px-3 py-1 text-xs font-semibold text-white btn-accent-emerald rounded-xl flex items-center gap-1.5 group"
                      >
                        <Menu className="w-3.5 h-3.5 icon-spring" />
                        <span>Browse ({activeStudioTools.length})</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  ref={mainCenterScrollRef}
                  onScroll={handlePaneScroll}
                  className="flex-1 independent-scroll pb-24 md:pb-6 mobile-scroll-clearance min-w-0"
                >
                  <StudioErrorBoundary
                    toolName={activeTool.name}
                    onResetTool={handleClearToolFiles}
                  >
                    <Suspense fallback={<div className="p-4 sm:p-6"><StageSkeletonLoader title="Loading studio workspace..." /></div>}>
                      <ExtraToolsWorkbench
                        activeTool={activeTool}
                        isDark={isDark}
                        calcHistoryForTool={calcHistoryByToolId[activeTool.id] || []}
                        onSaveCalcHistoryEntry={(
                          summaryLabel: string,
                          resultValue: string,
                          stateSnapshot: Record<string, any>
                        ) => {
                          if (!requireAuthForAction('saving calculation history')) return;
                          const entry: CalcHistoryEntry = {
                            id: `calc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                            toolId: activeTool.id,
                            toolName: activeTool.name,
                            timestamp: new Date().toTimeString().slice(0, 8),
                            summaryLabel,
                            resultValue,
                            stateSnapshot,
                          };
                          setCalcHistoryByToolId((prev) => ({
                            ...prev,
                            [activeTool.id]: [entry, ...(prev[activeTool.id] || []).slice(0, 19)],
                          }));
                          pushToast('Saved calculation to history', 'success');
                        }}
                        onClearCalcHistoryForTool={() => {
                          setCalcHistoryByToolId((prev) => ({
                            ...prev,
                            [activeTool.id]: [],
                          }));
                          pushToast('Cleared tool calculation history', 'info');
                        }}
                        onNotify={(msg) => pushToast(msg, 'info')}
                        isGuestMode={isGuest}
                        onRequireLogin={requireAuthForAction}
                      />
                    </Suspense>
                  </StudioErrorBoundary>
                </div>
              </div>
            ) : activeSection === 'image' && activeTool.categoryId === 'img-data-art-codes' ? (
              /* Image Studio Category 07: Data, Art & Codes (#56-#60) Dedicated 2-Column Desktop / 1-Column Mobile Workbench */
              <StudioErrorBoundary toolName={activeTool.name} onResetTool={handleClearToolFiles}>
                <Suspense fallback={<div className="p-4 sm:p-6"><StageSkeletonLoader title="Loading studio workspace..." /></div>}>
                  <ImageDataArtCodesWorkbench
                    activeTool={activeTool}
                    activeFile={toolActiveFile}
                    onUploadFile={async (file) => {
                      await processIncomingFiles([file]);
                    }}
                    onClearFile={handleClearToolFiles}
                    onOpenDirectory={() => setViewMode('directory')}
                    onOpenMobileDrawer={() => setIsMobileToolDrawerOpen(true)}
                    onRecordCompletedOutput={(item) => {
                      const timestamp = new Date().toTimeString().slice(0, 8);
                      setCompletedOutputs((prev) => [
                        {
                          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          toolId: activeTool.id,
                          toolNumber: activeTool.number,
                          toolName: activeTool.name,
                          studio: 'IMAGE',
                          fileName: item.fileName,
                          mimeType: item.mimeType,
                          sizeBytes: item.outputBytes.byteLength,
                          completedAt: timestamp,
                          summary: item.summary,
                          outputBytes: item.outputBytes,
                          imageDataUrl: item.imageDataUrl,
                        },
                        ...prev,
                      ]);
                      sendCompletionNotification({
                        studio: 'IMAGE',
                        toolName: activeTool.name,
                        fileName: item.fileName,
                        enabledByUser: completionAlertsEnabled,
                      });
                    }}
                    onNotify={(msg, tone) => pushToast(msg, tone || 'info')}
                    isGuestMode={isGuest}
                    onRequireLogin={requireAuthForAction}
                  />
                </Suspense>
              </StudioErrorBoundary>
            ) : (
              /* Workbench: Tablet & Desktop side-by-side Split-Pane grid (Center + Right Inspector), Mobile ordered (Upload -> Params/Run -> Preview/Output) */
              <StudioErrorBoundary toolName={activeTool.name} onResetTool={handleClearToolFiles}>
                <div
                  ref={mainCenterScrollRef}
                  onScroll={handlePaneScroll}
                  className={`workbench-split-grid flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain pb-24 mobile-scroll-clearance md:pb-0 md:overflow-hidden md:grid md:grid-rows-[auto_auto_minmax(0,1fr)] ${
                    isWideCanvasRatio
                      ? 'md:grid-cols-[minmax(0,1fr)_265px] lg:grid-cols-[minmax(0,1fr)_290px]'
                      : 'md:grid-cols-[minmax(0,1fr)_290px] lg:grid-cols-[minmax(0,1fr)_355px]'
                  } min-w-0`}
                >
                {/* Streamlined 2-Tab View Switcher (Workspace & Preview | Output & Downloads) */}
                <div
                  className="workbench-step-pills order-0 mx-3 mt-2 md:mx-4 md:mt-2 md:col-span-2 shrink-0 min-w-0 max-w-full overflow-hidden"
                  data-testid="in-tool-view-tabs"
                >
                  <div className="flex items-center p-1 rounded-full glass-well border border-slate-200/70 dark:border-slate-800/80 gap-1 w-full max-w-md min-w-0 overflow-hidden">
                    {(
                      [
                        { id: 'settings' as const, shortLabel: '1. Setup', label: '1. Workspace & Preview', icon: Sliders },
                        { id: 'output' as const, shortLabel: '2. Output', label: '2. Output & Downloads', icon: Check },
                      ] as const
                    ).map((vt) => {
                      const TabIcon = vt.icon;
                      const isTabActive = inToolViewTab === vt.id;
                      const isOutputLocked = vt.id === 'output' && !isApprovedOutput;
                      const pillToneClass =
                        activeSection === 'pdf'
                          ? 'liquid-glass-pill-blue text-blue-700 dark:text-blue-50 font-bold'
                          : 'liquid-glass-pill-indigo text-indigo-700 dark:text-indigo-50 font-bold';
                      return (
                        <button
                          key={vt.id}
                          type="button"
                          disabled={isOutputLocked}
                          title={
                            isOutputLocked
                              ? 'Run the tool first to generate output'
                              : undefined
                          }
                          data-testid={`step-tab-${vt.id}`}
                          onClick={() => {
                            triggerNativeHaptic('tap');
                            if (vt.id === 'settings') {
                              handleSwitchStepTab('settings');
                            } else if (isApprovedOutput) {
                              handleSwitchStepTab('output');
                            }
                          }}
                          className={`relative isolate min-w-0 flex-1 py-1.5 px-2 sm:px-2.5 rounded-full text-[11px] sm:text-xs flex items-center justify-center gap-1 sm:gap-1.5 transition-colors z-10 overflow-hidden ${
                            isOutputLocked
                              ? 'opacity-45 cursor-not-allowed text-slate-400 dark:text-slate-500 font-medium'
                              : isTabActive
                              ? activeSection === 'pdf'
                                ? 'text-blue-700 dark:text-blue-50 font-bold'
                                : 'text-indigo-700 dark:text-indigo-50 font-bold'
                              : 'font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {isTabActive && (
                            <motion.span
                              layoutId="in-tool-view-tab-pill"
                              transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.78 }}
                              className={`absolute inset-0 rounded-full -z-10 pointer-events-none ${pillToneClass}`}
                            />
                          )}
                          <TabIcon className="w-3.5 h-3.5 icon-spring shrink-0" />
                          <span className="sm:hidden truncate">{vt.shortLabel}</span>
                          <span className="hidden sm:inline truncate">{vt.label}</span>
                          {isOutputLocked && <Lock className="w-3 h-3 opacity-70 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mobile Tool Command Card (< 768px only; Tablet >= 768px shows full split-pane) */}
                <div className="md:hidden mx-3 mt-2 p-3 glass-panel border rounded-2xl space-y-2 shrink-0">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                          activeSection === 'pdf'
                            ? 'bg-blue-500/15 border-blue-500/30 text-blue-600 dark:text-blue-400'
                            : 'bg-indigo-500/15 border-indigo-500/30 text-indigo-600 dark:text-indigo-400'
                        }`}
                      >
                        #{String(activeTool.number).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div
                          className={`text-[10px] font-mono truncate uppercase tracking-wider ${
                            activeSection === 'pdf'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {activeTool.categoryName}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate font-display">
                          {activeTool.name}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStepTool(-1)}
                        aria-label="Previous tool"
                        className={`p-1.5 rounded-full glass-well text-slate-600 dark:text-slate-300 group ${
                          activeSection === 'pdf' ? 'hover:text-blue-600' : 'hover:text-indigo-600'
                        }`}
                      >
                        <ChevronLeft className="w-3.5 h-3.5 icon-spring" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStepTool(1)}
                        aria-label="Next tool"
                        className={`p-1.5 rounded-full glass-well text-slate-600 dark:text-slate-300 group ${
                          activeSection === 'pdf' ? 'hover:text-blue-600' : 'hover:text-indigo-600'
                        }`}
                      >
                        <ChevronRight className="w-3.5 h-3.5 icon-spring" />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 min-w-0">
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-full">
                      .{activeTool.outputExt.toUpperCase()} ·{' '}
                      {formatExecutionBadge(activeTool.executionMode, pwaInstall.isApk)}
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-1 min-w-0 max-w-full">
                      <button
                        type="button"
                        onClick={() => setIsMobileInspectorSheetOpen(true)}
                        data-testid="mobile-open-inspector-sheet"
                        className="px-2 py-1 text-[11px] font-semibold glass-well rounded-xl hover:bg-white dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center gap-1 whitespace-nowrap tactile-press"
                      >
                        <SlidersHorizontal className="w-3 h-3 shrink-0" />
                        <span>Params</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsScratchpadOpen(true)}
                        aria-label="Open Studio Scratchpad"
                        title="Notes"
                        className="p-1.5 text-[11px] font-medium glass-well rounded-xl hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center tactile-press"
                      >
                        <NotebookPen className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsSmartDropOpen(true)}
                        aria-label="Smart Drop Auto-Detect"
                        title="Auto-Detect File Tool"
                        className="px-2 py-1 text-[11px] font-medium glass-well rounded-xl hover:bg-white dark:hover:bg-slate-800 text-indigo-500 flex items-center gap-1 whitespace-nowrap tactile-press"
                      >
                        <Zap className="w-3 h-3 shrink-0" />
                        <span>Detect</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsMobileToolDrawerOpen(true)}
                        className={`px-2.5 py-1 text-[11px] font-semibold text-white rounded-xl flex items-center gap-1 whitespace-nowrap tactile-press group ${
                          activeSection === 'pdf' ? 'btn-accent-blue' : 'btn-accent-indigo'
                        }`}
                      >
                        <Menu className="w-3 h-3 icon-spring shrink-0" />
                        <span>Tools ({activeStudioTools.length})</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Top Center Block (Tablet & Desktop Col 1 Row 2 Top, Mobile Order 1): Tool Heading + Error + File Upload Card */}
                <div
                  className={`${
                    inToolViewTab === 'output' ? 'hidden md:block' : ''
                  } workbench-split-top order-1 md:col-start-1 md:row-start-2 md:max-h-[38vh] md:independent-scroll p-3 sm:p-4 pb-2 space-y-3 min-w-0`}
                >
                  {/* Elevated Animated Tablet & Desktop Tool Hero Card */}
                  <motion.div
                    key={activeTool.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="hidden md:flex flex-wrap items-center justify-between gap-3 glass-card glass-specular rounded-2xl p-3 sm:p-3.5 overflow-hidden"
                  >
                    <div className="flex items-center gap-3 min-w-[200px] flex-1">
                      <AnimatedCircularIcon
                        icon={activeSection === 'pdf' ? FileText : ImageIcon}
                        tone={activeSection === 'pdf' ? 'blue' : 'indigo'}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-[10px] font-mono tabular-nums truncate flex items-center gap-2 ${
                            activeSection === 'pdf'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          <span>
                            {activeTool.studio.toUpperCase()} STUDIO · TOOL #
                            {String(activeTool.number).padStart(2, '0')} · {activeTool.categoryName}
                          </span>
                        </div>
                        <h1 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mt-0.5 font-display truncate">
                          {activeTool.number}. {activeTool.name}
                        </h1>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                          {activeTool.shortDesc}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">

                      <button
                        type="button"
                        onClick={() => setIsWideCanvasRatio((r) => !r)}
                        data-testid="toggle-split-ratio-button"
                        title="Switch split-pane proportion (60/40 vs 70/30 canvas focus)"
                        className="hidden lg:flex px-2.5 py-1.5 rounded-full text-xs font-medium glass-well text-slate-600 dark:text-slate-300 hover:border-blue-500 items-center gap-1.5 transition-colors tactile-press"
                      >
                        <Columns2 className="w-3.5 h-3.5 text-indigo-500" />
                        <span>{isWideCanvasRatio ? '70 / 30' : '60 / 40'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsScratchpadOpen(true)}
                        data-testid="hero-scratchpad-button"
                        title="Open Studio Scratchpad Notes"
                        className="hidden md:flex px-2.5 py-1.5 rounded-full text-xs font-medium glass-well text-slate-600 dark:text-slate-300 hover:border-blue-500 items-center gap-1.5 transition-colors tactile-press"
                      >
                        <NotebookPen className="w-3.5 h-3.5 text-blue-500" />
                        <span className="hidden lg:inline">Notes</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsFocusCanvasMode((f) => !f)}
                        data-testid="toggle-focus-canvas-button"
                        title="Toggle Adaptive Focus Canvas Mode"
                        className={`px-2.5 py-1.5 rounded-full text-xs border flex items-center gap-1.5 transition-all tactile-press ${
                          isFocusCanvasMode
                            ? 'liquid-glass-pill-blue font-bold border-transparent'
                            : 'glass-well font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {isFocusCanvasMode ? (
                          <Minimize2 className="w-3.5 h-3.5" />
                        ) : (
                          <Maximize2 className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden xl:inline">{isFocusCanvasMode ? 'Exit Focus' : 'Focus Mode'}</span>
                      </button>

                      <div className="flex items-center gap-1 p-1 glass-well rounded-full">
                        <button
                          type="button"
                          onClick={() => handleStepTool(-1)}
                          aria-label="Previous tool"
                          title="Previous tool"
                          className="p-1.5 rounded-full hover:bg-white dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition-colors group"
                        >
                          <ChevronLeft className="w-3.5 h-3.5 icon-spring" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStepTool(1)}
                          aria-label="Next tool"
                          title="Next tool"
                          className="p-1.5 rounded-full hover:bg-white dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 transition-colors group"
                        >
                          <ChevronRight className="w-3.5 h-3.5 icon-spring" />
                        </button>
                      </div>
                      <div className="hidden xl:flex flex-col items-end gap-1">
                        <span className="px-2.5 py-0.5 text-[11px] font-mono rounded-full glass-well text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          <span>
                            {isDirectPdfTool || isStandaloneImgTool
                              ? 'Standalone Generator'
                              : isMultiFileTool
                              ? 'Multi-File Queue'
                              : 'Single-File Tool'}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {pwaInstall.isApk
                            ? `${formatExecutionBadge(activeTool.executionMode, true)} · `
                            : ''}
                          {activeTool.engineLabel}
                        </span>
                      </div>
                    </div>
                  </motion.div>

                  {/* Error Banner */}
                  {errorMessage && (
                    <div
                      role="alert"
                      className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                        <span className="font-medium break-words">{errorMessage}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setErrorMessage(null)}
                        aria-label="Dismiss error"
                        className="p-1 hover:bg-rose-100 dark:hover:bg-rose-900 rounded-lg shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Per-Tool Reactive Animated Liquid Glass Wave Dropzone & Drag-and-Drop Zone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragOverUpload(true);
                    }}
                    onDragLeave={() => setIsDragOverUpload(false)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setIsDragOverUpload(false);
                      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                        await processIncomingFiles(Array.from(e.dataTransfer.files));
                      }
                    }}
                    className={`relative p-3 sm:p-3.5 glass-card glass-specular rounded-2xl space-y-2 transition-all group overflow-hidden upload-dropzone-reactive upload-dropzone-wave ${
                      isDragOverUpload
                        ? 'upload-dropzone-drag border-blue-500 ring-2 ring-blue-500/40 scale-[1.01]'
                        : 'hover:border-blue-400/60'
                    }`}
                  >
                    {justDroppedPulse && (
                      <span aria-hidden="true" className="!m-0 drop-confirm-ripple" />
                    )}
                    <svg
                      aria-hidden="true"
                      className={`!m-0 marching-border-svg absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-200 ${
                        isDragOverUpload ? 'opacity-100' : 'opacity-0 group-hover:opacity-65'
                      }`}
                    >
                      <rect
                        x="3"
                        y="3"
                        width="calc(100% - 6px)"
                        height="calc(100% - 6px)"
                        rx="14"
                        ry="14"
                      />
                    </svg>
                    <div className="!mt-0 relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0 w-full xl:w-auto xl:flex-1">
                        <AnimatedCircularIcon
                          icon={FolderOpen}
                          tone={activeSection === 'pdf' ? 'blue' : 'indigo'}
                          size="sm"
                        />
                        <div className="text-xs min-w-0 flex-1">
                          <span className="text-slate-500 dark:text-slate-400">
                            {isMultiFileTool
                              ? 'Multi-File Batch Dropzone: '
                              : 'Single-File Dropzone: '}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono break-all sm:break-words">
                            {toolActiveFile
                              ? toolActiveFile.name
                              : isDirectPdfTool || isStandaloneImgTool
                              ? 'Optional (Direct Parameter Mode Ready)'
                              : 'Drag & drop or click Upload File'}
                          </span>
                          {toolActiveFile && (
                            <span className="text-slate-400 font-mono tabular-nums ml-2 whitespace-nowrap">
                              · {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB
                              {toolActiveFile.kind === 'pdf'
                                ? ` (${toolActiveFile.pageCount || 1}p)`
                                : ` (${toolActiveFile.dimensions || 'Image'})`}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 w-full xl:w-auto xl:justify-end">
                        {toolActiveFile && (
                          <button
                            type="button"
                            onClick={handleRunPreFlightAudit}
                            data-testid="preflight-audit-button"
                            title="Inspect file metadata, JavaScript triggers, EXIF tags & specs before running"
                            className="px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold glass-well hover:border-indigo-500 text-slate-700 dark:text-slate-200 rounded-full flex items-center gap-1.5 whitespace-nowrap tactile-press group"
                          >
                            <ShieldAlert className="w-3.5 h-3.5 text-indigo-500 icon-spring shrink-0" />
                            <span>Pre-Flight Audit</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className={`px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-white rounded-full flex items-center gap-1.5 whitespace-nowrap tactile-press group ${
                            activeSection === 'pdf'
                              ? 'btn-accent-blue'
                              : 'btn-accent-indigo'
                          }`}
                        >
                          <Upload className="w-3.5 h-3.5 icon-upload-bounce shrink-0" />
                          <span>
                            {isMultiFileTool
                              ? '+ Upload Files (Multi)'
                              : toolActiveFile
                              ? 'Replace File'
                              : 'Upload File'}
                          </span>
                        </button>
                        {toolFiles.length > 0 && (
                          <button
                            type="button"
                            onClick={handleQuickClearQueue}
                            data-testid="quick-clear-queue-button"
                            className="px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-rose-600 dark:text-rose-400 glass-well hover:bg-rose-500/10 rounded-full flex items-center gap-1 whitespace-nowrap tactile-press"
                          >
                            <Eraser className="w-3.5 h-3.5 shrink-0" />
                            <span>Quick Clear</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Smart File Type Mismatch Hint + 1-Tap Switch */}
                    {fileMismatchHint && fileMismatchHint.sourceToolId === activeTool.id && (
                      <div
                        role="status"
                        data-testid="file-mismatch-banner"
                        className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                          <span className="font-medium text-amber-900 dark:text-amber-200 break-words">
                            {fileMismatchHint.message}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const target = [...PDF_TOOLS, ...IMAGE_TOOLS].find(
                                (t) => t.id === fileMismatchHint.targetToolId
                              );
                              if (target) {
                                void loadWorkspaceItemIntoTool(target, fileMismatchHint.loadedItem);
                              }
                            }}
                            className="px-2.5 py-1 rounded-full btn-accent-blue text-white text-[11px] font-semibold whitespace-nowrap tactile-press"
                          >
                            {fileMismatchHint.targetLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => setFileMismatchHint(null)}
                            aria-label="Dismiss mismatch hint"
                            className="p-1 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 rounded-lg"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Quick Recent Upload Chips when dropzone is empty */}
                    {toolFiles.length === 0 &&
                      !isDirectPdfTool &&
                      !isStandaloneImgTool &&
                      (() => {
                        const compatRecents = importedHistory
                          .filter((it) =>
                            activeSection === 'image'
                              ? it.kind === 'image'
                              : activeTool.id === 'pdf-26-image-to-pdf'
                              ? it.kind === 'image'
                              : it.kind === 'pdf'
                          )
                          .slice(0, 3);
                        if (compatRecents.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                            <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              Use Recent:
                            </span>
                            {compatRecents.map((rec) => (
                              <button
                                key={rec.id}
                                type="button"
                                onClick={() => void handleSendImportedToTool(rec, activeTool)}
                                className="px-2.5 py-0.5 rounded-full glass-well hover:border-blue-500 text-slate-700 dark:text-slate-200 font-mono truncate max-w-[175px] tactile-press"
                                title={`Load ${rec.name}`}
                              >
                                {rec.name}
                              </button>
                            ))}
                          </div>
                        );
                      })()}

                    {/* Section 4 Upgrade 3: Smart File Inspector Card (Format, Size, Dimensions & Before/After Delta) */}
                    {(toolActiveFile || stagePdfResult || stageImageResult) && (
                      <SmartFileInspectorCard
                        fileName={
                          toolActiveFile?.name ||
                          (activeSection === 'pdf'
                            ? stagePdfResult?.fileName
                            : stageImageResult?.fileName) ||
                          `${activeTool.name}.${activeTool.outputExt}`
                        }
                        fileFormat={
                          toolActiveFile?.name.split('.').pop()?.toUpperCase() ||
                          activeTool.outputExt.toUpperCase()
                        }
                        originalBytes={toolActiveFile?.sizeBytes || 0}
                        processedBytes={
                          activeSection === 'pdf'
                            ? stagePdfResult?.outputBytes.byteLength
                            : stageImageResult?.outputBytes.byteLength
                        }
                        dimensionsLabel={
                          activeSection === 'pdf'
                            ? `${stagePdfResult?.pageCount || toolActiveFile?.pageCount || 1} page(s)`
                            : stageImageResult
                            ? `${stageImageResult.width} × ${stageImageResult.height} px`
                            : toolActiveFile?.dimensions || null
                        }
                        studioAccent={activeSection === 'image' ? 'image' : 'pdf'}
                      />
                    )}

                    {/* Part 4 Contextual Smart Suggestion (>10 MB Large File Quick Optimize/Compress) */}
                    {toolActiveFile &&
                      toolActiveFile.sizeBytes > 10 * 1024 * 1024 &&
                      activeTool.id !== 'pdf-46-compress' &&
                      activeTool.id !== 'img-7-resize-bytes' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px]">
                          <span className="text-amber-800 dark:text-amber-200 font-medium">
                            Large file ({(toolActiveFile.sizeBytes / (1024 * 1024)).toFixed(1)} MB) — compress first for faster execution?
                          </span>
                          <button
                            type="button"
                            onClick={handleJumpToCompressForLargeFile}
                            data-testid="large-file-compress-chip"
                            className="px-2.5 py-0.5 rounded-full liquid-glass-pill-amber font-bold whitespace-nowrap tactile-press"
                          >
                            Optimize &amp; Compress
                          </button>
                        </div>
                      )}

                    {/* Enhanced Multi-File Batch Processing Queue with Thumbnails, Drag Reorder & Statuses */}
                    {isMultiFileTool && toolFiles.length > 0 && (
                      <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            Batch Queue ({activeTool.name}) — drag rows or arrows to reorder:
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono tabular-nums">
                              {toolSelectedIds.length} of {toolFiles.length} checked
                            </span>
                            {!COMBINER_TOOL_IDS.has(activeTool.id) && (
                              <button
                                type="button"
                                onClick={handleBatchExportQueueFiles}
                                disabled={isProcessing}
                                data-testid="batch-export-queue-button"
                                className="px-2.5 py-1 text-[11px] font-semibold btn-accent-emerald text-white rounded-full flex items-center gap-1 whitespace-nowrap disabled:opacity-50 tactile-press"
                              >
                                <Archive className="w-3 h-3" />
                                <span>Batch Export (.ZIP)</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="max-h-48 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/60 rounded-xl glass-well">
                          {toolFiles.map((fileItem, idx) => {
                            const isChecked = toolSelectedIds.includes(fileItem.id);
                            const isPreviewActive = toolActiveFile?.id === fileItem.id;
                            const queueOrderIndex = toolSelectedIds.indexOf(fileItem.id);
                            const status = batchQueueStatusByFileId[fileItem.id] || 'queued';
                            const isDragTarget = dragOverQueueIdx === idx;
                            return (
                              <div
                                key={fileItem.id}
                                draggable
                                onDragStart={() => {
                                  dragQueueIdxRef.current = idx;
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (dragOverQueueIdx !== idx) setDragOverQueueIdx(idx);
                                }}
                                onDragLeave={() =>
                                  setDragOverQueueIdx((cur) => (cur === idx ? null : cur))
                                }
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (
                                    dragQueueIdxRef.current !== null &&
                                    dragQueueIdxRef.current !== idx
                                  ) {
                                    handleReorderToolFiles(dragQueueIdxRef.current, idx);
                                  }
                                  dragQueueIdxRef.current = null;
                                  setDragOverQueueIdx(null);
                                }}
                                onDragEnd={() => {
                                  dragQueueIdxRef.current = null;
                                  setDragOverQueueIdx(null);
                                }}
                                className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                                  isDragTarget
                                    ? 'bg-blue-500/15 ring-1 ring-inset ring-blue-500/50'
                                    : isPreviewActive
                                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                    : ''
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <GripVertical
                                    aria-hidden="true"
                                    className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0"
                                  />
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => handleToggleSelectFile(fileItem)}
                                    aria-label={`Select ${fileItem.name}`}
                                    className="rounded border-slate-300 text-blue-600"
                                  />
                                  {fileItem.imageDataUrl ? (
                                    <img
                                      src={fileItem.imageDataUrl}
                                      alt=""
                                      className="w-7 h-7 rounded-md object-cover border border-slate-200/80 dark:border-slate-700/80 shrink-0"
                                    />
                                  ) : (
                                    <span className="w-7 h-7 rounded-md bg-blue-500/12 border border-blue-500/20 text-[9px] font-mono font-bold text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                                      {fileItem.pageCount ? `${fileItem.pageCount}p` : 'PDF'}
                                    </span>
                                  )}
                                  {isChecked && (
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full liquid-glass-pill-blue font-bold tabular-nums shrink-0">
                                      #{queueOrderIndex + 1}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActiveFileIdByToolId((prev) => ({
                                        ...prev,
                                        [activeTool.id]: fileItem.id,
                                      }))
                                    }
                                    className="font-mono truncate text-left hover:text-blue-600 dark:hover:text-blue-400 font-medium text-slate-800 dark:text-slate-200"
                                  >
                                    {fileItem.name}
                                  </button>
                                  <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                    {(fileItem.sizeBytes / 1024).toFixed(1)} KB
                                    {fileItem.pageCount ? ` · ${fileItem.pageCount}p` : ''}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <motion.span
                                    layout
                                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold capitalize whitespace-nowrap ${
                                      status === 'ready'
                                        ? 'liquid-glass-pill-emerald'
                                        : status === 'processing'
                                        ? 'liquid-glass-pill-blue animate-pulse'
                                        : status === 'error'
                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-400/35'
                                        : 'liquid-glass-pill-neutral opacity-80'
                                    }`}
                                  >
                                    {status === 'ready' && <Check className="w-2.5 h-2.5 shrink-0" />}
                                    {status}
                                  </motion.span>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveSelectedFile(fileItem.id, 'up')}
                                    aria-label={`Move ${fileItem.name} up`}
                                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === toolFiles.length - 1}
                                    onClick={() => handleMoveSelectedFile(fileItem.id, 'down')}
                                    aria-label={`Move ${fileItem.name} down`}
                                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveToolFile(fileItem.id)}
                                    aria-label={`Remove ${fileItem.name}`}
                                    className="p-1 text-slate-400 hover:text-rose-500"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Dedicated Stamp Image Picker for #42 Add Image to PDF */}
                    {activeSection === 'pdf' && activeTool.id === 'pdf-42-add-image' && (
                      <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Stamp Image Asset (#42):
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {stampImages.length > 0 && (
                            <select
                              aria-label="Select stamp image to embed into PDF"
                              value={selectedStampImageId || stampImages[0].id}
                              onChange={(e) => setSelectedStampImageId(e.target.value)}
                              className="glass-well rounded-xl px-2.5 py-1 text-xs font-mono"
                            >
                              {stampImages.map((img) => (
                                <option key={img.id} value={img.id}>
                                  {img.name} ({(img.sizeBytes / 1024).toFixed(1)} KB)
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => stampInputRef.current?.click()}
                            className="px-3 py-1 text-xs font-medium btn-accent-blue text-white rounded-xl"
                          >
                            {stampImages.length > 0 ? '+ Upload Another Image' : 'Upload Stamp Image'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Pane (Tablet & Desktop Col 2 Row 2-3, Mobile Order 2 directly below Upload): Contextual Parameter Inspector */}
                <aside
                  aria-label="Tool parameter inspector"
                  className={`${
                    inToolViewTab !== 'settings' ? 'hidden md:flex' : 'flex'
                  } workbench-split-pane workbench-split-inspector order-2 md:order-none md:col-start-2 md:row-start-2 md:row-span-2 mx-3 mb-3 md:my-2.5 md:mr-3 md:ml-0 md:min-h-0 md:overflow-hidden rounded-2xl glass-panel border p-3.5 sm:p-4 pb-[calc(92px+var(--safe-bottom))] md:pb-4 flex-col justify-start gap-4 min-w-0 shrink-0 ${
                    inToolViewTab === 'settings'
                      ? activeSection === 'pdf'
                        ? 'md:ring-1 md:ring-blue-500/30'
                        : 'md:ring-1 md:ring-indigo-500/30'
                      : ''
                  }`}
                >
                  <div className="md:min-h-0 md:overflow-y-auto md:independent-scroll md:pr-1 space-y-3">
                    <div className="pb-3 border-b border-slate-200/80 dark:border-slate-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-mono uppercase tracking-wider font-semibold px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
                            activeSection === 'pdf'
                              ? 'bg-blue-500/10 border-blue-500/25 text-blue-600 dark:text-blue-400'
                              : 'bg-indigo-500/10 border-indigo-500/25 text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          Parameters
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={handleUndoToolParam}
                            disabled={activeParamPast.length === 0}
                            title={`Undo parameter edit (${activeParamPast.length})`}
                            aria-label="Undo parameter change"
                            data-testid="param-undo-button"
                            className="p-1.5 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded-full glass-well disabled:opacity-35 transition-colors"
                          >
                            <Undo2 className="w-3.5 h-3.5 icon-spring" />
                          </button>
                          <button
                            type="button"
                            onClick={handleRedoToolParam}
                            disabled={activeParamFuture.length === 0}
                            title={`Redo parameter edit (${activeParamFuture.length})`}
                            aria-label="Redo parameter change"
                            data-testid="param-redo-button"
                            className="p-1.5 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded-full glass-well disabled:opacity-35 transition-colors"
                          >
                            <Redo2 className="w-3.5 h-3.5 icon-spring" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!requireAuthForAction('save parameter defaults')) return;
                              setSavedToolParamPresets((prev) => ({
                                ...prev,
                                [activeTool.id]: { ...toolParams },
                              }));
                              pushToast(`Saved default parameters for ${activeTool.name}`, 'success');
                            }}
                            title="Save current parameters as your personal default"
                            className="px-2.5 py-1 text-[10px] font-mono font-semibold glass-well hover:border-blue-500/60 rounded-full text-slate-600 dark:text-slate-300 flex items-center gap-1 transition-colors group"
                          >
                            <BookmarkCheck className="w-3 h-3 icon-spring" />
                            <span>Save Default</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const factory = buildDefaultParams(activeTool);
                              setParamsByToolId((prev) => ({ ...prev, [activeTool.id]: factory }));
                              setSavedToolParamPresets((prev) => {
                                const copy = { ...prev };
                                delete copy[activeTool.id];
                                return copy;
                              });
                              pushToast('Reset parameters to factory defaults', 'info');
                            }}
                            title="Reset to factory defaults"
                            aria-label="Reset parameters to factory defaults"
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-full glass-well group"
                          >
                            <RotateCcw className="w-3.5 h-3.5 icon-spring" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 border ${
                            activeSection === 'pdf'
                              ? 'bg-blue-500/12 border-blue-500/25 text-blue-600 dark:text-blue-400'
                              : 'bg-indigo-500/12 border-indigo-500/25 text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          <Sliders className="w-3.5 h-3.5 icon-spring" />
                        </span>
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 font-display truncate">
                          Configure {activeTool.name}
                        </h2>
                      </div>
                    </div>

                    {/* PDF Quick Page Range Presets + Interactive Clickable Page Pills (#2 Split, #4 Remove Pages, #6 Rotate, #8 Extract Pages) */}
                    {activeSection === 'pdf' &&
                      (activeTool.id === 'pdf-2-split' ||
                        activeTool.id === 'pdf-4-remove-pages' ||
                        activeTool.id === 'pdf-6-rotate' ||
                        activeTool.id === 'pdf-8-extract-pages') && (
                        <div className="p-3 glass-well rounded-2xl space-y-2 border border-blue-500/20">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
                            Quick Page Selection Presets:
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { label: 'First Page', val: '1' },
                              {
                                label: 'Last Page',
                                val: String(toolActiveFile?.pageCount || 2),
                              },
                              { label: 'Odd Pages', val: 'odd' },
                              { label: 'Even Pages', val: 'even' },
                              {
                                label: 'All Pages',
                                val: `1-${toolActiveFile?.pageCount || 5}`,
                              },
                            ].map((chip) => {
                              const targetKey =
                                activeTool.id === 'pdf-6-rotate'
                                  ? 'customPageRange'
                                  : activeTool.id === 'pdf-2-split'
                                    ? 'pageRange'
                                    : activeTool.params.find(
                                        (p) =>
                                          p.key.toLowerCase().includes('page') ||
                                          p.key.toLowerCase().includes('range')
                                      )?.key || activeTool.params[0]?.key;
                              const isChipActive =
                                activeTool.id === 'pdf-6-rotate'
                                  ? chip.label === 'All Pages'
                                    ? String(toolParams.targetPages || 'all') === 'all'
                                    : chip.val === 'odd' || chip.val === 'even'
                                      ? String(toolParams.targetPages) === chip.val
                                      : String(toolParams.targetPages) === 'custom' &&
                                        String(toolParams.customPageRange || '') === chip.val
                                  : activeTool.id === 'pdf-2-split'
                                    ? String(toolParams.splitMode || 'every-page') === 'range' &&
                                      String(toolParams.pageRange || '') === chip.val
                                    : Boolean(targetKey) &&
                                      String(toolParams[targetKey!] || '') === chip.val;
                              return (
                                <button
                                  key={chip.label}
                                  type="button"
                                  onClick={() => {
                                    if (!targetKey) return;
                                    if (activeTool.id === 'pdf-6-rotate') {
                                      if (chip.label === 'All Pages') {
                                        updateActiveToolParamsBatch({ targetPages: 'all' });
                                      } else if (chip.val === 'odd' || chip.val === 'even') {
                                        updateActiveToolParamsBatch({ targetPages: chip.val });
                                      } else {
                                        updateActiveToolParamsBatch({
                                          targetPages: 'custom',
                                          customPageRange: chip.val,
                                        });
                                      }
                                    } else if (activeTool.id === 'pdf-2-split') {
                                      updateActiveToolParamsBatch({
                                        splitMode: 'range',
                                        pageRange: chip.val,
                                      });
                                    } else {
                                      updateActiveToolParam(targetKey, chip.val);
                                    }
                                  }}
                                  className={`relative isolate px-2.5 py-1 text-[11px] font-mono rounded-full border transition-colors z-10 ${
                                    isChipActive
                                      ? 'font-bold border-transparent text-blue-700 dark:text-blue-50'
                                      : 'glass-well border-blue-200/70 dark:border-blue-800/60 hover:border-blue-500 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {isChipActive && (
                                    <motion.span
                                      layoutId="pdf-page-preset-pill"
                                      transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                      className="absolute inset-0 rounded-full liquid-glass-pill-blue -z-10 pointer-events-none"
                                    />
                                  )}
                                  {chip.label}
                                </button>
                              );
                            })}
                          </div>

                          {/* Interactive Page Number Pills when a PDF is uploaded */}
                          {toolActiveFile?.pageCount && toolActiveFile.pageCount > 1 && (
                            <div className="pt-2 border-t border-blue-500/15 space-y-1.5">
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                Click page numbers to toggle ({toolActiveFile.pageCount} pages):
                              </div>
                              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                                {Array.from({
                                  length: Math.min(24, toolActiveFile.pageCount),
                                }).map((_, idx) => {
                                  const pNum = String(idx + 1);
                                  const targetKey =
                                    activeTool.id === 'pdf-6-rotate'
                                      ? 'customPageRange'
                                      : activeTool.id === 'pdf-2-split'
                                        ? 'pageRange'
                                        : activeTool.params.find(
                                            (p) =>
                                              p.key.toLowerCase().includes('page') ||
                                              p.key.toLowerCase().includes('range')
                                          )?.key || activeTool.params[0]?.key;
                                  const isCustomMode =
                                    (activeTool.id !== 'pdf-6-rotate' ||
                                      String(toolParams.targetPages || 'all') === 'custom') &&
                                    (activeTool.id !== 'pdf-2-split' ||
                                      String(toolParams.splitMode || 'every-page') === 'range');
                                  const curRaw = String((targetKey && toolParams[targetKey]) || '');
                                  const tokens = curRaw
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean);
                                  const isSelectedPage = isCustomMode && tokens.includes(pNum);
                                  return (
                                    <button
                                      key={pNum}
                                      type="button"
                                      onClick={() => {
                                        if (!targetKey) return;
                                        const seedTokens = isCustomMode ? tokens : [];
                                        const nextTokens = isSelectedPage
                                          ? seedTokens.filter((t) => t !== pNum)
                                          : [
                                              ...seedTokens.filter(
                                                (t) =>
                                                  !t.includes('-') &&
                                                  t !== 'odd' &&
                                                  t !== 'even' &&
                                                  t !== 'all'
                                              ),
                                              pNum,
                                            ];
                                        const nextValue =
                                          nextTokens.length > 0 ? nextTokens.join(', ') : '1';
                                        if (activeTool.id === 'pdf-6-rotate') {
                                          updateActiveToolParamsBatch({
                                            targetPages: 'custom',
                                            customPageRange: nextValue,
                                          });
                                        } else if (activeTool.id === 'pdf-2-split') {
                                          updateActiveToolParamsBatch({
                                            splitMode: 'range',
                                            pageRange: nextValue,
                                          });
                                        } else {
                                          updateActiveToolParam(targetKey, nextValue);
                                        }
                                      }}
                                      className={`px-2 py-0.5 text-[10px] font-mono rounded-full border transition-all ${
                                        isSelectedPage
                                          ? 'liquid-glass-pill-blue font-bold border-transparent'
                                          : 'glass-well text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                      }`}
                                    >
                                      p.{pNum}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Image Studio Live Aspect Ratio & Resolution Liquid Glass Pills (#1 Single Resize, #3 Crop, #4 Batch Crop) */}
                    {activeSection === 'image' &&
                      (activeTool.id === 'img-1-single-resize' ||
                        activeTool.id === 'img-3-crop' ||
                        activeTool.id === 'img-4-batch-crop') && (
                        <div className="p-3 glass-well rounded-2xl space-y-2 border border-indigo-500/20">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-semibold">
                            Quick Aspect Ratio &amp; Resolution Presets:
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(activeTool.id === 'img-1-single-resize'
                              ? [
                                  { label: '1:1 Square', w: 1080, h: 1080, ratio: '1:1' },
                                  { label: '16:9 HD', w: 1920, h: 1080, ratio: '16:9' },
                                  { label: '4:5 Portrait', w: 1080, h: 1350, ratio: '4:5' },
                                  { label: '9:16 Story', w: 1080, h: 1920, ratio: '9:16' },
                                  { label: 'Passport', w: 600, h: 600, ratio: '1:1' },
                                  { label: '4K UHD', w: 3840, h: 2160, ratio: '16:9' },
                                ]
                              : [
                                  ...(activeTool.id === 'img-3-crop'
                                    ? [{ label: 'Freeform', w: 0, h: 0, ratio: 'free' }]
                                    : []),
                                  { label: 'Original', w: 0, h: 0, ratio: 'original' },
                                  { label: '1:1 Square', w: 1080, h: 1080, ratio: '1:1' },
                                  { label: '16:9 HD', w: 1920, h: 1080, ratio: '16:9' },
                                  { label: '4:5 Portrait', w: 1080, h: 1350, ratio: '4:5' },
                                  { label: '9:16 Story', w: 1080, h: 1920, ratio: '9:16' },
                                ]
                            ).map((preset) => {
                              const isPresetActive =
                                activeTool.id === 'img-1-single-resize'
                                  ? Number(toolParams.width) === preset.w &&
                                    Number(toolParams.height) === preset.h
                                  : String(
                                      toolParams.aspectRatio ||
                                        (activeTool.id === 'img-3-crop' ? 'free' : '1:1')
                                    ) === preset.ratio;
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => {
                                    if (activeTool.id === 'img-1-single-resize') {
                                      updateActiveToolParamsBatch({
                                        width: preset.w,
                                        height: preset.h,
                                      });
                                    } else {
                                      updateActiveToolParamsBatch({
                                        aspectRatio: preset.ratio,
                                        ...(preset.w > 0
                                          ? { customWidth: preset.w, customHeight: preset.h }
                                          : {}),
                                        cropBox: undefined,
                                      });
                                    }
                                  }}
                                  className={`relative isolate px-2.5 py-1 text-[11px] font-mono rounded-full border transition-colors z-10 ${
                                    isPresetActive
                                      ? 'font-bold border-transparent text-indigo-700 dark:text-indigo-50'
                                      : 'glass-well border-indigo-200/70 dark:border-indigo-800/60 hover:border-indigo-500 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {isPresetActive && (
                                    <motion.span
                                      layoutId="aspect-ratio-active-pill"
                                      transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                      className="absolute inset-0 rounded-full liquid-glass-pill-indigo -z-10 pointer-events-none"
                                    />
                                  )}
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {/* Standalone PDF Invoice Quick Templates (#66) */}
                    {activeTool.id === 'pdf-66-invoice-generator' && (
                      <div className="p-3 glass-well rounded-2xl space-y-2 border border-blue-500/20">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
                          Quick Invoice Templates:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            {
                              label: 'SaaS Enterprise License',
                              invoiceNumber: 'INV-2026-0842',
                              vendorName: 'FileWorks Engineering LLC',
                              clientName: 'Acme Global Enterprises Inc.',
                              lineItemsText:
                                'Enterprise PDF & Image Suite License | 1 | 1450.00\nCustom Pipeline Integration & Setup | 12 | 125.00\nPriority Engineering Support (Annual) | 1 | 600.00',
                              taxPercent: 8.5,
                            },
                            {
                              label: 'Design Agency Retainer',
                              invoiceNumber: 'INV-2026-1094',
                              vendorName: 'Nordic Creative Studio Ltd.',
                              clientName: 'Vanguard Retail Group',
                              lineItemsText:
                                'Brand Identity & Print Guidelines | 1 | 3200.00\nSocial Media Multi-Size Asset Kit | 4 | 450.00\nUI/UX Design Sprint (40 hrs) | 40 | 95.00',
                              taxPercent: 0,
                            },
                            {
                              label: 'Legal & Compliance Filing',
                              invoiceNumber: 'INV-2026-0318',
                              vendorName: 'Apex Legal Discovery Partners',
                              clientName: 'Meridian Holdings Corp.',
                              lineItemsText:
                                'Bates Stamping & Exhibit Indexing | 1 | 850.00\nPII Redaction & PDF/A Archival | 1 | 1200.00',
                              taxPercent: 6.0,
                            },
                          ].map((tpl) => {
                            const isTplActive = String(toolParams.invoiceNumber || '') === tpl.invoiceNumber;
                            return (
                              <button
                                key={tpl.label}
                                type="button"
                                onClick={() => {
                                  updateActiveToolParamsBatch({
                                    invoiceNumber: tpl.invoiceNumber,
                                    vendorName: tpl.vendorName,
                                    clientName: tpl.clientName,
                                    lineItemsText: tpl.lineItemsText,
                                    taxPercent: tpl.taxPercent,
                                  });
                                }}
                                className={`relative isolate px-2.5 py-1 text-[11px] font-mono rounded-full border transition-colors z-10 ${
                                  isTplActive
                                    ? 'font-bold border-transparent text-blue-700 dark:text-blue-50'
                                    : 'glass-well border-blue-200/70 dark:border-blue-800/60 hover:border-blue-500 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {isTplActive && (
                                  <motion.span
                                    layoutId="invoice-template-active-pill"
                                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                    className="absolute inset-0 rounded-full liquid-glass-pill-blue -z-10 pointer-events-none"
                                  />
                                )}
                                {tpl.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Duotone Studio Palette Presets (#52) */}
                    {activeTool.id === 'img-52-duotone-studio' && (
                      <div className="p-3 glass-well rounded-2xl space-y-2 border border-indigo-500/20">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-semibold">
                          Quick Duotone Color Palettes:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Cyber Indigo / Sky', shadow: '#1E1B4B', highlight: '#38BDF8' },
                            { label: 'Spotify Emerald / Obsidian', shadow: '#064E3B', highlight: '#34D399' },
                            { label: 'Sunset Crimson / Gold', shadow: '#4C0519', highlight: '#FBBF24' },
                            { label: 'Archival Cyanotype', shadow: '#0C4A6E', highlight: '#E0F2FE' },
                          ].map((pal) => {
                            const isPalActive = String(toolParams.shadowColor || '').toUpperCase() === pal.shadow;
                            return (
                              <button
                                key={pal.label}
                                type="button"
                                onClick={() => {
                                  updateActiveToolParamsBatch({
                                    shadowColor: pal.shadow,
                                    highlightColor: pal.highlight,
                                  });
                                }}
                                className={`relative isolate px-2.5 py-1 text-[11px] font-mono rounded-full border transition-colors z-10 ${
                                  isPalActive
                                    ? 'font-bold border-transparent text-indigo-700 dark:text-indigo-50'
                                    : 'glass-well border-indigo-200/70 dark:border-indigo-800/60 hover:border-indigo-500 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {isPalActive && (
                                  <motion.span
                                    layoutId="duotone-palette-active-pill"
                                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                    className="absolute inset-0 rounded-full liquid-glass-pill-indigo -z-10 pointer-events-none"
                                  />
                                )}
                                {pal.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* #2 Split PDF Pre-Run File Count Summary */}
                    {activeTool.id === 'pdf-2-split' && (
                      <div className="px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] font-mono text-blue-700 dark:text-blue-300">
                        {estimatePdfSplitSummary(toolActiveFile?.pageCount || 1, toolParams)}
                      </div>
                    )}

                    {/* Watermark Quick Presets (#34 PDF & #32 Image) */}
                    {(activeTool.id === 'pdf-34-add-watermark' || activeTool.id === 'img-32-watermark') && (
                      <div className="p-2.5 glass-well rounded-2xl space-y-1.5 border border-blue-500/20">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                          Quick Watermark Presets:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {['CONFIDENTIAL', 'DRAFT', 'COPY', 'DO NOT DISTRIBUTE', 'FILEWORKS'].map((wmText) => {
                            const targetKey = activeTool.id === 'pdf-34-add-watermark' ? 'watermarkText' : 'text';
                            const isActiveWm = String(toolParams[targetKey] || '') === wmText;
                            return (
                              <button
                                key={wmText}
                                type="button"
                                onClick={() => updateActiveToolParam(targetKey, wmText)}
                                className={`px-2 py-0.5 text-[10px] font-mono rounded-full border transition-colors ${
                                  isActiveWm
                                    ? 'liquid-glass-pill-blue font-bold border-transparent'
                                    : 'glass-card text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {wmText}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* QR Generator Type Presets (#37) */}
                    {activeTool.id === 'img-37-qr-generator' && (
                      <div className="p-2.5 glass-well rounded-2xl space-y-1.5 border border-indigo-500/20">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-semibold">
                          QR Content Templates:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'URL', val: 'https://fileworks.app' },
                            { label: 'Wi-Fi', val: 'WIFI:T:WPA;S:MyNetwork;P:SecretPass;;' },
                            { label: 'vCard', val: 'BEGIN:VCARD\nVERSION:3.0\nFN:Alex Rivera\nTEL:+15550199\nEND:VCARD' },
                            { label: 'UPI', val: 'upi://pay?pa=merchant@bank&pn=FileWorks&cu=INR' },
                            { label: 'Text', val: 'Verified offline QR payload via FileWorks' },
                          ].map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              onClick={() => updateActiveToolParam('qrContent', q.val)}
                              className="px-2 py-0.5 text-[10px] font-mono rounded-full glass-card hover:border-indigo-500 text-slate-700 dark:text-slate-200"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Handwritten Signature Pad (#36 Digital Sign) */}
                    {activeTool.id === 'pdf-36-digital-sign' && (
                      <PdfSignaturePadCard
                        signatureDataUrl={typeof toolParams.signatureDataUrl === 'string' ? toolParams.signatureDataUrl : ''}
                        onChange={(dataUrl) => updateActiveToolParam('signatureDataUrl', dataUrl)}
                      />
                    )}

                    {/* Live Calculated Invoice Totals Card (#66) */}
                    {activeTool.id === 'pdf-66-invoice-generator' && (() => {
                      const lines = String(toolParams.lineItemsText || '').split(/\r?\n/).filter((l) => l.trim());
                      let sub = 0;
                      for (const line of lines) {
                        const parts = line.split('|').map((s) => s.trim());
                        const rawQty = parts[1] !== undefined && parts[1] !== '' ? Number(parts[1]) : 1;
                        const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 1;
                        const rawPrice = parts[2] !== undefined && parts[2] !== '' ? Number(parts[2]) : 0;
                        const rate = Number.isFinite(rawPrice) ? Math.max(0, rawPrice) : 0;
                        sub += qty * rate;
                      }
                      const rawTax = Number(toolParams.taxPercent ?? 8.5);
                      const taxPct = Number.isFinite(rawTax) ? Math.max(0, Math.min(50, rawTax)) : 0;
                      const taxAmt = (sub * taxPct) / 100;
                      const sym = formatInvoiceCurrencyPrefix(String(toolParams.currencySymbol || '$'));
                      return (
                        <div className="p-2.5 glass-well rounded-2xl border border-blue-500/20 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">
                            {lines.length} items · Sub {sym}{sub.toFixed(2)} + Tax {sym}{taxAmt.toFixed(2)}
                          </span>
                          <span className="font-bold text-blue-600 dark:text-blue-400">
                            Total: {sym}{(sub + taxAmt).toFixed(2)}
                          </span>
                        </div>
                      );
                    })()}

                    <motion.div
                      key={activeTool.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-4"
                    >
                      {activeTool.params
                        .filter((param) => shouldShowToolParam(activeTool.id, param.key, toolParams))
                        .map((param) => {
                        const val = toolParams[param.key] ?? param.defaultValue;
                        const inputId = `param-${activeTool.id}-${param.key}`;
                        return (
                          <div key={param.key} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={inputId}
                                className="text-xs font-medium text-slate-700 dark:text-slate-300"
                              >
                                {param.label}
                              </label>
                              {param.type === 'range' && (
                                <span className="text-xs font-mono tabular-nums text-blue-600 dark:text-blue-400">
                                  {val}
                                  {param.unit ? ` ${param.unit}` : ''}
                                </span>
                              )}
                            </div>

                            {param.type === 'select' &&
                              (param.options && param.options.length >= 2 && param.options.length <= 4 ? (
                                <LiquidOptionPillGroup
                                  options={param.options}
                                  value={String(val)}
                                  onChange={(nextVal) => updateActiveToolParam(param.key, nextVal)}
                                  layoutId={`param-pill-${activeTool.id}-${param.key}`}
                                  accent={activeSection === 'image' ? 'indigo' : 'blue'}
                                  compact
                                />
                              ) : (
                                <select
                                  id={inputId}
                                  value={String(val)}
                                  onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                                  className="w-full glass-well rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                                >
                                  {param.options?.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ))}

                            {param.type === 'range' && (
                              <input
                                id={inputId}
                                type="range"
                                min={param.min ?? 0}
                                max={param.max ?? 100}
                                step={param.step ?? 1}
                                value={Number(val)}
                                onChange={(e) =>
                                  updateActiveToolParam(param.key, Number(e.target.value))
                                }
                                className="w-full accent-blue-600"
                              />
                            )}

                            {param.type === 'number' && (
                              <input
                                id={inputId}
                                type="number"
                                min={param.min}
                                max={param.max}
                                step={param.step ?? 1}
                                value={val === '' || val === null || val === undefined ? '' : val}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  if (raw === '') {
                                    updateActiveToolParam(param.key, '');
                                  } else {
                                    const num = Number(raw);
                                    if (Number.isFinite(num)) updateActiveToolParam(param.key, num);
                                  }
                                }}
                                onBlur={() => {
                                  if (val === '' || val === null || val === undefined || Number.isNaN(Number(val))) {
                                    updateActiveToolParam(param.key, param.defaultValue ?? 0);
                                  }
                                }}
                                className="w-full glass-well rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                              />
                            )}

                            {param.type === 'password' && (
                              <div className="relative">
                                <input
                                  id={inputId}
                                  type={revealedPasswordKeys[inputId] ? 'text' : 'password'}
                                  value={String(val)}
                                  placeholder={param.placeholder}
                                  onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                                  className="w-full glass-well rounded-xl pl-3 pr-9 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedPasswordKeys((prev) => ({
                                      ...prev,
                                      [inputId]: !prev[inputId],
                                    }))
                                  }
                                  aria-label={revealedPasswordKeys[inputId] ? 'Hide password' : 'Show password'}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                                >
                                  {revealedPasswordKeys[inputId] ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            )}

                            {param.type === 'text' && (
                              <input
                                id={inputId}
                                type="text"
                                value={String(val)}
                                placeholder={param.placeholder}
                                onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                                className="w-full glass-well rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                              />
                            )}

                            {param.type === 'textarea' && (
                              <textarea
                                id={inputId}
                                rows={4}
                                value={String(val)}
                                placeholder={param.placeholder}
                                onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                                className="w-full glass-well rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                              />
                            )}

                            {param.type === 'color' && (
                              <div className="flex items-center gap-2">
                                <input
                                  id={inputId}
                                  type="color"
                                  value={String(val)}
                                  onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                                  className="h-8 w-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer"
                                />
                                <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                                  {String(val)}
                                </span>
                              </div>
                            )}

                            {param.type === 'boolean' && (
                              <LiquidSwitchPill
                                id={inputId}
                                checked={Boolean(val)}
                                onChange={(nextChecked) =>
                                  updateActiveToolParam(param.key, nextChecked)
                                }
                                label="Enabled"
                                accent={activeSection === 'image' ? 'indigo' : 'blue'}
                              />
                            )}
                          </div>
                        );
                      })}

                      {(activeTool.id === 'pdf-27-html-to-pdf' ||
                        activeTool.id === 'pdf-29-markdown-to-pdf' ||
                        activeTool.id === 'pdf-30-text-to-pdf') &&
                        toolActiveFile &&
                        String(toolParams.inputMode || 'paste') === 'file' && (
                          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-2 text-xs">
                            <span className="text-emerald-800 dark:text-emerald-200 font-medium truncate">
                              Ready to convert entire uploaded file:{' '}
                              <strong className="font-mono">{toolActiveFile.name}</strong> (
                              {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB)
                            </span>
                            <button
                              type="button"
                              onClick={() => updateActiveToolParam('inputMode', 'paste')}
                              className="px-2 py-0.5 text-[11px] font-semibold glass-well rounded-lg shrink-0"
                            >
                              Paste Code
                            </button>
                          </div>
                        )}

                      {/* Extra Catalog Browser for #30 File Encryption (104 Cipher Profiles) */}
                      {activeTool.id === 'img-30-encryption' && (
                        <div className="pt-2">
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                            104 Cipher Cascade Profiles (Click to load):
                          </div>
                          <div className="max-h-28 overflow-y-auto glass-well rounded-xl p-1.5 space-y-1">
                            {ENCRYPTION_104_PROFILES.slice(0, 24).map((prof) => (
                              <button
                                key={prof}
                                type="button"
                                onClick={() => updateActiveToolParam('cipherProfile', prof)}
                                className={`w-full text-left px-2 py-1 rounded-lg text-[11px] font-mono truncate transition-colors ${
                                  String(toolParams.cipherProfile) === prof
                                    ? 'bg-indigo-600 text-white'
                                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                                }`}
                              >
                                {prof}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </motion.div>

                    {/* Part 2 Function 3 & Naming/Recipe Bar */}
                    <CustomPresetsAndNamingBar
                      activeToolId={activeTool.id}
                      activeToolName={activeTool.name}
                      namedPresets={customNamedToolPresets[activeTool.id] || []}
                      onSaveNamedPreset={handleSaveNamedPreset}
                      onApplyNamedPreset={handleApplyNamedPreset}
                      onDeleteNamedPreset={handleDeleteNamedPreset}
                      filenameRule={outputFilenameRule}
                      onUpdateFilenameRule={(rule) => {
                        if (!requireAuthForAction('save smart filename rules')) return;
                        setOutputFilenameRule(rule);
                      }}
                      onExportRecipe={handleExportRecipe}
                      onImportRecipeFile={handleImportRecipeFile}
                    />
                  </div>

                  {/* Primary Execution Action */}
                  <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5 shrink-0">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>Target Format</span>
                      <span
                        className={`uppercase font-semibold px-2.5 py-0.5 rounded-full border ${
                          activeSection === 'pdf'
                            ? 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/20'
                            : 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border-indigo-500/20'
                        }`}
                      >
                        .{activeTool.outputExt}
                      </span>
                    </div>

                    <MorphActionButton
                      onClick={() => void handleRunActiveTool()}
                      disabled={isProcessing}
                      isProcessing={isProcessing}
                      progress={workerProgress}
                      isDone={runCompletedFlash}
                      label={
                        inToolViewTab === 'output'
                          ? `Re-Run ${activeTool.name}`
                          : MULTI_OUTPUT_TOOL_IDS.has(activeTool.id)
                          ? `Run & Extract Files`
                          : `Run ${activeTool.name}`
                      }
                      accent={activeSection === 'image' ? 'indigo' : 'blue'}
                      icon={activeTool.executionMode.includes('Gemini AI') ? Sparkles : Zap}
                      testId="inspector-run-button"
                    />
                  </div>
                </aside>

                {/* Bottom Center Block (Tablet & Desktop Col 1 Row 3, Mobile Order 3): Preview Stage & Output Banner */}
                <div
                  onScroll={handlePaneScroll}
                  className={`${
                    inToolViewTab === 'settings' && !LIVE_VISUAL_TOOL_IDS.has(activeTool.id)
                      ? 'hidden md:flex'
                      : 'flex'
                  } flex-col gap-3 workbench-split-pane workbench-split-preview order-3 md:order-none md:col-start-1 md:row-start-3 md:h-full md:independent-scroll px-3 sm:px-4 pb-[calc(92px+var(--safe-bottom))] md:pb-3 pt-1 sm:pt-2 min-w-0`}
                >
                  {!(
                    inToolViewTab === 'output' &&
                    isApprovedOutput &&
                    (LIVE_VISUAL_TOOL_IDS.has(activeTool.id) ||
                      (MULTI_OUTPUT_TOOL_IDS.has(activeTool.id) && toolIndividualFiles.length > 0) ||
                      (activeSection === 'pdf' && toolPdfResult && toolPdfResult.mimeType !== 'application/pdf') ||
                      (activeSection === 'image' && toolImageResult && !toolImageResult.mimeType.startsWith('image/')))
                  ) && (
                  <motion.div
                    key={`stage-${inToolViewTab}`}
                    initial={{ opacity: 0, x: tabSlideDir * 14 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className={`${inToolViewTab === 'output' ? 'order-2' : 'order-1'} min-h-[250px] sm:min-h-[280px] bg-checkerboard glass-card glass-specular rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between relative overflow-hidden transition-shadow ${
                      inToolViewTab === 'output'
                        ? activeSection === 'pdf'
                          ? 'md:ring-1 md:ring-blue-500/30'
                          : 'md:ring-1 md:ring-indigo-500/30'
                        : ''
                    }`}
                  >
                    {/* Contextual Floating Stage HUD Pill (Part 1 Major Update #2) */}
                    <div className="hidden sm:flex items-center gap-2 self-end mb-2 px-2.5 py-1 rounded-full glass-well text-[10px] font-mono text-slate-500 dark:text-slate-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      <span>
                        {pwaInstall.isApk ? 'On-Device · Offline' : 'On-Device Engine'} ·{' '}
                        {activeTool.engineLabel}
                      </span>
                      {outputFilenameRule.enabled && (
                        <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          Rule: {outputFilenameRule.pattern}
                        </span>
                      )}
                    </div>

                    {isStageTransitioning ? (
                      <StageSkeletonLoader title={`Loading #${activeTool.number} ${activeTool.name}...`} />
                    ) : activeSection === 'pdf' ? (
                      (() => {
                        const isPdfOutputResult =
                          Boolean(stagePdfResult) && stagePdfResult?.mimeType === 'application/pdf';
                        const activePdfBytes = isPdfOutputResult
                          ? stagePdfResult!.outputBytes
                          : toolActiveFile?.pdfBytes &&
                            new TextDecoder('latin1')
                              .decode(toolActiveFile.pdfBytes.slice(0, 8))
                              .startsWith('%PDF-')
                          ? toolActiveFile.pdfBytes
                          : null;
                        const activePdfName = isPdfOutputResult
                          ? stagePdfResult!.fileName
                          : toolActiveFile?.name || 'document.pdf';
                        const pdfStageMode: 'source' | 'converted' | 'output' = isPdfOutputResult
                          ? isApprovedOutput
                            ? 'output'
                            : 'converted'
                          : 'source';
                        const pageSelectTools = new Set([
                          'pdf-2-split',
                          'pdf-4-remove-pages',
                          'pdf-6-rotate',
                          'pdf-8-extract-pages',
                        ]);
                        const selectedPagesList: number[] = (() => {
                          if (!pageSelectTools.has(activeTool.id)) return [];
                          const key =
                            activeTool.id === 'pdf-4-remove-pages'
                              ? 'pagesToRemove'
                              : activeTool.id === 'pdf-6-rotate'
                              ? 'customPageRange'
                              : 'pageRange';
                          const raw = String(toolParams[key] || '');
                          const maxP = stagePdfResult?.pageCount || toolActiveFile?.pageCount || 24;
                          const set = new Set<number>();
                          for (const tok of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
                            if (/^\d+$/.test(tok)) {
                              const n = Number(tok);
                              if (n >= 1 && n <= maxP) set.add(n);
                            } else if (/^(\d+)-(\d+)$/.test(tok)) {
                              const [, a, b] = tok.match(/^(\d+)-(\d+)$/)!;
                              for (let k = Number(a); k <= Math.min(maxP, Number(b)); k++) set.add(k);
                            }
                          }
                          return Array.from(set);
                        })();

                        const handleToggleThumbPage = (pNum: number) => {
                          const exists = selectedPagesList.includes(pNum);
                          const next = exists
                            ? selectedPagesList.filter((n) => n !== pNum)
                            : [...selectedPagesList, pNum].sort((a, b) => a - b);
                          const rangeStr = next.length > 0 ? next.join(', ') : '1';
                          if (activeTool.id === 'pdf-4-remove-pages') {
                            updateActiveToolParam('pagesToRemove', rangeStr);
                          } else if (activeTool.id === 'pdf-6-rotate') {
                            updateActiveToolParamsBatch({
                              targetPages: 'custom',
                              customPageRange: rangeStr,
                            });
                          } else if (activeTool.id === 'pdf-2-split') {
                            updateActiveToolParamsBatch({
                              splitMode: 'range',
                              pageRange: rangeStr,
                            });
                          } else {
                            updateActiveToolParam('pageRange', rangeStr);
                          }
                        };

                        return (
                          <div className="space-y-3 flex-1 flex flex-col min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 glass-well rounded-xl text-xs text-slate-500 dark:text-slate-400">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    stagePdfResult
                                      ? 'bg-emerald-500'
                                      : toolActiveFile
                                      ? 'bg-blue-500'
                                      : 'bg-slate-400 dark:bg-slate-500'
                                  }`}
                                />
                                <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                                  {stagePdfResult
                                    ? `${
                                        isApprovedOutput ? 'Processed Output' : 'Converted Preview'
                                      } — ${stagePdfResult.fileName} (${stagePdfResult.pageCount}p · ${(
                                        stagePdfResult.outputBytes.byteLength / 1024
                                      ).toFixed(1)} KB)`
                                    : toolActiveFile
                                    ? `Source File — ${toolActiveFile.name} (${
                                        toolActiveFile.pageCount || 1
                                      }p · ${(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB)`
                                    : isDirectPdfTool
                                    ? 'Direct Generator Stage Ready'
                                    : 'Document Preview Stage'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {LIVE_VISUAL_TOOL_IDS.has(activeTool.id) && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-mono font-semibold">
                                    Live Stage
                                  </span>
                                )}
                                <span className="font-mono text-[11px] uppercase px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                                  .{activeTool.outputExt}
                                </span>
                              </div>
                            </div>

                            {activePdfBytes &&
                            inToolViewTab === 'settings' &&
                            !LIVE_VISUAL_TOOL_IDS.has(activeTool.id) &&
                            toolActiveFile ? (
                              <div className="flex-1 flex flex-col items-center justify-center text-center p-5 bg-studio-dots border border-dashed border-slate-300/80 dark:border-slate-700/80 rounded-2xl space-y-2.5">
                                <AnimatedCircularIcon icon={FileText} tone="blue" size="md" />
                                <div className="space-y-1 max-w-md">
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                                    Ready to Process — {toolActiveFile.name}
                                  </h3>
                                  <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                                    {toolActiveFile.pageCount || 1} page(s) ·{' '}
                                    {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB · Configure{' '}
                                    {activeTool.name} settings on the right, then click Run.
                                  </p>
                                </div>
                              </div>
                            ) : activePdfBytes ? (
                              <PdfjsCanvasViewer
                                pdfBytes={activePdfBytes}
                                fileName={activePdfName}
                                isGuestMode={isGuest}
                                onRequireLogin={requireAuthForAction}
                                initialPassword={
                                  unlockedPdfPasswordByFp[computePdfFingerprint(activePdfBytes)]
                                }
                                onPasswordUnlocked={(pw) => {
                                  const fp = computePdfFingerprint(activePdfBytes);
                                  setUnlockedPdfPasswordByFp((prev) =>
                                    prev[fp] === pw ? prev : { ...prev, [fp]: pw }
                                  );
                                }}
                                visualMeta={
                                  stagePdfResult?.visualMeta || buildPdfVisualMeta(activeTool.id, toolParams)
                                }
                                stageBadge={pdfStageMode}
                                extractedText={stagePdfResult?.previewText || toolActiveFile?.text || ''}
                                showExtractedTextOption={Boolean(
                                  stagePdfResult?.previewText || toolActiveFile?.text
                                )}
                                showThumbnailStrip={
                                  pageSelectTools.has(activeTool.id) ||
                                  (stagePdfResult?.pageCount || toolActiveFile?.pageCount || 1) > 1
                                }
                                selectedPages={selectedPagesList}
                                onTogglePageSelect={
                                  pageSelectTools.has(activeTool.id) ? handleToggleThumbPage : undefined
                                }
                                interactiveMode={
                                  inToolViewTab === 'settings'
                                    ? activeTool.id === 'pdf-40-gui-editor'
                                      ? 'gui-place'
                                      : activeTool.id === 'pdf-44-draw'
                                      ? 'draw'
                                      : activeTool.id === 'pdf-7-crop'
                                      ? 'crop'
                                      : 'none'
                                    : 'none'
                                }
                                controlledPageNum={pdfStagePageByToolId[activeTool.id]}
                                onPageNumChange={(nextPage) => {
                                  setPdfStagePageByToolId((prev) => ({
                                    ...prev,
                                    [activeTool.id]: nextPage,
                                  }));
                                  if (
                                    activeTool.id === 'pdf-40-gui-editor' ||
                                    activeTool.id === 'pdf-42-add-image' ||
                                    activeTool.id === 'pdf-44-draw' ||
                                    activeTool.id === 'pdf-45-annotations'
                                  ) {
                                    updateActiveToolParam('targetPage', nextPage);
                                  }
                                }}
                                onChangeCropMargins={(margins) => {
                                  updateActiveToolParamsBatch({
                                    marginTop: margins.top,
                                    marginRight: margins.right,
                                    marginBottom: margins.bottom,
                                    marginLeft: margins.left,
                                  });
                                }}
                                drawColor={String(toolParams.strokeColor || '#FACC15')}
                                drawWidth={Number(toolParams.strokeWidth ?? 12)}
                                drawShapeMode={String(toolParams.toolMode || 'highlighter')}
                                drawStrokes={(toolParams.drawStrokes as PdfDrawStroke[]) || []}
                                onAddDrawStroke={(stroke) => {
                                  const prev = Array.isArray(toolParams.drawStrokes)
                                    ? toolParams.drawStrokes
                                    : [];
                                  updateActiveToolParam('drawStrokes', [...prev, stroke]);
                                }}
                                onUndoDrawStroke={() => {
                                  const prev = Array.isArray(toolParams.drawStrokes)
                                    ? toolParams.drawStrokes
                                    : [];
                                  updateActiveToolParam('drawStrokes', prev.slice(0, -1));
                                }}
                                onClearDrawStrokes={() => updateActiveToolParam('drawStrokes', [])}
                                onGuiPlaceCoords={(xPt, yPt, pageNumber) => {
                                  setPdfStagePageByToolId((prev) => ({
                                    ...prev,
                                    [activeTool.id]: pageNumber,
                                  }));
                                  updateActiveToolParamsBatch({
                                    targetPage: pageNumber,
                                    xCoord: xPt,
                                    yCoord: yPt,
                                  });
                                  pushToast(
                                    `Target callout anchor moved to Page ${pageNumber} (${xPt}, ${yPt})`,
                                    'info'
                                  );
                                }}
                                onOpenFullscreen={() =>
                                  openFullScreenPdfModal(
                                    activePdfName,
                                    activePdfBytes,
                                    stagePdfResult?.visualMeta ||
                                      buildPdfVisualMeta(activeTool.id, toolParams)
                                  )
                                }
                                onCopyText={(txt) => {
                                  if (!requireAuthForAction('copy extracted document text')) return;
                                  void copyTextToClipboard(txt);
                                  setCopiedActionBadge('copy-text');
                                  setTimeout(
                                    () =>
                                      setCopiedActionBadge((cur) =>
                                        cur === 'copy-text' ? null : cur
                                      ),
                                    1600
                                  );
                                  pushToast('Copied extracted text to clipboard', 'success');
                                }}
                                copiedText={copiedActionBadge === 'copy-text'}
                              />
                            ) : stagePdfResult?.previewText || toolActiveFile?.text ? (
                              <div
                                onCopy={(e) => {
                                  if (isGuest) {
                                    e.preventDefault();
                                    requireAuthForAction('copy extracted document text');
                                  }
                                }}
                                onCut={(e) => {
                                  if (isGuest) {
                                    e.preventDefault();
                                    requireAuthForAction('copy extracted document text');
                                  }
                                }}
                                onContextMenu={(e) => {
                                  if (isGuest) {
                                    e.preventDefault();
                                    requireAuthForAction('copy extracted document text');
                                  }
                                }}
                                className={`flex-1 p-3.5 glass-well rounded-xl font-mono text-xs text-slate-800 dark:text-slate-200 overflow-y-auto max-h-[380px] whitespace-pre-wrap ${
                                  isGuest ? 'select-none' : ''
                                }`}
                              >
                                {stagePdfResult?.previewText || toolActiveFile?.text}
                              </div>
                            ) : (
                              <div
                                onClick={() => {
                                  if (!isDirectPdfTool) fileInputRef.current?.click();
                                }}
                                className={`flex-1 flex flex-col items-center justify-center text-center p-4 sm:p-6 bg-studio-dots border border-dashed border-slate-300/80 dark:border-slate-700/80 rounded-2xl space-y-3 transition-all ${
                                  !isDirectPdfTool
                                    ? 'cursor-pointer hover:border-blue-500/60 hover:bg-blue-500/[0.03]'
                                    : ''
                                }`}
                              >
                                <AnimatedCircularIcon
                                  icon={isDirectPdfTool ? Sparkles : FileText}
                                  tone="blue"
                                  size="md"
                                />
                                <div className="space-y-1.5 max-w-md">
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                                    {isDirectPdfTool
                                      ? 'Direct Generator Stage Ready'
                                      : 'Document Canvas Ready'}
                                  </h3>
                                  <p className="text-xs text-slate-600 dark:text-slate-400">
                                    {isDirectPdfTool
                                      ? `Configure parameters in the inspector and click "Run ${activeTool.name}", or optionally load a source file above.`
                                      : `Upload ${
                                          isMultiFileTool
                                            ? 'multiple PDF or document files'
                                            : 'a PDF or document file'
                                        } to inspect live rendered pages and run "${activeTool.name}".`}
                                  </p>
                                </div>
                                {!isDirectPdfTool && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      fileInputRef.current?.click();
                                    }}
                                    className="px-4 py-2 text-xs font-semibold text-white btn-accent-blue rounded-xl flex items-center gap-1.5 group"
                                  >
                                    <Upload className="w-3.5 h-3.5 icon-spring" />
                                    <span>{isMultiFileTool ? 'Select PDF Files' : 'Select Document'}</span>
                                  </button>
                                )}
                                <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-mono">
                                  <span className="px-2.5 py-1 rounded-full glass-well text-slate-600 dark:text-slate-300">
                                    1. Input
                                  </span>
                                  <span className="text-slate-400">→</span>
                                  <span className="px-2.5 py-1 rounded-full glass-well text-slate-600 dark:text-slate-300">
                                    2. Configure
                                  </span>
                                  <span className="text-slate-400">→</span>
                                  <span className="px-2.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 uppercase font-semibold">
                                    3. .{activeTool.outputExt}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    ) : (
                      /* Image Studio Interactive HTML5 Canvas + Floating Liquid Glass Editing Toolbar */
                      <div className="flex-1 flex flex-col items-center justify-start gap-3 min-w-0">
                        <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 glass-well rounded-2xl text-xs text-slate-500 dark:text-slate-400 shrink-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                stageImageResult
                                  ? 'bg-emerald-500'
                                  : toolActiveFile
                                  ? 'bg-indigo-500'
                                  : 'bg-slate-400 dark:bg-slate-500'
                              }`}
                            />
                            <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                              Canvas Stage ·{' '}
                              {stageImageResult
                                ? `${stageImageResult.width} × ${stageImageResult.height} px`
                                : toolActiveFile?.dimensions ||
                                  (isStandaloneImgTool ? 'Generator Ready' : 'Image Preview Ready')}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {(stageImageResult || toolActiveFile?.canRenderAsImg) && (
                              <>
                                <div className="flex items-center gap-0.5 p-0.5 glass-card rounded-full font-mono text-[11px] border border-slate-200/70 dark:border-slate-800/70">
                                  {(['fit', 100, 200] as const).map((zMode) => {
                                    const isZoomActive = imageStageZoom === zMode;
                                    return (
                                      <button
                                        key={String(zMode)}
                                        type="button"
                                        onClick={() => setImageStageZoom(zMode)}
                                        className={`relative isolate px-2.5 py-0.5 rounded-full transition-colors z-10 ${
                                          isZoomActive
                                            ? 'text-indigo-700 dark:text-indigo-50 font-bold'
                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                      >
                                        {isZoomActive && (
                                          <motion.span
                                            layoutId="img-stage-zoom-pill"
                                            transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                            className="absolute inset-0 rounded-full liquid-glass-pill-indigo -z-10 pointer-events-none"
                                          />
                                        )}
                                        {zMode === 'fit' ? 'Fit' : `${zMode}%`}
                                      </button>
                                    );
                                  })}
                                </div>

                                <div
                                  className="flex items-center gap-1 p-0.5 glass-card rounded-full border border-slate-200/70 dark:border-slate-800/70"
                                  data-testid="canvas-floating-toolbar"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setStageRotateDeg((d) => (((d + 90) % 360) as 0 | 90 | 180 | 270))
                                    }
                                    title={`Rotate preview 90° (${stageRotateDeg}°)`}
                                    aria-label="Rotate preview 90 degrees"
                                    className={`px-2 py-1 rounded-full text-[11px] font-mono flex items-center gap-1 transition-all tactile-press ${
                                      stageRotateDeg !== 0
                                        ? 'liquid-glass-pill-indigo font-bold'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400'
                                    }`}
                                  >
                                    <RotateCw className="w-3 h-3 icon-spring" />
                                    <span className="hidden lg:inline">
                                      {stageRotateDeg !== 0 ? `${stageRotateDeg}°` : 'Rotate'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setStageFlipH((f) => !f)}
                                    title="Flip horizontal preview"
                                    aria-label="Flip preview horizontally"
                                    className={`px-2 py-1 rounded-full text-[11px] font-mono flex items-center gap-1 transition-all tactile-press ${
                                      stageFlipH
                                        ? 'liquid-glass-pill-indigo font-bold'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400'
                                    }`}
                                  >
                                    <FlipHorizontal className="w-3 h-3 icon-spring" />
                                    <span className="hidden lg:inline">Flip</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isApprovedOutput && toolImageResult?.mimeType.startsWith('image/')) {
                                        handleSendOutputToTool('img-3-crop');
                                      } else {
                                        const cropTool = IMAGE_TOOLS.find((t) => t.id === 'img-3-crop');
                                        if (cropTool) handleSelectTool(cropTool);
                                      }
                                    }}
                                    title="Open in Crop & Trim tool (#3)"
                                    aria-label="Open crop tool"
                                    className={`px-2 py-1 rounded-full text-[11px] font-mono flex items-center gap-1 transition-all tactile-press ${
                                      activeTool.id === 'img-3-crop'
                                        ? 'liquid-glass-pill-indigo font-bold'
                                        : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400'
                                    }`}
                                  >
                                    <Crop className="w-3 h-3 icon-spring" />
                                    <span className="hidden xl:inline">Crop</span>
                                  </button>
                                  {(stageRotateDeg !== 0 || stageFlipH || imageStageZoom !== 'fit') && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setStageRotateDeg(0);
                                        setStageFlipH(false);
                                        setImageStageZoom('fit');
                                      }}
                                      title="Reset preview transforms"
                                      aria-label="Reset preview transforms"
                                      className="p-1 rounded-full text-slate-500 hover:text-rose-500 transition-colors"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </>
                            )}
                            {BEFORE_AFTER_COMPARE_TOOL_IDS.has(activeTool.id) &&
                              stageImageResult &&
                              toolActiveFile?.canRenderAsImg &&
                              Boolean(isRenderableImageUrl(stageImageResult.outputDataUrl)) &&
                              !stageImageResult.fileName.endsWith('.json') &&
                              !stageImageResult.fileName.endsWith('.enc') &&
                              !stageImageResult.fileName.endsWith('.zip') &&
                              !stageImageResult.fileName.endsWith('.pdf') && (
                                <LiquidSwitchPill
                                  checked={showCompareCurtain}
                                  onChange={setShowCompareCurtain}
                                  label={`Split (${compareSplit}%)`}
                                  accent="indigo"
                                />
                              )}
                          </div>
                        </div>

                        {INTERACTIVE_IMAGE_STAGE_TOOL_IDS.has(activeTool.id) &&
                        toolActiveFile?.canRenderAsImg &&
                        toolActiveFile.imageDataUrl &&
                        inToolViewTab === 'settings' ? (
                          <div className="w-full max-w-3xl mx-auto">
                            <LiveImageInteractiveStage
                              toolId={activeTool.id}
                              sourceDataUrl={toolActiveFile.imageDataUrl}
                              secondaryDataUrl={
                                activeTool.id === 'img-42-compare-slider' && toolFiles.length >= 2
                                  ? toolFiles[1]?.imageDataUrl
                                  : undefined
                              }
                              outputDataUrl={stageImageResult?.outputDataUrl}
                              params={toolParams}
                              onUpdateParam={(k, v) => updateActiveToolParam(k, v)}
                              onNotify={(msg, tone) => pushToast(msg, tone || 'info')}
                            />
                          </div>
                        ) : stageImageResult ? (
                          Boolean(isRenderableImageUrl(stageImageResult.outputDataUrl)) ? (
                            <div
                              onContextMenu={(e) => {
                                if (isGuest) e.preventDefault();
                              }}
                              className="space-y-3 flex flex-col items-center max-w-full"
                            >
                              <div
                                className="max-w-full transition-transform duration-300 ease-out"
                                style={
                                  !showCompareCurtain && (stageRotateDeg !== 0 || stageFlipH)
                                    ? {
                                        transform: `rotate(${stageRotateDeg}deg) scaleX(${stageFlipH ? -1 : 1})`,
                                      }
                                    : undefined
                                }
                              >
                                <InteractiveBeforeAfterCanvas
                                  beforeSrc={toolActiveFile?.imageDataUrl || stageImageResult.outputDataUrl}
                                  afterSrc={
                                    activeTool.id === 'img-42-compare-slider' &&
                                    stageImageResult.extraMeta?.afterDataUrl
                                      ? String(stageImageResult.extraMeta.afterDataUrl)
                                      : stageImageResult.outputDataUrl
                                  }
                                  beforeLabel={
                                    activeTool.id === 'img-42-compare-slider' && toolFiles.length >= 2
                                      ? `IMAGE #1 (${toolFiles[0].name})`
                                      : 'BEFORE'
                                  }
                                  afterLabel={
                                    activeTool.id === 'img-42-compare-slider' && toolFiles.length >= 2
                                      ? `IMAGE #2 (${toolFiles[1].name})`
                                      : BEFORE_AFTER_COMPARE_TOOL_IDS.has(activeTool.id)
                                      ? `AFTER (${activeTool.name})`
                                      : activeTool.name
                                  }
                                  splitPercent={compareSplit}
                                  onChangeSplit={setCompareSplit}
                                  showCurtain={Boolean(
                                    BEFORE_AFTER_COMPARE_TOOL_IDS.has(activeTool.id) &&
                                      showCompareCurtain &&
                                      toolActiveFile?.imageDataUrl
                                  )}
                                  zoomScale={imageStageZoom === 200 ? 1.5 : 1}
                                />
                              </div>

                              <LiveImageHistogramDiffCard
                                beforeSrc={toolActiveFile?.imageDataUrl || null}
                                afterSrc={
                                  activeTool.id === 'img-42-compare-slider' &&
                                  stageImageResult.extraMeta?.afterDataUrl
                                    ? String(stageImageResult.extraMeta.afterDataUrl)
                                    : stageImageResult.outputDataUrl
                                }
                              />

                              {/* Interactive Click-to-Copy HEX Color Swatches for #39 Eyedropper & #40 Palette Generator */}
                              {(Array.isArray(stageImageResult.extraMeta?.swatches) ||
                                typeof stageImageResult.extraMeta?.hex === 'string') && (
                                <div className="w-full max-w-xl p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                                  <div className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-bold">
                                    Interactive Color Swatches (Click any swatch to copy HEX):
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    {(Array.isArray(stageImageResult.extraMeta?.swatches)
                                      ? (stageImageResult.extraMeta.swatches as string[])
                                      : [String(stageImageResult.extraMeta?.hex)]
                                    ).map((hexVal) => (
                                      <button
                                        key={hexVal}
                                        type="button"
                                        data-testid="hex-swatch-copy-button"
                                        onClick={() => {
                                          if (!requireAuthForAction('copy color swatches')) return;
                                          void copyTextToClipboard(hexVal);
                                          pushToast(`Copied ${hexVal} to clipboard`, 'success');
                                        }}
                                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-indigo-500 flex items-center gap-2 text-xs font-mono tactile-press"
                                      >
                                        <span
                                          className="w-4 h-4 rounded border border-slate-300 dark:border-slate-700 shrink-0"
                                          style={{ backgroundColor: hexVal }}
                                        />
                                        <span>{hexVal}</span>
                                        <Copy className="w-3 h-3 text-slate-400" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Structured JSON / Metadata / Archive Inspector for .json, .enc, .zip, .pdf outputs */}
                              {(stageImageResult.fileName.endsWith('.json') ||
                                stageImageResult.fileName.endsWith('.enc') ||
                                stageImageResult.fileName.endsWith('.zip') ||
                                stageImageResult.fileName.endsWith('.pdf') ||
                                stageImageResult.extraMeta) && (
                                <div className="w-full max-w-xl p-3 bg-slate-900 text-slate-100 rounded-lg border border-slate-800 font-mono text-xs overflow-x-auto max-h-40">
                                  <div className="text-[10px] uppercase tracking-wider text-indigo-400 mb-1">
                                    Output Payload Inspector ({stageImageResult.fileName} ·{' '}
                                    {stageImageResult.mimeType})
                                  </div>
                                  <pre className="whitespace-pre-wrap break-words text-[11px] text-slate-200">
                                    {stageImageResult.fileName.endsWith('.json')
                                      ? new TextDecoder('utf-8', { fatal: false }).decode(
                                          stageImageResult.outputBytes
                                        )
                                      : JSON.stringify(
                                          stageImageResult.extraMeta || {
                                            fileName: stageImageResult.fileName,
                                            mimeType: stageImageResult.mimeType,
                                            sizeBytes: stageImageResult.outputBytes.byteLength,
                                            summary: stageImageResult.summary,
                                          },
                                          null,
                                          2
                                        )}
                                  </pre>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="p-6 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-center space-y-2 max-w-md w-full">
                              <Shield className="w-8 h-8 text-indigo-500 mx-auto" />
                              <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 break-all">
                                {stageImageResult.fileName}
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-400">
                                {stageImageResult.summary}
                              </p>
                            </div>
                          )
                        ) : toolActiveFile &&
                          inToolViewTab === 'settings' &&
                          !LIVE_VISUAL_TOOL_IDS.has(activeTool.id) ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center p-5 bg-studio-dots border border-dashed border-slate-300/80 dark:border-slate-700/80 rounded-2xl space-y-2.5 w-full">
                            <AnimatedCircularIcon icon={ImageIcon} tone="indigo" size="md" />
                            <div className="space-y-1 max-w-md">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                                Ready to Process — {toolActiveFile.name}
                              </h3>
                              <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                                {toolActiveFile.dimensions || 'Image'} ·{' '}
                                {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB · Configure{' '}
                                {activeTool.name} settings on the right, then click Run.
                              </p>
                            </div>
                          </div>
                        ) : toolActiveFile ? (
                          toolActiveFile.canRenderAsImg && toolActiveFile.imageDataUrl ? (
                            <div
                              className={`relative my-auto max-w-full overflow-auto rounded-xl border border-slate-300 dark:border-slate-700 shadow-lg ${
                                activeTool.id === 'img-6-round-corners' ||
                                activeTool.id === 'img-20-ai-bg-remove' ||
                                activeTool.id === 'img-21-manual-bg-eraser'
                                  ? 'bg-checkerboard'
                                  : 'bg-slate-900'
                              }`}
                            >
                              <img
                                src={toolActiveFile.imageDataUrl}
                                alt={toolActiveFile.name}
                                referrerPolicy="no-referrer"
                                style={{
                                  transform: `scale(${imageStageZoom === 200 ? 1.5 : 1}) rotate(${
                                    stageRotateDeg +
                                    (activeTool.id === 'img-5-rotate-flip'
                                      ? String(toolParams.rotation || '90') === 'custom'
                                        ? Number(toolParams.customAngle) || 0
                                        : Number(toolParams.rotation) || 0
                                      : 0)
                                  }deg) scaleX(${
                                    (stageFlipH ? -1 : 1) *
                                    (activeTool.id === 'img-5-rotate-flip' && Boolean(toolParams.flipH) ? -1 : 1)
                                  }) scaleY(${
                                    activeTool.id === 'img-5-rotate-flip' && Boolean(toolParams.flipV) ? -1 : 1
                                  })`,
                                  filter:
                                    activeTool.id === 'img-48-color-correction'
                                      ? `brightness(${1 + (Number(toolParams.brightness) || 0) / 100}) contrast(${
                                          1 + (Number(toolParams.contrast) || 0) / 100
                                        }) saturate(${1 + (Number(toolParams.saturation) || 0) / 100}) hue-rotate(${
                                          Number(toolParams.hue) || 0
                                        }deg)`
                                      : activeTool.id === 'img-45-blur-tools'
                                      ? `blur(${Math.min(18, Math.round((Number(toolParams.radius) || 6) * 0.45))}px)`
                                      : activeTool.id === 'img-52-duotone-studio'
                                      ? 'grayscale(1) contrast(1.15)'
                                      : undefined,
                                  borderRadius:
                                    activeTool.id === 'img-6-round-corners'
                                      ? `${Math.min(64, Math.max(0, Number(toolParams.radius ?? 48) * 0.45))}px`
                                      : undefined,
                                  border:
                                    activeTool.id === 'img-6-round-corners' && Number(toolParams.borderWidth || 0) > 0
                                      ? `${Math.min(16, Math.round(Number(toolParams.borderWidth) * 0.5))}px solid ${String(toolParams.borderColor || '#FFFFFF')}`
                                      : undefined,
                                  transformOrigin: 'center',
                                }}
                                className="max-h-[340px] w-auto object-contain block transition-all duration-150 ease-out"
                              />
                              {activeTool.id === 'img-50-passport-photo' && (
                                <svg
                                  viewBox="0 0 100 100"
                                  preserveAspectRatio="none"
                                  aria-hidden="true"
                                  className="absolute inset-0 w-full h-full pointer-events-none"
                                >
                                  <ellipse
                                    cx="50"
                                    cy={42 + (Number(toolParams.headOffset) || 0) * 0.5}
                                    rx="22"
                                    ry="29"
                                    fill="none"
                                    stroke="rgba(56,189,248,0.85)"
                                    strokeWidth="1.2"
                                    strokeDasharray="3 2"
                                  />
                                  <line
                                    x1="12"
                                    y1={40 + (Number(toolParams.headOffset) || 0) * 0.5}
                                    x2="88"
                                    y2={40 + (Number(toolParams.headOffset) || 0) * 0.5}
                                    stroke="rgba(52,211,153,0.7)"
                                    strokeWidth="0.9"
                                    strokeDasharray="2 2"
                                  />
                                </svg>
                              )}
                            </div>
                          ) : (
                            <div className="p-6 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-center space-y-2 max-w-md w-full">
                              <Shield className="w-8 h-8 text-indigo-500 mx-auto" />
                              <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 break-all">
                                {toolActiveFile.name}
                              </div>
                              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                {toolActiveFile.dimensions} ·{' '}
                                {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB · Ready to Process
                              </div>
                            </div>
                          )
                        ) : (
                          <div
                            onClick={() => {
                              if (!isStandaloneImgTool) fileInputRef.current?.click();
                            }}
                            className={`w-full flex-1 flex flex-col items-center justify-center text-center p-4 sm:p-6 bg-studio-dots border border-dashed border-slate-300/80 dark:border-slate-700/80 rounded-2xl space-y-3 transition-all ${
                              !isStandaloneImgTool
                                ? 'cursor-pointer hover:border-indigo-500/60 hover:bg-indigo-500/[0.03]'
                                : ''
                            }`}
                          >
                            <AnimatedCircularIcon
                              icon={isStandaloneImgTool ? Sparkles : ImageIcon}
                              tone="indigo"
                              size="md"
                            />
                            <div className="space-y-1.5 max-w-md">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                                {isStandaloneImgTool
                                  ? 'Canvas Generator Ready'
                                  : 'Image Canvas Ready'}
                              </h3>
                              <p className="text-xs text-slate-600 dark:text-slate-400">
                                {isStandaloneImgTool
                                  ? `Configure parameters in the inspector and click "Run ${activeTool.name}" to generate output.`
                                  : `Upload ${
                                      isMultiFileTool ? '2 or more images' : 'an image file'
                                    } above to preview live renders and run "${activeTool.name}".`}
                              </p>
                            </div>
                            {!isStandaloneImgTool && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  fileInputRef.current?.click();
                                }}
                                className="px-4 py-2 text-xs font-semibold text-white btn-accent-indigo rounded-xl flex items-center gap-1.5 group"
                              >
                                <Upload className="w-3.5 h-3.5 icon-spring" />
                                <span>{isMultiFileTool ? 'Select Images' : 'Select Image'}</span>
                              </button>
                            )}
                            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-mono">
                              <span className="px-2.5 py-1 rounded-full glass-well text-slate-600 dark:text-slate-300">
                                1. Input
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className="px-2.5 py-1 rounded-full glass-well text-slate-600 dark:text-slate-300">
                                2. Configure
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className="px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 uppercase font-semibold">
                                3. .{activeTool.outputExt}
                              </span>
                            </div>
                          </div>
                        )}

                        {BEFORE_AFTER_COMPARE_TOOL_IDS.has(activeTool.id) &&
                          stageImageResult &&
                          showCompareCurtain &&
                          toolActiveFile?.canRenderAsImg && (
                            <div className="w-full max-w-md flex items-center gap-3">
                              <span className="text-[11px] font-mono text-slate-400">Before</span>
                              <input
                                type="range"
                                min={5}
                                max={95}
                                value={compareSplit}
                                onChange={(e) => setCompareSplit(Number(e.target.value))}
                                aria-label="Before and After comparison split slider"
                                className="flex-1 accent-indigo-600"
                              />
                              <span className="text-[11px] font-mono text-slate-400">After</span>
                            </div>
                          )}

                        {/* #48 312 LUT Filter Quick Preset Selector Strip */}
                        {activeTool.id === 'img-48-color-correction' && (
                          <div className="w-full pt-2 border-t border-slate-200 dark:border-slate-800">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                              312 Curated LUT Presets (Click any preset to load into Worker LUT Engine):
                            </div>
                            <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5">
                              {ALL_312_FILTER_PRESETS.slice(0, 36).map((preset) => (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() => {
                                    setParamsByToolId((prev) => ({
                                      ...prev,
                                      [activeTool.id]: {
                                        ...(prev[activeTool.id] || buildDefaultParams(activeTool)),
                                        presetIndex: preset.id,
                                        brightness: preset.brightness,
                                        contrast: preset.contrast,
                                        saturation: preset.saturation,
                                      },
                                    }));
                                  }}
                                  className={`px-2.5 py-1 text-[11px] font-mono rounded-full border whitespace-nowrap shrink-0 transition-all ${
                                    Number(toolParams.presetIndex) === preset.id
                                      ? 'liquid-glass-pill-indigo font-bold border-transparent'
                                      : 'glass-well text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-500'
                                  }`}
                                >
                                  #{preset.code} · {preset.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Animated Dual Circular + Gradient Linear Worker Progress */}
                    {isProcessing && (
                      <div className="mt-4">
                        <AnimatedProcessingMeter
                          progress={workerProgress}
                          label={`Running ${activeTool.engineLabel}...`}
                          accent={activeSection === 'image' ? 'indigo' : 'blue'}
                          onCancel={handleCancelProcessing}
                          isNativeApk={pwaInstall.isApk}
                        />
                      </div>
                    )}

                  </motion.div>
                  )}

                  {/* Output Result Banner with Byte Delta Badge + Batch ZIP Inspector + Quick Share + Open PDF */}
                  {inToolViewTab === 'output' &&
                    isApprovedOutput &&
                    ((activeSection === 'pdf' && toolPdfResult) ||
                      (activeSection === 'image' && toolImageResult)) && (
                    <motion.div
                      ref={outputBannerRef}
                      initial={{ opacity: 0, y: 12, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                      data-testid="output-result-banner"
                      className="order-1 p-4 sm:p-5 glass-card glass-specular bento-card-wash bento-wash-emerald border-emerald-500/35 rounded-2xl space-y-3.5"
                    >
                      {isGuest && (
                        <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-amber-800 dark:text-amber-200 font-medium flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>Guest Preview Mode — Sign in to Download, Save, Copy, or Share your generated output (your files will stay loaded).</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAuthGatePromptMessage('Sign in to download, save, copy, or share your generated output.');
                              setIsGuestAuthModalOpen(true);
                            }}
                            className="px-3 py-1 rounded-full btn-accent-blue text-white text-[11px] font-semibold shrink-0 tactile-press"
                          >
                            Sign In to Download
                          </button>
                        </div>
                      )}

                      {/* Multi-Output Individual File Cards + Download All (.ZIP) */}
                      {toolIndividualFiles.length > 0 && (
                        <div className="p-3 rounded-2xl glass-well border border-emerald-500/30 space-y-2.5" data-testid="individual-output-files-panel">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                              <Layers className="w-3.5 h-3.5" />
                              <span>
                                {toolIndividualFiles.length} Separate File{toolIndividualFiles.length === 1 ? '' : 's'} Ready
                              </span>
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {toolIndividualFiles.length > 1 && (
                                <button
                                  type="button"
                                  onClick={handleDownloadOutput}
                                  data-testid="download-all-zip-button"
                                  className="px-3 py-1 text-[11px] font-semibold btn-accent-emerald text-white rounded-full flex items-center gap-1.5 tactile-press"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>Download All (.ZIP)</span>
                                </button>
                              )}
                              {toolIndividualFiles.length > 1 && (
                                <button
                                  type="button"
                                  onClick={handleShareOutput}
                                  className="px-2.5 py-1 text-[11px] font-semibold glass-card hover:border-emerald-500 rounded-full flex items-center gap-1 tactile-press"
                                >
                                  <Share2 className="w-3 h-3 text-emerald-500" />
                                  <span>Share ZIP</span>
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                            {toolIndividualFiles.map((itemFile, fIdx) => {
                              const isImg = itemFile.mimeType.startsWith('image/');
                              const isPdf = itemFile.mimeType === 'application/pdf';
                              return (
                                <div
                                  key={`${itemFile.fileName}-${fIdx}`}
                                  className="p-2.5 rounded-xl glass-card flex items-center justify-between gap-2 border border-slate-200/70 dark:border-slate-700/70"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {isImg && itemFile.previewUrl ? (
                                      <img
                                        src={itemFile.previewUrl}
                                        alt={itemFile.fileName}
                                        onContextMenu={(e) => {
                                          if (isGuest) e.preventDefault();
                                        }}
                                        className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                      />
                                    ) : isPdf ? (
                                      <PdfPageCardThumbnail
                                        pdfBytes={itemFile.bytes}
                                        pageNumber={1}
                                        widthPx={120}
                                        alt={itemFile.fileName}
                                        className="w-11 h-14 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0 bg-white overflow-hidden"
                                      />
                                    ) : (
                                      <span className="w-10 h-10 rounded-lg bg-blue-500/12 border border-blue-500/20 text-[10px] font-mono font-bold text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                                        FILE
                                      </span>
                                    )}
                                    <div className="min-w-0">
                                      <div className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                                        {itemFile.fileName}
                                      </div>
                                      <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                        {(itemFile.sizeBytes / 1024).toFixed(1)} KB
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {(isPdf || isImg) && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isPdf) {
                                            void openFullScreenPdfModal(itemFile.fileName, itemFile.bytes);
                                          } else {
                                            const blob = new Blob([itemFile.bytes as unknown as BlobPart], {
                                              type: itemFile.mimeType,
                                            });
                                            const u = itemFile.previewUrl || URL.createObjectURL(blob);
                                            setAssetPreviewModal({
                                              title: itemFile.fileName,
                                              subtitle: `${activeTool.name} · Individual File #${fIdx + 1}`,
                                              mimeType: itemFile.mimeType,
                                              fileName: itemFile.fileName,
                                              bytes: itemFile.bytes,
                                              imageDataUrl: u,
                                            });
                                          }
                                        }}
                                        className="px-2 py-1 text-[10px] font-semibold glass-well hover:border-blue-500 rounded-lg"
                                      >
                                        Preview
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        triggerDownloadBytes(
                                          itemFile.fileName,
                                          itemFile.mimeType,
                                          itemFile.bytes
                                        )
                                      }
                                      data-testid={`individual-download-${fIdx}`}
                                      className="px-2.5 py-1 text-[10px] font-semibold btn-accent-emerald text-white rounded-lg flex items-center gap-1"
                                    >
                                      <Download className="w-2.5 h-2.5" />
                                      <span>Download</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-col gap-3 w-full min-w-0">
                        <div className="flex items-start gap-3 min-w-0 w-full">
                          <AnimatedSelfDrawCheckmark size={28} className="mt-0.5 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-emerald-100 break-words flex flex-wrap items-center gap-2">
                              {activeTool.id === 'pdf-53-auto-rename' && activeSection === 'pdf' && toolPdfResult ? (
                                <input
                                  type="text"
                                  aria-label="Edit auto-renamed PDF filename"
                                  value={outputFilenameEdit}
                                  onChange={(e) => setOutputFilenameEdit(e.target.value)}
                                  className="glass-well rounded-lg px-2 py-0.5 text-xs font-mono text-slate-900 dark:text-white border border-emerald-500/30 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                />
                              ) : (
                                <span className="break-words">
                                  {activeSection === 'pdf'
                                    ? toolPdfResult?.fileName
                                    : toolImageResult?.fileName}
                                </span>
                              )}
                              <span className="font-mono tabular-nums font-normal text-emerald-700 dark:text-emerald-300 shrink-0">
                                (
                                {(
                                  ((activeSection === 'pdf'
                                    ? toolPdfResult?.outputBytes.byteLength
                                    : toolImageResult?.outputBytes.byteLength) || 0) / 1024
                                ).toFixed(1)}{' '}
                                KB)
                              </span>
                              {toolActiveFile && toolActiveFile.sizeBytes > 0 && (
                                <span className="px-2 py-0.5 text-[10px] font-mono rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                                  Input {(toolActiveFile.sizeBytes / 1024).toFixed(1)} KB → Output{' '}
                                  {(
                                    ((activeSection === 'pdf'
                                      ? toolPdfResult?.outputBytes.byteLength
                                      : toolImageResult?.outputBytes.byteLength) || 0) / 1024
                                  ).toFixed(1)}{' '}
                                  KB (
                                  {(
                                    ((((activeSection === 'pdf'
                                      ? toolPdfResult?.outputBytes.byteLength
                                      : toolImageResult?.outputBytes.byteLength) || 0) -
                                      toolActiveFile.sizeBytes) /
                                      toolActiveFile.sizeBytes) *
                                    100
                                  ).toFixed(1)}
                                  %)
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-emerald-200/80 mt-0.5 break-words">
                              {activeSection === 'pdf'
                                ? toolPdfResult?.summary
                                : toolImageResult?.summary}
                            </p>
                          </div>
                          {LIVE_VISUAL_TOOL_IDS.has(activeTool.id) &&
                            !(MULTI_OUTPUT_TOOL_IDS.has(activeTool.id) && toolIndividualFiles.length > 0) &&
                            (activeSection === 'pdf' &&
                            toolPdfResult?.mimeType === 'application/pdf' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void openFullScreenPdfModal(
                                    toolPdfResult.fileName,
                                    toolPdfResult.outputBytes,
                                    toolPdfResult.visualMeta
                                  )
                                }
                                title="Preview processed PDF output"
                                aria-label="Preview processed PDF output"
                                className="shrink-0 rounded-xl overflow-hidden border border-emerald-500/35 bg-white shadow-sm hover:border-emerald-400 transition-colors"
                              >
                                <PdfPageCardThumbnail
                                  pdfBytes={toolPdfResult.outputBytes}
                                  pageNumber={1}
                                  widthPx={120}
                                  alt={toolPdfResult.fileName}
                                  className="w-12 h-16 object-contain"
                                />
                              </button>
                            ) : activeSection === 'image' &&
                              toolImageResult &&
                              isRenderableImageUrl(toolImageResult.outputDataUrl) ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setAssetPreviewModal({
                                    title: toolImageResult.fileName,
                                    subtitle: `${activeTool.name} · Processed Output`,
                                    mimeType: toolImageResult.mimeType,
                                    fileName: toolImageResult.fileName,
                                    bytes: toolImageResult.outputBytes,
                                    imageDataUrl: toolImageResult.outputDataUrl,
                                  })
                                }
                                title="Preview processed image output"
                                aria-label="Preview processed image output"
                                className="shrink-0 rounded-xl overflow-hidden border border-emerald-500/35 bg-checkerboard shadow-sm hover:border-emerald-400 transition-colors"
                              >
                                <img
                                  src={toolImageResult.outputDataUrl}
                                  alt={toolImageResult.fileName}
                                  onContextMenu={(e) => {
                                    if (isGuest) e.preventDefault();
                                  }}
                                  className="w-14 h-14 object-cover block"
                                />
                              </button>
                            ) : null)}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 w-full pt-1">
                          <button
                            type="button"
                            onClick={handleDownloadOutput}
                            className="px-4 py-2 text-xs font-semibold text-white btn-accent-emerald rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press group"
                          >
                            <Download className="w-3.5 h-3.5 icon-spring" />
                            <span>Download Output</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCopiedActionBadge('share');
                              setTimeout(() => setCopiedActionBadge((cur) => (cur === 'share' ? null : cur)), 1200);
                              handleShareOutput();
                            }}
                            data-testid="quick-share-output-button"
                            className={`px-3 py-2 text-xs font-semibold rounded-full flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 tactile-press group ${
                              copiedActionBadge === 'share'
                                ? 'liquid-glass-pill-emerald liquid-bubble-pop font-bold'
                                : 'text-slate-800 dark:text-slate-100 glass-well hover:border-emerald-500'
                            }`}
                          >
                            <Share2 className="w-3.5 h-3.5 text-emerald-500 icon-spring" />
                            <span>{copiedActionBadge === 'share' ? 'Sharing...' : 'Share'}</span>
                          </button>
                          {activeSection === 'pdf' &&
                            toolPdfResult?.mimeType === 'application/pdf' && (
                              <button
                                type="button"
                                onClick={() =>
                                  openFullScreenPdfModal(
                                    toolPdfResult.fileName,
                                    toolPdfResult.outputBytes,
                                    toolPdfResult.visualMeta
                                  )
                                }
                                className="px-3 py-2 text-xs font-semibold text-white btn-accent-blue rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press group"
                              >
                                <Maximize2 className="w-3.5 h-3.5 icon-spring" />
                                <span>Open PDF</span>
                              </button>
                            )}
                          {activeSection === 'image' &&
                            toolImageResult?.mimeType.startsWith('image/') && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!requireAuthForAction('copy processed images')) return;
                                  try {
                                    const pngBlob = await (async (): Promise<Blob> => {
                                      if (toolImageResult.mimeType === 'image/png') {
                                        return new Blob(
                                          [toolImageResult.outputBytes as unknown as BlobPart],
                                          { type: 'image/png' }
                                        );
                                      }
                                      const srcBlob = new Blob(
                                        [toolImageResult.outputBytes as unknown as BlobPart],
                                        { type: toolImageResult.mimeType }
                                      );
                                      const tempUrl = URL.createObjectURL(srcBlob);
                                      try {
                                        const loadedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
                                          const imgEl = new Image();
                                          imgEl.onload = () => resolve(imgEl);
                                          imgEl.onerror = () => reject(new Error('Image decode failed'));
                                          imgEl.src = tempUrl;
                                        });
                                        const w = Math.max(1, loadedImg.naturalWidth || loadedImg.width || 512);
                                        const h = Math.max(1, loadedImg.naturalHeight || loadedImg.height || 512);
                                        const cvs = document.createElement('canvas');
                                        cvs.width = w;
                                        cvs.height = h;
                                        const c2d = cvs.getContext('2d');
                                        if (!c2d) throw new Error('Canvas 2D context unavailable');
                                        c2d.drawImage(loadedImg, 0, 0, w, h);
                                        const converted = await new Promise<Blob | null>((res) =>
                                          cvs.toBlob(res, 'image/png')
                                        );
                                        if (!converted) throw new Error('PNG conversion failed');
                                        return converted;
                                      } finally {
                                        URL.revokeObjectURL(tempUrl);
                                      }
                                    })();
                                    if (
                                      navigator.clipboard &&
                                      typeof ClipboardItem !== 'undefined'
                                    ) {
                                      await navigator.clipboard.write([
                                        new ClipboardItem({ 'image/png': pngBlob }),
                                      ]);
                                      setCopiedActionBadge('copy-img');
                                      setTimeout(() => setCopiedActionBadge((cur) => (cur === 'copy-img' ? null : cur)), 1600);
                                      pushToast('Copied image to clipboard', 'success');
                                    } else {
                                      await navigator.clipboard.writeText(
                                        toolImageResult.outputDataUrl
                                      );
                                      setCopiedActionBadge('copy-img');
                                      setTimeout(() => setCopiedActionBadge((cur) => (cur === 'copy-img' ? null : cur)), 1600);
                                      pushToast('Copied image data URL to clipboard', 'success');
                                    }
                                  } catch {
                                    pushToast('Clipboard copy not supported in this context', 'info');
                                  }
                                }}
                                className={`px-3 py-2 text-xs font-semibold rounded-full flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 tactile-press group ${
                                  copiedActionBadge === 'copy-img'
                                    ? 'liquid-glass-pill-emerald liquid-bubble-pop font-bold'
                                    : 'text-slate-800 dark:text-slate-100 glass-well hover:border-indigo-500'
                                }`}
                              >
                                {copiedActionBadge === 'copy-img' ? (
                                  <Check className="w-3.5 h-3.5 icon-spring" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 icon-spring" />
                                )}
                                <span>{copiedActionBadge === 'copy-img' ? 'Copied' : 'Copy Image'}</span>
                              </button>
                            )}
                          {activeTool.id === 'img-37-qr-generator' && activeSection === 'image' && toolImageResult && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!requireAuthForAction('download SVG QR vector')) return;
                                try {
                                  const svgStr = await QRCode.toString(
                                    String(toolParams.qrContent || 'https://fileworks.app'),
                                    {
                                      type: 'svg',
                                      margin: 2,
                                      color: {
                                        dark: String(toolParams.fgColor || '#0F172A'),
                                        light: String(toolParams.bgColor || '#FFFFFF'),
                                      },
                                    }
                                  );
                                  triggerDownloadBytes(
                                    toolImageResult.fileName.replace(/\.png$/i, '.svg'),
                                    'image/svg+xml',
                                    new TextEncoder().encode(svgStr)
                                  );
                                } catch {
                                  pushToast('Failed to export SVG QR code', 'warning');
                                }
                              }}
                              className="px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 glass-well hover:border-indigo-500 rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press"
                            >
                              <Download className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Download .SVG</span>
                            </button>
                          )}
                          {((activeSection === 'pdf' &&
                            toolPdfResult?.mimeType === 'application/pdf') ||
                            (activeSection === 'image' &&
                              toolImageResult?.mimeType.startsWith('image/'))) && (
                            <button
                              type="button"
                              onClick={handleUseOutputInCurrentTool}
                              className="px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 glass-well hover:border-blue-500 rounded-full flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 tactile-press group"
                            >
                              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 icon-spring" />
                              <span>Use Output as Input</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSwitchStepTab('settings')}
                            data-testid="output-back-to-settings-button"
                            className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 glass-well hover:border-blue-500 rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 tactile-press"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Edit Settings</span>
                          </button>
                        </div>
                      </div>

                      {/* Scanned / Image-Only PDF Alert with 1-Tap #47 OCR Switch */}
                      {activeSection === 'pdf' &&
                        toolPdfResult?.looksLikeScannedPdf &&
                        activeTool.id !== 'pdf-47-ocr' && (
                          <div
                            role="status"
                            data-testid="scanned-pdf-ocr-banner"
                            className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-amber-900 dark:text-amber-200 font-medium">
                              This PDF looks scanned / image-only (little selectable text detected). Run OCR to extract searchable text?
                            </span>
                            {toolActiveFile && (
                              <button
                                type="button"
                                onClick={() => {
                                  const ocrTool = PDF_TOOLS.find((t) => t.id === 'pdf-47-ocr');
                                  if (ocrTool) {
                                    void loadWorkspaceItemIntoTool(ocrTool, {
                                      ...toolActiveFile,
                                      id: `ocr-${Date.now()}`,
                                    });
                                  }
                                }}
                                className="px-3 py-1 rounded-full btn-accent-blue text-white text-[11px] font-semibold whitespace-nowrap shrink-0 tactile-press"
                              >
                                Open in #47 OCR
                              </button>
                            )}
                          </div>
                        )}

                      {/* Batch ZIP File Inspector Table with Individual Entry Preview & Download */}
                      {toolZipEntries.length > 0 && (
                        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 font-semibold">
                            <span className="flex items-center gap-1.5">
                              <Archive className="w-3.5 h-3.5 text-emerald-500" />
                              <span>
                                ZIP Archive Inspector ({toolZipEntries.length} packaged files)
                              </span>
                            </span>
                            <span>
                              Total Uncompressed:{' '}
                              {(
                                toolZipEntries.reduce((acc, e) => acc + e.sizeBytes, 0) / 1024
                              ).toFixed(1)}{' '}
                              KB
                            </span>
                          </div>
                          <div className="max-h-40 overflow-y-auto glass-well rounded-2xl divide-y divide-slate-200/60 dark:divide-slate-800/60 text-xs font-mono">
                            {toolZipEntries.map((entry) => {
                              const lower = entry.name.toLowerCase();
                              const isPdfEntry = lower.endsWith('.pdf');
                              const isImgEntry = /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(lower);
                              const ext = lower.split('.').pop() || 'png';
                              const entryMime = isPdfEntry
                                ? 'application/pdf'
                                : isImgEntry
                                ? ext === 'jpg' || ext === 'jpeg'
                                  ? 'image/jpeg'
                                  : ext === 'svg'
                                  ? 'image/svg+xml'
                                  : `image/${ext}`
                                : 'application/octet-stream';
                              return (
                                <div
                                  key={entry.name}
                                  className="px-3.5 py-2 flex items-center justify-between gap-2 text-slate-700 dark:text-slate-200"
                                >
                                  <span className="truncate">{entry.name}</span>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[11px] text-slate-400 tabular-nums">
                                      {(entry.sizeBytes / 1024).toFixed(1)} KB
                                    </span>
                                    {(isPdfEntry || isImgEntry) && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isPdfEntry) {
                                            openFullScreenPdfModal(entry.name, entry.bytes);
                                          } else {
                                            const blob = new Blob(
                                              [entry.bytes as unknown as BlobPart],
                                              { type: entryMime }
                                            );
                                            const url = URL.createObjectURL(blob);
                                            setAssetPreviewModal({
                                              title: entry.name,
                                              subtitle: `Extracted from ${
                                                activeSection === 'pdf'
                                                  ? toolPdfResult?.fileName
                                                  : toolImageResult?.fileName
                                              }`,
                                              mimeType: entryMime,
                                              fileName: entry.name,
                                              bytes: entry.bytes,
                                              imageDataUrl: url,
                                            });
                                          }
                                        }}
                                        className="px-2.5 py-1 text-[10px] font-sans font-semibold glass-card hover:border-blue-500 rounded-lg"
                                      >
                                        Preview
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        triggerDownloadBytes(entry.name, entryMime, entry.bytes)
                                      }
                                      className="px-2.5 py-1 text-[10px] font-sans font-semibold btn-accent-emerald text-white rounded-lg"
                                    >
                                      Download
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Section 4 Upgrade 2: Tool-to-Tool Chaining ("Continue in Another Tool") */}
                      {((activeSection === 'pdf' && toolPdfResult?.mimeType === 'application/pdf') ||
                        activeSection === 'image') && (
                        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 dark:text-emerald-100 flex items-center gap-1.5">
                              <Zap className="w-3.5 h-3.5 text-amber-500" />
                              <span>Continue in Another Tool:</span>
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label="Choose destination tool for output handoff"
                                value={handoffTargetToolId}
                                onChange={(e) => setHandoffTargetToolId(e.target.value)}
                                className="glass-well rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 max-w-[230px] focus:outline-none"
                              >
                                <option value="current">Use Output in Current Tool</option>
                                {(activeSection === 'pdf' ? PDF_TOOLS : IMAGE_TOOLS)
                                  .filter((t) => t.id !== activeTool.id && t.number !== 57)
                                  .map((t) => (
                                    <option key={t.id} value={t.id}>
                                      #{t.number} {t.name}
                                    </option>
                                  ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleSendOutputToTool()}
                                data-testid="handoff-send-output-button"
                                className="px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 glass-well hover:border-blue-500 rounded-xl flex items-center gap-1.5 whitespace-nowrap shrink-0 group tactile-press"
                              >
                                <Send className="w-3 h-3 icon-slide-x" />
                                <span>Send Output</span>
                              </button>
                            </div>
                          </div>

                          {/* 1-Tap Curated Next-Step Chaining Pills */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
                              Continue with Output:
                            </span>
                            {(activeSection === 'pdf'
                              ? [
                                  { id: 'pdf-46-compress', label: 'Compress' },
                                  { id: 'pdf-31-encrypt', label: 'Protect' },
                                  { id: 'pdf-34-add-watermark', label: 'Watermark' },
                                  { id: 'pdf-2-split', label: 'Split' },
                                  { id: 'pdf-16-to-image', label: 'PDF to PNG' },
                                ]
                              : [
                                  { id: 'img-1-single-resize', label: 'Resize' },
                                  { id: 'img-7-resize-bytes', label: 'Compress KB' },
                                  { id: 'img-11-to-webp', label: 'Convert Format' },
                                  { id: 'img-18-to-pdf', label: 'Image to PDF' },
                                  { id: 'img-32-watermark', label: 'Watermark' },
                                ]
                            )
                              .filter((item) => item.id !== activeTool.id)
                              .map((item, idx) => (
                                <motion.button
                                  key={item.id}
                                  initial={{ opacity: 0, y: 6, scale: 0.94 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  transition={{
                                    delay: idx * 0.04,
                                    type: 'spring',
                                    stiffness: 440,
                                    damping: 28,
                                  }}
                                  type="button"
                                  onClick={() => {
                                    triggerNativeHaptic('tap');
                                    handleSendOutputToTool(item.id);
                                  }}
                                  data-testid={`quick-chain-${item.id}`}
                                  className="px-2.5 py-1 rounded-full glass-well glass-card-hover hover:border-blue-500/70 hover:text-blue-700 dark:hover:text-blue-300 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 transition-all tactile-press group"
                                >
                                  <span>{item.label}</span>
                                  <ArrowUpRight className="w-3 h-3 icon-arrow-diag" />
                                </motion.button>
                              ))}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}
                </div>
              </div>
              </StudioErrorBoundary>
            )}
          </div>
        )}
        </div>
      </main>

      {/* Global Cmd+K Command Palette & Quick Studio Actions */}
      <Suspense fallback={null}>
        <CommandSearchModal
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          onSelectTool={handleSelectTool}
          pinnedToolIds={pinnedToolIds}
          recentToolIds={recentToolIds}
          onTogglePinTool={togglePinTool}
          quickActions={commandPaletteActions}
        />
      </Suspense>

      {/* Keyboard Shortcuts Cheat-Sheet Modal */}
      <AnimatePresence>
        {isShortcutsOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.preventDefault()}
            onClick={() => setIsShortcutsOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 scroll-lock-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard Shortcuts Cheat-Sheet"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 14 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              onWheel={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md glass-card rounded-2xl shadow-2xl overflow-hidden overscroll-contain"
            >
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <AnimatedCircularIcon icon={Keyboard} tone="blue" size="sm" />
                  <span className="text-sm font-bold text-slate-900 dark:text-white font-display">
                    Keyboard Shortcuts
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsShortcutsOpen(false)}
                  aria-label="Close shortcuts"
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl glass-well group"
                >
                  <X className="w-4 h-4 icon-spring" />
                </button>
              </div>
              <div className="p-4 space-y-2 text-xs">
                {[
                  { keys: 'Cmd / Ctrl + K', desc: `Open Global Command Search (${TOTAL_TOOLS_COUNT} Tools)` },
                  { keys: 'Alt + 1 / 2 / 3', desc: 'Jump to PDF / Image / Calc & Converter Studio' },
                  { keys: 'Alt + 4 / 5', desc: 'Jump to Pipelines (#57) / History & Logs (#60)' },
                  { keys: '?', desc: 'Toggle Keyboard Shortcuts Cheat-Sheet' },
                  { keys: 'Esc', desc: 'Close active modal, Settings, PDF viewer, or drawer' },
                ].map((sc) => (
                  <div
                    key={sc.keys}
                    className="flex items-center justify-between gap-3 py-2 border-b border-slate-200/60 dark:border-slate-800/70 last:border-b-0"
                  >
                    <span className="text-slate-600 dark:text-slate-300">{sc.desc}</span>
                    <kbd className="px-2.5 py-1 glass-well rounded-lg font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                      {sc.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Primary Target #8: Non-Blocking Liquid Glass Name-Pill Toast Stack (Safely cleared from top User Menu & mobile bottom dock) */}
      <div
        aria-live="polite"
        className="fixed bottom-[calc(4.9rem+var(--safe-bottom))] md:bottom-[calc(1.25rem+var(--safe-bottom))] left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 max-w-md w-[calc(100vw-1.5rem)] pointer-events-none"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.92 }}
              transition={{ type: 'spring', stiffness: 440, damping: 30, mass: 0.8 }}
              className={`px-3.5 py-2 rounded-full shadow-2xl text-xs font-semibold pointer-events-auto flex items-center justify-between gap-2.5 max-w-full ${
                t.tone === 'success'
                  ? 'liquid-glass-pill-emerald'
                  : t.tone === 'warning'
                  ? 'liquid-glass-pill-amber'
                  : 'liquid-glass-pill-blue'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {t.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 icon-spring" />
                ) : t.tone === 'warning' ? (
                  <ShieldAlert className="w-4 h-4 shrink-0 icon-spring" />
                ) : (
                  <Sparkles className="w-4 h-4 shrink-0 icon-spring" />
                )}
                <span className="leading-snug">{t.message}</span>
              </span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                aria-label="Dismiss notification"
                className="p-0.5 rounded-full opacity-75 hover:opacity-100 shrink-0 transition-opacity"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* In-App Full-Screen PDF Viewer Modal */}
      <AnimatePresence>
        {pdfViewerModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex flex-col bg-slate-100/98 dark:bg-slate-950/95 text-slate-900 dark:text-slate-100"
            role="dialog"
            aria-modal="true"
            aria-label="In-App Full-Screen PDF Viewer"
          >
            {/* Modal Top Control Bar */}
            <motion.div
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
              style={{ paddingTop: 'calc(0.625rem + var(--safe-top))' }}
              className="px-3.5 sm:px-5 pb-2.5 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200/85 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AnimatedCircularIcon icon={FileText} tone="blue" size="sm" />
                <div className="min-w-0">
                  <div className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                    {pdfViewerModal.fileName}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {pdfViewerModal.pages.length} Page(s) ·{' '}
                    {(pdfViewerModal.sizeBytes / 1024).toFixed(1)} KB
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/70 rounded-full text-xs">
                  {(
                    [
                      { id: 'native' as const, label: 'Canvas PDF Render' },
                      { id: 'sheets' as const, label: 'Visual Inspector Sheets' },
                    ] as const
                  ).map((mTab) => {
                    const isModalTabActive = pdfModalTab === mTab.id;
                    return (
                      <button
                        key={mTab.id}
                        type="button"
                        onClick={() => setPdfModalTab(mTab.id)}
                        className={`relative isolate px-3 py-1 rounded-full font-semibold transition-colors z-10 ${
                          isModalTabActive
                            ? 'text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {isModalTabActive && (
                          <motion.span
                            layoutId="pdf-modal-tab-pill"
                            transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                            className="absolute inset-0 rounded-full bg-blue-600/90 border border-blue-400/50 shadow-sm -z-10 pointer-events-none"
                          />
                        )}
                        {mTab.label}
                      </button>
                    );
                  })}
                </div>

                {pdfModalTab === 'sheets' && (
                  <>
                    <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/70 rounded-full px-2 py-1 text-xs font-mono text-slate-700 dark:text-slate-200">
                      <button
                        type="button"
                        onClick={() =>
                          setPdfModalZoom((z) => {
                            const cur = z === 0 ? 100 : z;
                            return Math.max(50, cur - 25);
                          })
                        }
                        aria-label="Zoom out"
                        className="p-1 hover:text-slate-950 dark:hover:text-white text-slate-600 dark:text-slate-300 group"
                      >
                        <ZoomOut className="w-3.5 h-3.5 icon-spring" />
                      </button>
                      <span className="px-1.5 tabular-nums min-w-[3rem] text-center">
                        {pdfModalZoom === 0 ? 'Fit' : `${pdfModalZoom}%`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPdfModalZoom((z) => {
                            const cur = z === 0 ? 100 : z;
                            return Math.min(200, cur + 25);
                          })
                        }
                        aria-label="Zoom in"
                        className="p-1 hover:text-slate-950 dark:hover:text-white text-slate-600 dark:text-slate-300 group"
                      >
                        <ZoomIn className="w-3.5 h-3.5 icon-spring" />
                      </button>
                      <div className="hidden sm:flex items-center gap-0.5 pl-1.5 ml-1 border-l border-slate-300 dark:border-slate-700">
                        {[
                          { label: 'Fit', z: 0 },
                          { label: '100%', z: 100 },
                          { label: '150%', z: 150 },
                          { label: '200%', z: 200 },
                        ].map((zp) => {
                          const isZoomActive = pdfModalZoom === zp.z;
                          return (
                            <button
                              key={zp.label}
                              type="button"
                              onClick={() => setPdfModalZoom(zp.z)}
                              className={`relative isolate px-2 py-0.5 rounded-full text-[10px] transition-colors z-10 ${
                                isZoomActive
                                  ? 'text-white font-bold'
                                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                              }`}
                            >
                              {isZoomActive && (
                                <motion.span
                                  layoutId="pdf-modal-zoom-pill"
                                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                                  className="absolute inset-0 rounded-full bg-blue-600/85 border border-blue-400/50 -z-10 pointer-events-none"
                                />
                              )}
                              {zp.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Page Jump Input */}
                    <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/70 rounded-xl px-2.5 py-1 text-xs font-mono text-slate-700 dark:text-slate-200">
                      <span className="text-slate-500 dark:text-slate-400">Page</span>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, pdfViewerModal.pages.length)}
                        value={pdfJumpPageInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPdfJumpPageInput(val);
                          const pageNum = Math.max(
                            1,
                            Math.min(pdfViewerModal.pages.length, Number(val) || 1)
                          );
                          const el = document.getElementById(`pdf-modal-page-${pageNum}`);
                          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="w-11 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-1 py-0.5 text-center text-slate-900 dark:text-white"
                      />
                      <span className="text-slate-500 dark:text-slate-400">/{pdfViewerModal.pages.length}</span>
                    </div>
                  </>
                )}

                {pdfViewerModal.blobUrl && (
                  <a
                    href={pdfViewerModal.blobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (!requireAuthForAction('open PDF files in a new browser tab')) {
                        e.preventDefault();
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center gap-1.5 group"
                  >
                    <ExternalLink className="w-3.5 h-3.5 icon-spring" />
                    <span className="hidden sm:inline">Open Tab</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() =>
                    triggerDownloadBytes(
                      pdfViewerModal.fileName,
                      'application/pdf',
                      pdfViewerModal.bytes
                    )
                  }
                  className="px-3.5 py-1.5 text-xs font-semibold btn-accent-emerald text-white rounded-xl flex items-center gap-1.5 group"
                >
                  <Download className="w-3.5 h-3.5 icon-spring" />
                  <span>Download PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPdfViewerModal(null)}
                  aria-label="Close PDF viewer"
                  className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/70 rounded-xl group"
                >
                  <X className="w-4 h-4 icon-spring" />
                </button>
              </div>
            </motion.div>

            {/* Modal Viewport */}
            <div className="flex-1 overflow-auto p-3 sm:p-6 flex flex-col items-center gap-4 bg-studio-dots">
              {pdfModalTab === 'native' ? (
                <div className="w-full max-w-5xl">
                  <PdfjsCanvasViewer
                    pdfBytes={pdfViewerModal.bytes}
                    fileName={pdfViewerModal.fileName}
                    isGuestMode={isGuest}
                    onRequireLogin={requireAuthForAction}
                    initialPassword={
                      unlockedPdfPasswordByFp[computePdfFingerprint(pdfViewerModal.bytes)]
                    }
                    onPasswordUnlocked={(pw) => {
                      const fp = computePdfFingerprint(pdfViewerModal.bytes);
                      setUnlockedPdfPasswordByFp((prev) =>
                        prev[fp] === pw ? prev : { ...prev, [fp]: pw }
                      );
                    }}
                    onNumPagesLoaded={(count) => {
                      setPdfViewerModal((cur) => {
                        if (!cur || cur.pages.length === count) return cur;
                        return {
                          ...cur,
                          pages: Array.from({ length: count }, (_, i) => ({
                            pageNumber: i + 1,
                            width: cur.pages[i]?.width ?? 595,
                            height: cur.pages[i]?.height ?? 842,
                            rotationDeg: cur.pages[i]?.rotationDeg ?? 0,
                            text: cur.pages[i]?.text ?? '',
                          })),
                        };
                      });
                    }}
                    visualMeta={pdfViewerModal.visualMeta}
                    stageBadge={stagePdfResult ? 'output' : 'source'}
                    extractedText={pdfViewerModal.pages
                      .map((p, idx) => (p.text ? `--- Page ${idx + 1} ---\n${p.text}` : ''))
                      .filter(Boolean)
                      .join('\n\n')}
                    showExtractedTextOption={pdfViewerModal.pages.some((p) => Boolean(p.text))}
                    showThumbnailStrip={pdfViewerModal.pages.length > 1}
                    fullHeight={true}
                    onCopyText={(txt) => {
                      if (!requireAuthForAction('copy extracted document text')) return;
                      void copyTextToClipboard(txt);
                      pushToast('Copied extracted text to clipboard', 'success');
                    }}
                  />
                </div>
              ) : (
                <div className="w-full max-w-5xl">
                  <PdfjsVisualSheetsViewer
                    pdfBytes={pdfViewerModal.bytes}
                    visualMeta={pdfViewerModal.visualMeta}
                    zoomPercent={pdfModalZoom === 0 ? 'fit' : pdfModalZoom}
                    initialPassword={
                      unlockedPdfPasswordByFp[computePdfFingerprint(pdfViewerModal.bytes)]
                    }
                    onPasswordUnlocked={(pw) => {
                      const fp = computePdfFingerprint(pdfViewerModal.bytes);
                      setUnlockedPdfPasswordByFp((prev) =>
                        prev[fp] === pw ? prev : { ...prev, [fp]: pw }
                      );
                    }}
                    onNumPagesLoaded={(count) => {
                      setPdfViewerModal((cur) => {
                        if (!cur || cur.pages.length === count) return cur;
                        return {
                          ...cur,
                          pages: Array.from({ length: count }, (_, i) => ({
                            pageNumber: i + 1,
                            width: cur.pages[i]?.width ?? 595,
                            height: cur.pages[i]?.height ?? 842,
                            rotationDeg: cur.pages[i]?.rotationDeg ?? 0,
                            text: cur.pages[i]?.text ?? '',
                          })),
                        };
                      });
                    }}
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Non-PDF Asset Preview Modal (Images, Text, CSV, XML, SVG, ZIP) */}
      <AnimatePresence>
        {assetPreviewModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.preventDefault()}
            onClick={() => setAssetPreviewModal(null)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/78 scroll-lock-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Output Asset Preview"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 14 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              onWheel={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[88dvh] glass-card rounded-2xl shadow-2xl flex flex-col overflow-hidden overscroll-contain"
            >
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-white truncate">
                    {assetPreviewModal.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {assetPreviewModal.subtitle}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!requireAuthForAction('download or export files')) return;
                      let dlBytes = assetPreviewModal.bytes;
                      if (dlBytes.byteLength === 0 && assetPreviewModal.imageDataUrl) {
                        try {
                          const resp = await fetch(assetPreviewModal.imageDataUrl);
                          if (resp.ok) dlBytes = new Uint8Array(await resp.arrayBuffer());
                        } catch {
                          // fallback below
                        }
                      }
                      if (dlBytes.byteLength === 0 && assetPreviewModal.previewText) {
                        dlBytes = new TextEncoder().encode(assetPreviewModal.previewText);
                      }
                      if (dlBytes.byteLength === 0) {
                        pushToast('Original file (>2 MB) was evicted after reload to save storage. Please re-upload it directly.', 'warning');
                        return;
                      }
                      triggerDownloadBytes(
                        assetPreviewModal.fileName,
                        assetPreviewModal.mimeType,
                        dlBytes
                      );
                    }}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white btn-accent-emerald rounded-xl flex items-center gap-1.5 group"
                  >
                    <Download className="w-3.5 h-3.5 icon-spring" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssetPreviewModal(null)}
                    aria-label="Close preview modal"
                    className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl glass-well group"
                  >
                    <X className="w-4 h-4 icon-spring" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-5 flex items-center justify-center bg-studio-dots">
                {assetPreviewModal.imageDataUrl &&
                assetPreviewModal.mimeType.startsWith('image/') &&
                assetPreviewModal.mimeType !== 'image/tiff' ? (
                  <img
                    src={assetPreviewModal.imageDataUrl}
                    alt={assetPreviewModal.fileName}
                    {...getGuestProtectedImageProps(isGuest, requireAuthForAction, 'save preview images')}
                    className="max-h-[65vh] w-auto object-contain rounded-xl border border-slate-200 dark:border-slate-800 shadow-lg"
                  />
                ) : assetPreviewModal.previewText ? (
                  <pre
                    onCopy={(e) => {
                      if (isGuest) {
                        e.preventDefault();
                        requireAuthForAction('copy preview results');
                      }
                    }}
                    onCut={(e) => {
                      if (isGuest) {
                        e.preventDefault();
                        requireAuthForAction('copy preview results');
                      }
                    }}
                    onContextMenu={(e) => {
                      if (isGuest) {
                        e.preventDefault();
                        requireAuthForAction('copy preview results');
                      }
                    }}
                    className={`w-full p-4 glass-well rounded-xl text-xs font-mono whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200 ${isGuest ? 'select-none' : ''}`}
                  >
                    {assetPreviewModal.previewText}
                  </pre>
                ) : (
                  <div className="text-center space-y-2.5 p-4 sm:p-5 flex flex-col items-center">
                    <AnimatedCircularIcon icon={Shield} tone="indigo" size="md" />
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                      {assetPreviewModal.fileName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Binary Archive / Container ({(assetPreviewModal.bytes.byteLength / 1024).toFixed(1)} KB). Click Download to save.
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slide-Over Settings & Profile Drawer (Mobile Bottom Sheet / Tablet-Desktop Slide-Over) */}
      <SettingsDrawer
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        isDark={isDark}
        onToggleTheme={handleCycleThemeMode}
        themeMode={themeMode}
        onChangeThemeMode={handleChangeThemeMode}
        completionAlertsEnabled={completionAlertsEnabled}
        onToggleCompletionAlerts={handleToggleCompletionAlerts}
        isGuest={isGuest}
        user={user}
        pinnedCount={pinnedToolIds.length}
        recentCount={recentToolIds.length}
        presetsCount={workspaceCacheStats.presetsCount}
        outputsCount={completedOutputs.length}
        tempBlobsCount={workspaceCacheStats.tempBlobsCount}
        estimatedCacheBytes={workspaceCacheStats.estimatedCacheBytes}
        historyCount={workspaceCacheStats.historyCount}
        totalToolsCount={TOTAL_TOOLS_COUNT}
        platformMode={pwaInstall.platformMode}
        canInstallPwa={pwaInstall.canPromptNativeInstall}
        isIos={pwaInstall.isIos}
        onTriggerPwaInstall={handleTriggerPwaInstall}
        onDownloadApk={() => handleDownloadApk(false)}
        apkChecking={apkChecking}
        pinnedPreviewTools={pinnedToolIds
          .map((id) => [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS].find((t) => t.id === id))
          .filter((t): t is StudioTool => Boolean(t))
          .map((t) => ({ id: t.id, number: t.number, name: t.name, studio: t.studio }))}
        recentPreviewTools={recentToolIds
          .map((id) => [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS].find((t) => t.id === id))
          .filter((t): t is StudioTool => Boolean(t))
          .map((t) => ({ id: t.id, number: t.number, name: t.name, studio: t.studio }))}
        onJumpToTool={(toolId) => {
          const found = [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS].find((t) => t.id === toolId);
          if (found) handleSelectTool(found);
        }}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenSignIn={() => {
          setAuthGatePromptMessage(null);
          setIsGuestAuthModalOpen(true);
        }}
        onClearWorkspace={handleCleanTemporaryWorkspaceCache}
        onSignOut={handleSignOut}
      />

      {/* Anchored Mobile Spring Bottom-Sheet Parameter & Quick Run Drawer (< 768px Mobile only; Tablet >= 768px uses side-by-side Split-Pane) */}
      <AnimatePresence>
        {isMobileInspectorSheetOpen && (
          <div
            className="fixed inset-0 z-50 md:hidden flex flex-col justify-end"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Quick Parameter Sheet"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onWheel={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.preventDefault()}
              className="fixed inset-0 bg-slate-950/70 scroll-lock-backdrop"
              onClick={() => setIsMobileInspectorSheetOpen(false)}
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 36 }}
              onWheel={(e) => e.stopPropagation()}
              data-testid="mobile-inspector-bottom-sheet"
              className="relative z-10 max-h-[82dvh] rounded-t-2xl glass-panel glass-specular border-t flex flex-col shadow-2xl overflow-hidden overscroll-contain"
            >
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
              </div>
              <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    #{activeTool.number} {activeTool.name} — Parameters
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    Quick Native Sheet · Output .{activeTool.outputExt.toUpperCase()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileInspectorSheetOpen(false)}
                  aria-label="Close mobile parameter sheet"
                  className="p-1.5 glass-well rounded-full text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 independent-scroll p-4 space-y-3.5">
                {activeTool.params.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Zero extra parameters needed — ready to execute on your uploaded file.
                  </p>
                ) : (
                  activeTool.params
                    .filter((param) => shouldShowToolParam(activeTool.id, param.key, toolParams))
                    .map((param) => {
                    const val = toolParams[param.key] ?? param.defaultValue;
                    const sheetId = `sheet-param-${activeTool.id}-${param.key}`;
                    return (
                      <div key={param.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor={sheetId} className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {param.label}
                          </label>
                          {param.type === 'range' && (
                            <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                              {val}
                              {param.unit || ''}
                            </span>
                          )}
                        </div>
                        {param.type === 'select' &&
                          (param.options && param.options.length >= 2 && param.options.length <= 4 ? (
                            <LiquidOptionPillGroup
                              options={param.options}
                              value={String(val)}
                              onChange={(nextVal) => updateActiveToolParam(param.key, nextVal)}
                              layoutId={`sheet-param-pill-${activeTool.id}-${param.key}`}
                              accent={activeSection === 'image' ? 'indigo' : 'blue'}
                              compact
                            />
                          ) : (
                            <select
                              id={sheetId}
                              value={String(val)}
                              onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                              className="w-full glass-well rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                            >
                              {param.options?.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          ))}
                        {param.type === 'range' && (
                          <input
                            id={sheetId}
                            type="range"
                            min={param.min ?? 0}
                            max={param.max ?? 100}
                            step={param.step ?? 1}
                            value={Number(val)}
                            onChange={(e) => updateActiveToolParam(param.key, Number(e.target.value))}
                            className="w-full accent-blue-600"
                          />
                        )}
                        {param.type === 'number' && (
                          <input
                            id={sheetId}
                            type="number"
                            min={param.min}
                            max={param.max}
                            step={param.step ?? 1}
                            value={val === '' || val === null || val === undefined ? '' : val}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === '') {
                                updateActiveToolParam(param.key, '');
                              } else {
                                const num = Number(raw);
                                if (Number.isFinite(num)) updateActiveToolParam(param.key, num);
                              }
                            }}
                            onBlur={() => {
                              if (val === '' || val === null || val === undefined || Number.isNaN(Number(val))) {
                                updateActiveToolParam(param.key, param.defaultValue ?? 0);
                              }
                            }}
                            className="w-full glass-well rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        )}
                        {param.type === 'password' && (
                          <div className="relative">
                            <input
                              id={sheetId}
                              type={revealedPasswordKeys[sheetId] ? 'text' : 'password'}
                              value={String(val)}
                              placeholder={param.placeholder}
                              onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                              className="w-full glass-well rounded-xl pl-3 pr-9 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedPasswordKeys((prev) => ({
                                  ...prev,
                                  [sheetId]: !prev[sheetId],
                                }))
                              }
                              aria-label={revealedPasswordKeys[sheetId] ? 'Hide password' : 'Show password'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                            >
                              {revealedPasswordKeys[sheetId] ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                        {param.type === 'text' && (
                          <input
                            id={sheetId}
                            type="text"
                            value={String(val)}
                            placeholder={param.placeholder}
                            onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                            className="w-full glass-well rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                          />
                        )}
                        {param.type === 'textarea' && (
                          <textarea
                            id={sheetId}
                            rows={3}
                            value={String(val)}
                            placeholder={param.placeholder}
                            onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                            className="w-full glass-well rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        )}
                        {param.type === 'color' && (
                          <input
                            id={sheetId}
                            type="color"
                            value={String(val)}
                            onChange={(e) => updateActiveToolParam(param.key, e.target.value)}
                            className="h-8 w-14 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent"
                          />
                        )}
                        {param.type === 'boolean' && (
                          <LiquidSwitchPill
                            id={sheetId}
                            checked={Boolean(val)}
                            onChange={(nextChecked) => updateActiveToolParam(param.key, nextChecked)}
                            label="Enabled"
                            accent={activeSection === 'image' ? 'indigo' : 'blue'}
                          />
                        )}
                      </div>
                    );
                  })
                )}
                {(activeTool.id === 'pdf-27-html-to-pdf' ||
                  activeTool.id === 'pdf-29-markdown-to-pdf' ||
                  activeTool.id === 'pdf-30-text-to-pdf') &&
                  toolActiveFile &&
                  String(toolParams.inputMode || 'paste') === 'file' && (
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-2 text-xs">
                      <span className="text-emerald-800 dark:text-emerald-200 font-medium truncate">
                        Converting uploaded file:{' '}
                        <strong className="font-mono">{toolActiveFile.name}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => updateActiveToolParam('inputMode', 'paste')}
                        className="px-2 py-0.5 text-[11px] font-semibold glass-well rounded-lg shrink-0"
                      >
                        Paste Code
                      </button>
                    </div>
                  )}
              </div>
              <div
                style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}
                className="p-4 border-t border-slate-200/80 dark:border-slate-800 space-y-2"
              >
                <MorphActionButton
                  onClick={() => {
                    setIsMobileInspectorSheetOpen(false);
                    void handleRunActiveTool();
                  }}
                  disabled={isProcessing}
                  isProcessing={isProcessing}
                  progress={workerProgress}
                  isDone={runCompletedFlash}
                  label={
                    inToolViewTab === 'output'
                      ? `Re-Run ${activeTool.name}`
                      : MULTI_OUTPUT_TOOL_IDS.has(activeTool.id)
                      ? 'Run & Extract Files'
                      : `Run ${activeTool.name}`
                  }
                  accent={activeSection === 'image' ? 'indigo' : 'blue'}
                  icon={activeTool.executionMode.includes('Gemini AI') ? Sparkles : Zap}
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Part 2 Function 1: Smart Universal File Drop & Auto-Tool Detector Modal */}
      <SmartDropDetectModal
        isOpen={isSmartDropOpen}
        onClose={() => setIsSmartDropOpen(false)}
        analysis={smartDropAnalysis}
        analyzing={smartDropAnalyzing}
        onPickFiles={handleSmartDropPickFiles}
        onLaunchRecommendedTool={handleLaunchRecommendedTool}
      />

      {/* Part 2 Brand-New Function A: Pre-Flight File Privacy & Spec Auditor Modal */}
      <PreFlightAuditorModal
        report={preFlightReport}
        onClose={() => setPreFlightReport(null)}
        onJumpToRemediationTool={(toolId) => {
          const found = [...PDF_TOOLS, ...IMAGE_TOOLS].find((t) => t.id === toolId);
          if (found) handleSelectTool(found);
        }}
        onExportAuditJson={(report) => {
          if (!requireAuthForAction('export pre-flight audit reports')) return;
          const bytes = new TextEncoder().encode(JSON.stringify(report, null, 2));
          triggerDownloadBytes(`${report.fileName}_preflight_audit.json`, 'application/json', bytes);
          pushToast('Exported Pre-Flight Audit JSON Report', 'success');
        }}
      />

      {/* Section 1: Android APK Download Fallback & Release Status Modal */}
      <ApkDownloadFallbackModal
        isOpen={isApkFallbackOpen}
        onClose={() => setIsApkFallbackOpen(false)}
        resolution={apkResolution}
        checking={apkChecking}
        onRetryCheck={() => handleDownloadApk(true)}
      />

      {/* Section 5 Self-Initiated: Persistent Studio Scratchpad Drawer (Guest-Gated Export/Copy) */}
      <StudioScratchpadDrawer
        isOpen={isScratchpadOpen}
        onClose={() => setIsScratchpadOpen(false)}
        value={studioScratchpad}
        onChange={setStudioScratchpad}
        isGuest={isGuest}
        onRequireAuth={requireAuthForAction}
      />

      {/* Guest Mode Sign-In Prompt Modal (rendered last & z-[90] so it overlays all drawers) */}
      {isGuestAuthModalOpen && (
        <AuthModal
          mode="modal"
          isDark={isDark}
          themeMode={themeMode}
          onChangeThemeMode={handleChangeThemeMode}
          promptMessage={authGatePromptMessage}
          onClose={() => {
            setIsGuestAuthModalOpen(false);
            setAuthGatePromptMessage(null);
          }}
          onSuccessToast={(msg) => {
            setIsGuestAuthModalOpen(false);
            setAuthGatePromptMessage(null);
            pushToast(msg, 'success');
          }}
        />
      )}

      {/* Extended Target #10: Compact PWA Install & SW Update Floating Liquid Glass Name Pills */}
      <AnimatePresence>
        {!isSettingsOpen &&
        !isUserMenuOpen &&
        !isSearchOpen &&
        !isSmartDropOpen &&
        !isShortcutsOpen &&
        !isScratchpadOpen &&
        !isApkFallbackOpen &&
        !pdfViewerModal &&
        !assetPreviewModal &&
        !isMobileToolDrawerOpen &&
        !isMobileInspectorSheetOpen &&
        !isGuestAuthModalOpen &&
        swWaitingWorker ? (
          <motion.div
            key="sw-update-pill"
            initial={{ opacity: 0, y: -16, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            data-testid="sw-update-toast"
            style={{ top: 'calc(3.9rem + var(--safe-top))' }}
            className="fixed left-1/2 -translate-x-1/2 z-[35] liquid-glass-pill-blue rounded-full px-3.5 py-2 shadow-2xl flex items-center gap-2.5 text-xs"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0 icon-spring" />
            <span className="font-bold whitespace-nowrap">New Update Ready</span>
            <button
              type="button"
              onClick={handleApplySwUpdate}
              className="px-2.5 py-1 rounded-full btn-accent-blue text-white text-[11px] font-semibold tactile-press whitespace-nowrap"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setSwWaitingWorker(null)}
              aria-label="Dismiss update notification"
              className="p-1 rounded-full opacity-75 hover:opacity-100 transition-opacity"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
      </div>
    </div>
  );
}
