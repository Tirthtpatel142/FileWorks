import { processRgbaBuffer } from './pixelShaderCore';

interface WorkerShaderRequest {
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  toolId: string;
  params: Record<string, any>;
}

self.onmessage = (event: MessageEvent<WorkerShaderRequest>) => {
  const { id, buffer, width, height, toolId, params } = event.data;
  try {
    const src = new Uint8ClampedArray(buffer);
    let lastSentPct = -1;
    const out = processRgbaBuffer(src, width, height, toolId, params, (pct) => {
      if (pct !== lastSentPct) {
        lastSentPct = pct;
        (self as unknown as Worker).postMessage({ id, type: 'progress', pct });
      }
    });
    const outBuffer = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    (self as unknown as Worker).postMessage(
      { id, type: 'done', buffer: outBuffer },
      [outBuffer]
    );
  } catch (err: any) {
    (self as unknown as Worker).postMessage({
      id,
      type: 'error',
      error: err?.message || 'Pixel shader worker failed',
    });
  }
};
