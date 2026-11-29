import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getProvider,
  getAllProviders,
  isProviderConfigured,
  getConfiguredProviders,
  getProviderStatus,
} from "@/lib/providers/registry";

describe("Provider Registry (Task 3)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("maps provider ids to instances", () => {
    const overture = getProvider("overture");
    expect(overture).not.toBeNull();
    expect(overture?.id).toBe("overture");
    expect(overture?.name).toContain("Overture");

    const geoapify = getProvider("geoapify");
    expect(geoapify).not.toBeNull();
    expect(geoapify?.id).toBe("geoapify");
    expect(geoapify?.name).toContain("Geoapify");

    const google = getProvider("google_places");
    expect(google).not.toBeNull();
    expect(google?.id).toBe("google_places");

    const apollo = getProvider("apollo");
    expect(apollo).not.toBeNull();

    expect(getProvider("nonexistent")).toBeNull();
  });

  it("checks provider configuration correctly from env", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;

    expect(await isProviderConfigured("overture")).toBe(true);
    expect(await isProviderConfigured("geoapify")).toBe(false);
    expect(await isProviderConfigured("google_places")).toBe(false);

    process.env.GEOAPIFY_API_KEY = "my_geoapify_key";
    expect(await isProviderConfigured("geoapify")).toBe(true);

    process.env.GOOGLE_PLACES_API_KEY = "my_google_key_long_enough";
    expect(await isProviderConfigured("google_places")).toBe(true);
  });

  it("includes overture and prefers free providers in configured list", async () => {
    process.env.GEOAPIFY_API_KEY = "my_geoapify_key";
    delete process.env.GOOGLE_PLACES_API_KEY;

    const providers = await getConfiguredProviders();
    expect(providers.length).toBe(2);
    expect(providers[0].id).toBe("overture");
    expect(providers[1].id).toBe("geoapify");
  });

  it("returns provider status list for UI", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;
    delete process.env.APOLLO_API_KEY;

    const status = await getProviderStatus();
    expect(status).toHaveLength(4);

    const overture = status.find((s) => s.id === "overture");
    expect(overture?.free).toBe(true);
    expect(overture?.configured).toBe(true);

    const geoapify = status.find((s) => s.id === "geoapify");
    expect(geoapify?.free).toBe(true);
    expect(geoapify?.configured).toBe(false);
    expect(geoapify?.note).toContain("Add GEOAPIFY_API_KEY");

    const apollo = status.find((s) => s.id === "apollo");
    expect(apollo?.free).toBe(false);
    expect(apollo?.configured).toBe(false);
  });
});
