import { TOOL_REGISTRY } from '../registry/toolRegistry';
import type { ActiveWorkspaceTool } from '../types.unified';

const ALLOWLISTED_TOOLS: ReadonlySet<string> = new Set(TOOL_REGISTRY.map((entry) => entry.id));

/**
 * F31: Resolves an allowlisted `?tool=<id>` query parameter before initial workspace render
 * (supports Android TWA shortcuts like `?tool=compress` as well as nested subtools).
 * Returns `fallback` safely for missing or unknown tool IDs.
 */
export function resolveToolFromQueryString(
  search: string,
  fallback: ActiveWorkspaceTool = 'merge',
): ActiveWorkspaceTool {
  if (search.trim().length === 0) return fallback;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const raw = params.get('tool')?.trim();
    if (raw !== undefined && raw.length > 0 && ALLOWLISTED_TOOLS.has(raw)) {
      return raw as ActiveWorkspaceTool;
    }
  } catch {
    // Ignore malformed query string
  }
  return fallback;
}
