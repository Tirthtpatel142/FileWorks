import type { StudioTool } from '../data/toolsCatalog';

export const TAB_SESSION_ROUTE_KEY = 'fileworks_tab_session_route_v1';

export type TabRouteSection = 'pdf' | 'image' | 'extra' | 'pipelines' | 'system';

export interface PersistedTabRoute {
  activeSection: TabRouteSection;
  activeToolId: string;
  viewMode: 'workbench' | 'directory';
  selectedCategoryId: string;
}

export interface ResolvedTabRoute {
  restored: boolean;
  activeSection: TabRouteSection;
  activeTool: StudioTool;
  viewMode: 'workbench' | 'directory';
  selectedCategoryId: string;
}

const VALID_SECTIONS = new Set<TabRouteSection>(['pdf', 'image', 'extra', 'pipelines', 'system']);

export function resolveInitialTabRoute(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  search: string,
  allTools: StudioTool[],
  fallbackPdfTool: StudioTool
): ResolvedTabRoute {
  try {
    const secParam = new URLSearchParams(search || '').get('section') as TabRouteSection | null;
    if (secParam && VALID_SECTIONS.has(secParam)) {
      const firstForSection =
        secParam === 'image'
          ? allTools.find((t) => t.studio === 'image') || fallbackPdfTool
          : secParam === 'extra'
          ? allTools.find((t) => t.studio === 'extra') || fallbackPdfTool
          : secParam === 'pipelines'
          ? allTools.find((t) => t.studio === 'pdf' && t.number === 57) || fallbackPdfTool
          : fallbackPdfTool;
      return {
        restored: false,
        activeSection: secParam,
        activeTool: firstForSection,
        viewMode: 'workbench',
        selectedCategoryId: 'all',
      };
    }
  } catch {
    // ignore URL query parse failure
  }

  try {
    const raw = storage?.getItem(TAB_SESSION_ROUTE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedTabRoute>;
      if (parsed && parsed.activeSection && VALID_SECTIONS.has(parsed.activeSection)) {
        const matchedTool = parsed.activeToolId
          ? allTools.find((t) => t.id === parsed.activeToolId)
          : undefined;
        const resolvedTool =
          matchedTool ||
          (parsed.activeSection === 'image'
            ? allTools.find((t) => t.studio === 'image')
            : parsed.activeSection === 'extra'
            ? allTools.find((t) => t.studio === 'extra')
            : fallbackPdfTool) ||
          fallbackPdfTool;
        return {
          restored: true,
          activeSection: parsed.activeSection,
          activeTool: resolvedTool,
          viewMode: parsed.viewMode === 'directory' ? 'directory' : 'workbench',
          selectedCategoryId:
            typeof parsed.selectedCategoryId === 'string' && parsed.selectedCategoryId
              ? parsed.selectedCategoryId
              : 'all',
        };
      }
    }
  } catch {
    // ignore sessionStorage parse failures
  }

  return {
    restored: false,
    activeSection: 'pdf',
    activeTool: fallbackPdfTool,
    viewMode: 'workbench',
    selectedCategoryId: 'all',
  };
}

export function persistTabSessionRoute(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  route: PersistedTabRoute
): void {
  if (!storage) return;
  try {
    storage.setItem(TAB_SESSION_ROUTE_KEY, JSON.stringify(route));
  } catch {
    // ignore sessionStorage write failures
  }
}
