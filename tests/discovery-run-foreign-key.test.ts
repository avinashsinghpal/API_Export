import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";

describe("DiscoveryRun & RunLog race condition and ID safety (FIX 1)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("persists DiscoveryRun before inserting RunLog: RunLog insert succeeds when called right after awaiting createDiscoveryRun", async () => {
    process.env.DATABASE_URL = "file:./dev.db";

    const callOrder: string[] = [];

    const upsertSpy = vi.spyOn(prisma.discoveryRun, "upsert").mockImplementation((async () => {
      callOrder.push("discoveryRun.upsert");
      return { id: "RUN-1", status: "RUNNING" };
    }) as any);

    const runLogSpy = vi.spyOn(prisma.runLog, "create").mockImplementation((async () => {
      callOrder.push("runLog.create");
      return { id: "log-1", runId: "RUN-1", level: "INFO", message: "Starting search" };
    }) as any);

    const run = await leadsStore.createDiscoveryRun("ws-test", {
      product: "Singing Bowls",
      category: "Home Decor",
    });

    await leadsStore.addRunLog(run.id, "INFO", "Starting search");

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(runLogSpy).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(["discoveryRun.upsert", "runLog.create"]);
  });

  it("assigns different IDs to two runs created within the same second", async () => {
    const run1 = await leadsStore.createDiscoveryRun("ws-test", { product: "Product A" });
    const run2 = await leadsStore.createDiscoveryRun("ws-test", { product: "Product B" });

    expect(run1.id).not.toBe(run2.id);
    expect(run1.id).toMatch(/^RUN-\d+-[a-z0-9]+$/);
    expect(run2.id).toMatch(/^RUN-\d+-[a-z0-9]+$/);
  });
});
