import { task } from "@trigger.dev/sdk";
import { redrawDraft } from "@/lib/analysis/pipeline";
import { raiseIssue } from "@/lib/ops/events";
import { failureHint } from "@/lib/ops/notify";

/**
 * Redraws an Expert draft after Brian adds his reviewer's notes. Every analysis step is read
 * back from the saved results of the original run, so this is quick and costs nothing.
 */
export const redrawReportTask = task({
  id: "redraw-report",
  maxDuration: 1800,
  machine: "medium-1x",
  retry: { maxAttempts: 2 },
  run: async (payload: { orderId: string; versionId: string; key: string }) => {
    return redrawDraft(payload.orderId, payload.versionId, payload.key);
  },
  onFailure: async ({ payload, error }) => {
    await raiseIssue({
      orderId: payload.orderId,
      kind: "processing_failed",
      message: `${failureHint(errorText(error))}Adding your notes to the report failed: ${errorText(error)}`.slice(0, 500),
      dedupeKey: `redraw-failed:${payload.versionId}:${payload.key}`,
    });
  },
});

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
