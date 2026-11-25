import { describe, it, expect, beforeEach } from "vitest";
import { leadsStore } from "@/lib/leads-store";

describe("Leads Store - Product Segregation", () => {
  const ws = "ws_test_segregation";

  beforeEach(() => {
    // Clear in-memory leads for the workspace
    const all = leadsStore.listLeads(ws, { limit: 1000 });
    if (all.leads.length > 0) {
      leadsStore.deleteLeads(all.leads.map((l) => l.id), ws);
    }
  });

  it("segregates leads by product and aggregates distinct products", () => {
    // Insert leads for Singing Bowls
    leadsStore.createLead(ws, {
      company: "Bowl Importer Inc",
      email: "bowls1@example.com",
      product: "Singing Bowls",
      buyerType: "Wholesaler",
    });
    leadsStore.createLead(ws, {
      company: "Tibetan Crafts",
      email: "bowls2@example.com",
      product: "Singing Bowls",
      buyerType: "Retailer",
    });

    // Insert leads for Brass Decor
    leadsStore.createLead(ws, {
      company: "Brass Emporium",
      email: "brass1@example.com",
      product: "Brass Decor",
      buyerType: "Showroom",
    });

    // Check unique products aggregation
    const products = leadsStore.getUniqueProducts(ws);
    const bowlEntry = products.find((p) => p.product === "Singing Bowls");
    const brassEntry = products.find((p) => p.product === "Brass Decor");

    expect(bowlEntry).toBeDefined();
    expect(bowlEntry?.count).toBe(2);
    expect(brassEntry).toBeDefined();
    expect(brassEntry?.count).toBe(1);

    // List all
    const all = leadsStore.listLeads(ws, { product: "all" });
    expect(all.total).toBe(3);

    // Filter by Singing Bowls
    const filteredBowls = leadsStore.listLeads(ws, { product: "Singing Bowls" });
    expect(filteredBowls.total).toBe(2);
    expect(filteredBowls.leads.every((l) => l.product === "Singing Bowls")).toBe(true);

    // Filter by Brass Decor (case-insensitive)
    const filteredBrass = leadsStore.listLeads(ws, { product: "brass decor" });
    expect(filteredBrass.total).toBe(1);
    expect(filteredBrass.leads[0].company).toBe("Brass Emporium");
  });
});
