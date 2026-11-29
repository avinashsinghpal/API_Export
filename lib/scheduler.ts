import { prisma } from "./db";
import { executeDiscoveryRun } from "@/lib/discovery-runner";
import { logger } from "./logger";

let schedulerInterval: NodeJS.Timeout | null = null;

export async function checkAndRunScheduledSearches() {
  if (!process.env.DATABASE_URL) return;

  try {
    const scheduled = await prisma.savedSearch.findMany({
      where: {
        schedule: { in: ["daily", "weekly"] },
      },
    });

    const now = new Date();

    for (const search of scheduled) {
      const lastRun = search.lastRunAt ? new Date(search.lastRunAt) : null;
      let shouldRun = false;

      if (!lastRun) {
        shouldRun = true;
      } else {
        const diffMs = now.getTime() - lastRun.getTime();
        const diffDays = diffMs / (1000 * 60 * 60 * 24);

        if (search.schedule === "daily" && diffDays >= 1) {
          shouldRun = true;
        } else if (search.schedule === "weekly" && diffDays >= 7) {
          shouldRun = true;
        }
      }

      if (shouldRun) {
        logger.info({ searchId: search.id, name: search.name }, "Running scheduled buyer discovery search");
        const input = JSON.parse(search.input);
        const providers = JSON.parse(search.providers);

        try {
          const result = await executeDiscoveryRun(search.workspaceId, {
            ...input,
            providers: providers && providers.length > 0 ? providers : ["apollo", "overture"],
          });

          await prisma.savedSearch.update({
            where: { id: search.id },
            data: {
              lastRunAt: now,
              lastLeadsFound: result.newLeadsCount,
            },
          });
          logger.info({ searchId: search.id, newLeads: result.newLeadsCount }, "Scheduled search completed");
        } catch (runErr: any) {
          logger.error({ searchId: search.id, error: runErr.message }, "Scheduled search execution error");
        }
      }
    }
  } catch (err: any) {
    logger.error({ error: err.message }, "Scheduler check error");
  }
}

export function startBackgroundScheduler() {
  if (schedulerInterval) return;

  // Run initial check after 10 seconds
  setTimeout(() => {
    checkAndRunScheduledSearches().catch(() => {});
  }, 10000);

  // Check every hour
  schedulerInterval = setInterval(() => {
    checkAndRunScheduledSearches().catch(() => {});
  }, 1000 * 60 * 60);

  if (schedulerInterval.unref) {
    schedulerInterval.unref();
  }
}
