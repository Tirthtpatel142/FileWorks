import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_TOOLS, IMAGE_TOOLS, EXTRA_TOOLS } from '../data/toolsCatalog';
import {
  TAB_SESSION_ROUTE_KEY,
  resolveInitialTabRoute,
  persistTabSessionRoute,
} from './tabSessionRouting';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('resolveInitialTabRoute opens default PDF homepage on fresh tab/session launch', () => {
  const allTools = [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS];
  const session = createMemoryStorage();
  const route = resolveInitialTabRoute(session, '', allTools, PDF_TOOLS[0]);
  assert.equal(route.restored, false);
  assert.equal(route.activeSection, 'pdf');
  assert.equal(route.activeTool.id, PDF_TOOLS[0].id);
  assert.equal(route.viewMode, 'workbench');
  assert.equal(route.selectedCategoryId, 'all');
});

test('persistTabSessionRoute + resolveInitialTabRoute restores exact active Image tool and directory filter on reload', () => {
  const allTools = [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS];
  const session = createMemoryStorage();
  const targetImgTool = IMAGE_TOOLS.find((t) => t.id === 'img-6-round-corners') || IMAGE_TOOLS[5];

  persistTabSessionRoute(session, {
    activeSection: 'image',
    activeToolId: targetImgTool.id,
    viewMode: 'directory',
    selectedCategoryId: targetImgTool.categoryId,
  });

  assert.ok(session.getItem(TAB_SESSION_ROUTE_KEY));

  const restored = resolveInitialTabRoute(session, '', allTools, PDF_TOOLS[0]);
  assert.equal(restored.restored, true);
  assert.equal(restored.activeSection, 'image');
  assert.equal(restored.activeTool.id, targetImgTool.id);
  assert.equal(restored.viewMode, 'directory');
  assert.equal(restored.selectedCategoryId, targetImgTool.categoryId);
});

test('resolveInitialTabRoute honors explicit ?section= deep-link query param over stored session route', () => {
  const allTools = [...PDF_TOOLS, ...IMAGE_TOOLS, ...EXTRA_TOOLS];
  const session = createMemoryStorage();
  persistTabSessionRoute(session, {
    activeSection: 'image',
    activeToolId: IMAGE_TOOLS[0].id,
    viewMode: 'workbench',
    selectedCategoryId: 'all',
  });

  const deepLink = resolveInitialTabRoute(session, '?section=extra', allTools, PDF_TOOLS[0]);
  assert.equal(deepLink.restored, false);
  assert.equal(deepLink.activeSection, 'extra');
  assert.equal(deepLink.activeTool.studio, 'extra');
});
