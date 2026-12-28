import React from 'react';

const RELOAD_GUARD_KEY = 'fileworks_chunk_reload_ts';
const RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
      ? err
      : String(err || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('loading chunk') ||
    lower.includes('chunkloaderror') ||
    lower.includes('unable to preload css') ||
    (lower.includes('mime type') && lower.includes('text/html'))
  );
}

export async function clearOutdatedRuntimeCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore cache clear errors
  }
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    }
  } catch {
    // ignore sw update errors
  }
}

export async function recoverFromStaleChunkOnce(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    const lastTs = Number(window.sessionStorage?.getItem(RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    if (lastTs > 0 && now - lastTs < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage?.setItem(RELOAD_GUARD_KEY, String(now));
  } catch {
    // continue even if sessionStorage is restricted
  }
  await clearOutdatedRuntimeCaches();
  window.location.reload();
  return true;
}

/**
 * Resilient React.lazy wrapper: retries a failed dynamic module import once,
 * and if a stale deployment hash is detected, clears SW caches & triggers one safe reload.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await importer();
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 220));
      try {
        return await importer();
      } catch (secondErr) {
        if (isChunkLoadError(secondErr) || isChunkLoadError(firstErr)) {
          await recoverFromStaleChunkOnce();
        }
        throw secondErr;
      }
    }
  });
}
