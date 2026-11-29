import { DiscoveryProvider } from "./types";
import { GooglePlacesProvider } from "./google-places";
import { GeoapifyProvider } from "./geoapify";
import { ApolloProvider, isApolloPlanBlocked } from "./apollo";
import { OvertureProvider } from "./overture";
import { prisma } from "../db";

const providerInstances: Record<string, DiscoveryProvider> = {
  overture: new OvertureProvider(),
  geoapify: new GeoapifyProvider(),
  google_places: new GooglePlacesProvider(),
  apollo: new ApolloProvider(),
};

export async function isProviderConfigured(providerId: string): Promise<boolean> {
  if (providerId === "overture") {
    return true;
  }

  let dbSetting: any = null;
  if (process.env.DATABASE_URL) {
    try {
      dbSetting = await prisma.setting.findUnique({ where: { id: "default" } });
    } catch {}
  }

  if (providerId === "geoapify") {
    const key = process.env.GEOAPIFY_API_KEY || dbSetting?.geoapifyApiKey;
    return Boolean(key && key.length >= 5 && !key.includes("your-geoapify"));
  }

  if (providerId === "google_places") {
    const key = process.env.GOOGLE_PLACES_API_KEY || dbSetting?.googlePlacesApiKey;
    return Boolean(key && key.length >= 10 && !key.includes("your-google"));
  }

  if (providerId === "apollo") {
    const key = process.env.APOLLO_API_KEY;
    return Boolean(key && key.length >= 10 && !key.includes("your-apollo") && !key.includes("mock") && !key.includes("demo"));
  }

  return false;
}

export function getProvider(providerId: string): DiscoveryProvider | null {
  return providerInstances[providerId] || null;
}

export function getAllProviders(): DiscoveryProvider[] {
  return Object.values(providerInstances);
}

export async function getConfiguredProviders(): Promise<DiscoveryProvider[]> {
  const overtureConfigured = await isProviderConfigured("overture");
  const geoapifyConfigured = await isProviderConfigured("geoapify");
  const googleConfigured = await isProviderConfigured("google_places");
  const apolloConfigured = (await isProviderConfigured("apollo")) && !isApolloPlanBlocked();

  const configured: DiscoveryProvider[] = [];

  // Default order: overture (free, no API key), then geoapify (free OSM), then google_places, then apollo
  if (overtureConfigured) {
    configured.push(providerInstances.overture);
  }
  if (geoapifyConfigured) {
    configured.push(providerInstances.geoapify);
  }
  if (googleConfigured) {
    configured.push(providerInstances.google_places);
  }
  if (apolloConfigured) {
    configured.push(providerInstances.apollo);
  }

  return configured;
}

export async function getProviderStatus(): Promise<
  Array<{
    id: string;
    name: string;
    configured: boolean;
    free: boolean;
    note?: string;
    badge?: string;
  }>
> {
  const [geoapifyConfigured, googleConfigured, apolloConfigured] = await Promise.all([
    isProviderConfigured("geoapify"),
    isProviderConfigured("google_places"),
    isProviderConfigured("apollo"),
  ]);

  const blocked = isApolloPlanBlocked();

  return [
    {
      id: "overture",
      name: "Overture Maps",
      configured: true,
      free: true,
      note: "Ready (Free, S3 GeoParquet, no API key needed)",
    },
    {
      id: "geoapify",
      name: "Geoapify (OpenStreetMap)",
      configured: geoapifyConfigured,
      free: true,
      note: geoapifyConfigured ? "Ready (3,000 free credits/day)" : "Add GEOAPIFY_API_KEY in .env.local",
    },
    {
      id: "google_places",
      name: "Google Places API (New)",
      configured: googleConfigured,
      free: false,
      note: googleConfigured ? "Ready" : "Add GOOGLE_PLACES_API_KEY in .env.local",
    },
    {
      id: "apollo",
      name: "Apollo.io B2B Intelligence",
      configured: blocked ? false : apolloConfigured,
      free: false,
      badge: blocked ? "Needs a paid Apollo plan" : undefined,
      note: blocked
        ? "Needs a paid Apollo plan"
        : apolloConfigured
          ? "Ready (Uses credits for email reveal)"
          : "Add APOLLO_API_KEY in .env.local",
    },
  ];
}
