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

    expect(await isProviderConfigured("geoapify")).toBe(false);
    expect(await isProviderConfigured("google_places")).toBe(false);

    process.env.GEOAPIFY_API_KEY = "my_geoapify_key";
    expect(await isProviderConfigured("geoapify")).toBe(true);

    process.env.GOOGLE_PLACES_API_KEY = "my_google_key_long_enough";
    expect(await isProviderConfigured("google_places")).toBe(true);
  });

  it("prefers geoapify when Google is unconfigured", async () => {
    process.env.GEOAPIFY_API_KEY = "my_geoapify_key";
    delete process.env.GOOGLE_PLACES_API_KEY;

    const providers = await getConfiguredProviders();
    expect(providers.length).toBe(1);
    expect(providers[0].id).toBe("geoapify");
  });

  it("returns provider status list for UI", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;

    const status = await getProviderStatus();
    expect(status).toHaveLength(2);
    expect(status.find((s) => s.id === "geoapify")?.free).toBe(true);
    expect(status.find((s) => s.id === "geoapify")?.configured).toBe(false);
    expect(status.find((s) => s.id === "geoapify")?.note).toContain("Add GEOAPIFY_API_KEY");
  });
});
