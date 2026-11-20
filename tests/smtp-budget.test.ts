import { describe, it, expect, beforeEach } from "vitest";
import {
  calculateWarmupCeiling,
  getDailySendBudget,
  recordSendLog,
  getSentCountLast24Hours,
  clearSendLogsForTesting,
  ABSOLUTE_MAX_DAILY_LIMIT,
} from "../lib/smtp-budget";
import { leadsStore } from "../lib/leads-store";

describe("SMTP Budget and Warmup Calculation", () => {
  const baseTime = new Date("2026-03-01T12:00:00Z");

  beforeEach(() => {
    clearSendLogsForTesting();
    delete process.env.SMTP_DAILY_LIMIT;
    delete process.env.SMTP_WARMUP;
  });

  describe("calculateWarmupCeiling", () => {
    it("returns configured limit when warm-up is disabled, capped at absolute max 400", () => {
      const res = calculateWarmupCeiling(null, baseTime, false, 50);
      expect(res).toEqual({
        ceiling: 50,
        dayNumber: null,
        isWarmupActive: false,
      });

      const resCapped = calculateWarmupCeiling(null, baseTime, false, 600);
      expect(resCapped.ceiling).toBe(ABSOLUTE_MAX_DAILY_LIMIT);
    });

    it("defaults to Day 1 (10 emails/day) if firstSendDate is null and warm-up is enabled", () => {
      const res = calculateWarmupCeiling(null, baseTime, true, 100);
      expect(res).toEqual({
        ceiling: 10,
        dayNumber: 1,
        isWarmupActive: true,
      });
    });

    it("enforces Days 1-3 bracket (10 emails/day)", () => {
      const firstSend = new Date("2026-03-01T10:00:00Z");

      // Same day (Day 1)
      const day1 = calculateWarmupCeiling(firstSend, new Date("2026-03-01T14:00:00Z"), true, 100);
      expect(day1.ceiling).toBe(10);
      expect(day1.dayNumber).toBe(1);
      expect(day1.isWarmupActive).toBe(true);

      // Day 2 (24h later)
      const day2 = calculateWarmupCeiling(firstSend, new Date("2026-03-02T10:00:00Z"), true, 100);
      expect(day2.ceiling).toBe(10);
      expect(day2.dayNumber).toBe(2);

      // Day 3 (48h later)
      const day3 = calculateWarmupCeiling(firstSend, new Date("2026-03-03T10:00:00Z"), true, 100);
      expect(day3.ceiling).toBe(10);
      expect(day3.dayNumber).toBe(3);
    });

    it("enforces Days 4-7 bracket (20 emails/day)", () => {
      const firstSend = new Date("2026-03-01T10:00:00Z");

      // Day 4 (72h later)
      const day4 = calculateWarmupCeiling(firstSend, new Date("2026-03-04T10:00:00Z"), true, 100);
      expect(day4.ceiling).toBe(20);
      expect(day4.dayNumber).toBe(4);

      // Day 7 (144h later)
      const day7 = calculateWarmupCeiling(firstSend, new Date("2026-03-07T10:00:00Z"), true, 100);
      expect(day7.ceiling).toBe(20);
      expect(day7.dayNumber).toBe(7);
    });

    it("enforces Days 8-14 bracket (30 emails/day)", () => {
      const firstSend = new Date("2026-03-01T10:00:00Z");

      // Day 8
      const day8 = calculateWarmupCeiling(firstSend, new Date("2026-03-08T10:00:00Z"), true, 100);
      expect(day8.ceiling).toBe(30);
      expect(day8.dayNumber).toBe(8);

      // Day 14
      const day14 = calculateWarmupCeiling(firstSend, new Date("2026-03-14T10:00:00Z"), true, 100);
      expect(day14.ceiling).toBe(30);
      expect(day14.dayNumber).toBe(14);
    });

    it("unlocks full configured limit (up to 400) on Day 15+", () => {
      const firstSend = new Date("2026-03-01T10:00:00Z");

      // Day 15
      const day15 = calculateWarmupCeiling(firstSend, new Date("2026-03-15T10:00:00Z"), true, 150);
      expect(day15.ceiling).toBe(150);
      expect(day15.dayNumber).toBe(15);
      expect(day15.isWarmupActive).toBe(false);

      // Hard 400 ceiling even if configured limit is 500
      const day20 = calculateWarmupCeiling(firstSend, new Date("2026-03-20T10:00:00Z"), true, 500);
      expect(day20.ceiling).toBe(400);
    });

    it("respects lower user limit if lower than current warmup bracket", () => {
      const firstSend = new Date("2026-03-01T10:00:00Z");
      // Day 5 bracket is 20, but user only configured 5
      const res = calculateWarmupCeiling(firstSend, new Date("2026-03-05T10:00:00Z"), true, 5);
      expect(res.ceiling).toBe(5);
    });
  });

  describe("SendLog recording and rolling 24h count", () => {
    it("records sends and accurately counts rolling 24-hour sent items", async () => {
      const now = new Date("2026-03-02T12:00:00Z");

      // 1. Sent 2 hours ago
      await recordSendLog({
        workspaceId: "test-ws",
        toEmail: "buyer1@example.com",
        status: "sent",
        createdAt: new Date("2026-03-02T10:00:00Z"),
      });

      // 2. Sent 10 hours ago
      await recordSendLog({
        workspaceId: "test-ws",
        toEmail: "buyer2@example.com",
        status: "sent",
        createdAt: new Date("2026-03-02T02:00:00Z"),
      });

      // 3. Failed 1 hour ago (should not count as sent)
      await recordSendLog({
        workspaceId: "test-ws",
        toEmail: "buyer-fail@example.com",
        status: "failed",
        createdAt: new Date("2026-03-02T11:00:00Z"),
      });

      // 4. Simulated 1 hour ago (should not count towards real budget)
      await recordSendLog({
        workspaceId: "test-ws",
        toEmail: "buyer-sim@example.com",
        status: "simulated",
        createdAt: new Date("2026-03-02T11:00:00Z"),
      });

      // 5. Sent 25 hours ago (outside rolling 24h window)
      await recordSendLog({
        workspaceId: "test-ws",
        toEmail: "buyer-old@example.com",
        status: "sent",
        createdAt: new Date("2026-03-01T10:00:00Z"),
      });

      const count = await getSentCountLast24Hours("test-ws", now);
      expect(count).toBe(2);
    });
  });

  describe("getDailySendBudget", () => {
    it("calculates remaining budget accurately against rolling 24h window", async () => {
      const now = new Date("2026-03-02T12:00:00Z");

      // Record 3 sends within last 24h
      await recordSendLog({
        workspaceId: "default-workspace",
        toEmail: "buyer1@test.com",
        status: "sent",
        createdAt: new Date("2026-03-02T08:00:00Z"),
      });
      await recordSendLog({
        workspaceId: "default-workspace",
        toEmail: "buyer2@test.com",
        status: "sent",
        createdAt: new Date("2026-03-02T09:00:00Z"),
      });
      await recordSendLog({
        workspaceId: "default-workspace",
        toEmail: "buyer3@test.com",
        status: "sent",
        createdAt: new Date("2026-03-02T10:00:00Z"),
      });

      // In Day 1 (first send is today), ceiling is 10
      const budget = await getDailySendBudget("default-workspace", now);
      expect(budget.allowedToday).toBe(10);
      expect(budget.sentToday).toBe(3);
      expect(budget.remainingToday).toBe(7);
      expect(budget.isWarmup).toBe(true);
    });

    it("clamps remainingToday to 0 when sentToday >= allowedToday", async () => {
      const now = new Date("2026-03-02T12:00:00Z");

      for (let i = 0; i < 12; i++) {
        await recordSendLog({
          workspaceId: "default-workspace",
          toEmail: `buyer${i}@test.com`,
          status: "sent",
          createdAt: new Date("2026-03-02T08:00:00Z"),
        });
      }

      const budget = await getDailySendBudget("default-workspace", now);
      expect(budget.allowedToday).toBe(10);
      expect(budget.sentToday).toBe(12);
      expect(budget.remainingToday).toBe(0);
    });
  });
});
