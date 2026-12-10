import { logger, schedules } from "@trigger.dev/sdk";
import { checkStuckOrders } from "@/lib/ops/watchdog";

/**
 * Every 30 minutes: emails Brian about any order that looks stuck (see watchdog.ts).
 * The website's daily job runs the same check as a backup in case Trigger.dev itself is
 * down or paused by its billing limit. Each problem is only ever emailed once.
 */
export const watchOrdersTask = schedules.task({
  id: "watch-orders",
  cron: "*/30 * * * *",
  machine: "micro",
  maxDuration: 120,
  run: async () => {
    const result = await checkStuckOrders();
    logger.log("Stuck-order check", result);
    return result;
  },
});
