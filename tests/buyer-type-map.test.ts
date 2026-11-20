import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  DEFAULT_BUYER_TYPE_MAP,
  getBuyerTypeConfig,
  MAX_KEYWORDS_PER_BUYER_TYPE,
} from "@/lib/buyer-type-map";

describe("Buyer Type Mapping Config (Task 2)", () => {
  const fixturePath = path.resolve(process.cwd(), "tests/fixtures/geoapify-categories.json");
  const rawFixture = fs.readFileSync(fixturePath, "utf-8");
  const validGeoapifyCategories: string[] = JSON.parse(rawFixture);

  it("validates that EVERY category key in DEFAULT_BUYER_TYPE_MAP exists in the official Geoapify categories fixture", () => {
    for (const [buyerType, config] of Object.entries(DEFAULT_BUYER_TYPE_MAP)) {
      expect(config.categories.length).toBeGreaterThan(0);
      for (const cat of config.categories) {
        expect(
          validGeoapifyCategories,
          `Category '${cat}' for buyer type '${buyerType}' must exist in official Geoapify categories reference`
        ).toContain(cat);
      }
    }
  });

  it("covers all required chips (both existing and newly added)", () => {
    const requiredChips = [
      // Existing
      "Importers",
      "Wholesalers",
      "Retailers",
      "Wellness Stores",
      "Distributors",
      "Showrooms",
      // Newly added
      "Yoga Studios",
      "Metaphysical Shops",
      "Gift Shops",
      "Himalayan Import Stores",
      "Home Decor Shops",
    ];

    for (const chip of requiredChips) {
      expect(DEFAULT_BUYER_TYPE_MAP).toHaveProperty(chip);
      const config = getBuyerTypeConfig(chip);
      expect(config.categories.length).toBeGreaterThan(0);
      expect(config.nameKeywords.length).toBeGreaterThan(0);
    }
  });

  it("respects max keywords per buyer type and caps requests", () => {
    expect(MAX_KEYWORDS_PER_BUYER_TYPE).toBe(2);
    const config = getBuyerTypeConfig("Wholesalers");
    expect(config.maxRequests).toBe(2);
  });

  it("allows overriding buyer type mappings", () => {
    const custom = {
      Wholesalers: {
        categories: ["commercial.wholesale"],
        nameKeywords: ["direct-import"],
        maxRequests: 1,
      },
    };
    const overridden = getBuyerTypeConfig("Wholesalers", custom);
    expect(overridden.nameKeywords).toEqual(["direct-import"]);
    expect(overridden.maxRequests).toBe(1);
  });
});
