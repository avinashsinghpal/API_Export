import fs from "fs";
import path from "path";

// 1. Manually load .env.local if present without external dependencies
function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf-8");
    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

loadEnvLocal();

const apiKey = process.env.GEOAPIFY_API_KEY;

if (!apiKey || apiKey.trim().length < 5 || apiKey.includes("your-geoapify")) {
  console.error("ERROR: GEOAPIFY_API_KEY is not configured in .env.local or environment.");
  console.error("Please add your free Geoapify key to .env.local (e.g. GEOAPIFY_API_KEY=your_key).");
  process.exit(1);
}

function redactUrl(url) {
  return url.replace(/apiKey=[^&]+/gi, "apiKey=[REDACTED]");
}

async function runSmokeTest() {
  console.log("=== Geoapify Places API Live Smoke Test ===");
  console.log("Target: Portland, Oregon | Category: commercial.gift_and_souvenir | Limit: 5");

  // Step 1: Geocode "Portland, Oregon, United States"
  const geocodeUrl = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(
    "Portland, Oregon, United States"
  )}&filter=countrycode:us&limit=1&apiKey=${apiKey}`;

  let geocodeRes;
  try {
    geocodeRes = await fetch(geocodeUrl);
  } catch (err) {
    console.error("Network error during geocode request:", err.message);
    process.exit(1);
  }

  if (geocodeRes.status === 401 || geocodeRes.status === 403) {
    console.error(`ERROR: Authentication failed (HTTP ${geocodeRes.status}). Invalid or restricted GEOAPIFY_API_KEY.`);
    process.exit(1);
  }

  if (!geocodeRes.ok) {
    console.error(`Geocode request failed with HTTP ${geocodeRes.status}`);
    process.exit(1);
  }

  const geocodeData = await geocodeRes.json();
  const geocodeFeature = geocodeData.features?.[0];
  if (!geocodeFeature) {
    console.error("Geocode failed: no features returned for Portland, Oregon.");
    process.exit(1);
  }

  const bbox = geocodeFeature.bbox || geocodeFeature.properties?.bbox;
  let spatialFilter = null;
  if (Array.isArray(bbox) && bbox.length === 4) {
    spatialFilter = `rect:${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`;
  } else if (geocodeFeature.properties?.place_id) {
    spatialFilter = `place:${geocodeFeature.properties.place_id}`;
  }

  if (!spatialFilter) {
    console.error("Could not determine spatial filter from geocode result.");
    process.exit(1);
  }

  console.log("Geocode successful: spatial filter =", spatialFilter);

  // Step 2: Places request
  const placesUrl = `https://api.geoapify.com/v2/places?categories=commercial.gift_and_souvenir&filter=${encodeURIComponent(
    spatialFilter
  )}&limit=5&apiKey=${apiKey}`;

  let placesRes;
  try {
    placesRes = await fetch(placesUrl);
  } catch (err) {
    console.error("Network error during places request:", err.message);
    process.exit(1);
  }

  if (placesRes.status === 401 || placesRes.status === 403) {
    console.error(`ERROR: Authentication failed (HTTP ${placesRes.status}). Invalid or restricted GEOAPIFY_API_KEY.`);
    process.exit(1);
  }

  if (!placesRes.ok) {
    console.error(`Places request failed with HTTP ${placesRes.status}`);
    process.exit(1);
  }

  const placesData = await placesRes.json();
  const features = placesData.features || [];

  console.log(`\nFeature count returned: ${features.length}`);

  if (features.length > 0) {
    const firstFeatureProps = features[0].properties || {};
    const propertyKeys = Object.keys(firstFeatureProps);
    console.log("Property keys present on first feature (keys only, values omitted):");
    console.log(JSON.stringify(propertyKeys, null, 2));
  } else {
    console.log("No features found in the specified bounding box.");
  }

  console.log("\nGeoapify live smoke test completed successfully (estimated cost: ~2 credits).");
}

runSmokeTest().catch((err) => {
  console.error("Unexpected error in smoke test:", err.message);
  process.exit(1);
});
