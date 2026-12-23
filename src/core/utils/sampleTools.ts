import type { ActiveWorkspaceTool } from '../types.unified';

/** A made-up file would only show an error here: these tools read a scan of a sheet that was made with this app before. */
export const TOOLS_WITHOUT_SAMPLE: ReadonlySet<ActiveWorkspaceTool> = new Set<ActiveWorkspaceTool>(['omr-bubble-reader', 'attendance-from-scan', 'private-feedback-return']);
