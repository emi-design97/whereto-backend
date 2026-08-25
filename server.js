// WhereTo backend — proxies Google Places API (New) so the API key never
// reaches the browser. Run with: node server.js
// Requires Node 18+ (built-in fetch) and a .env file — see .env.example.

import express from "express";
import cors from "cors";
import "dotenv/config";

const app = express();
app.use(cors());
app.use(express.json());

const API_KEY = process.env.GOOGLE_PLACES_API_KEY;
const PLACES_BASE = "https://places.googleapis.com/v1";

// Places (New) uses enum price levels — map them to the $ / $$ / $$$
// buckets the app's filters already use.
const PRICE_MAP = {
  PRICE_LEVEL_FREE: 1,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 3,
};
const REVERSE_PRICE_MAP = {
  1: ["PRICE_LEVEL_INEXPENSIVE"],
  2: ["PRICE_LEVEL_MODERATE"],
  3: ["PRICE_LEVEL_EXPENSIVE", "PRICE_LEVEL_VERY_EXPENSIVE"],
};

// Each "Do" category maps to a real-world search phrase plus a rough
// typical group size — Google doesn't expose venue capacity, so this is
// a reasonable estimate per activity type, not a per-venue fact.
const CATEGORY_INFO = {
  crafty: { query: "pottery studio craft workshop", label: "Crafty", groupRange: [1, 4] },
  active: { query: "climbing gym bowling alley trampoline park", label: "Active", groupRange: [2, 8] },
  passive: { query: "escape room board game cafe", label: "Passive", groupRange: [2, 6] },
  hike: { query: "hiking trail nature park", label: "Hike", groupRange: [1, 10] },
  extreme: { query: "go kart racing zipline adventure park", label: "Extreme", groupRange: [2, 6] },
};

async function placesTextSearch({ textQuery, lat, lng, radiusMeters, maxResultCount = 12, priceLevels }) {
  const body = { textQuery, maxResultCount };
  if (lat && lng) {
    body.locationBias = {
      circle: { center: { latitude: lat, longitude: lng }, radius: radiusMeters || 5000 },
    };
  }
  if (priceLevels) body.priceLevels = priceLevels;

  const response = await fetch(`${PLACES_BASE}/places:searchText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.rating,places.priceLevel,places.photos,places.formattedAddress,places.location,places.userRatingCount",
    },
    body: JSON.stringify(body),
  });

  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.error?.message || "Places search failed");
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return (data.places || []).map((p) => ({
    id: p.id,
    name: p.displayName?.text || "Unnamed place",
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount || 0,
    price: PRICE_MAP[p.priceLevel] || null,
    address: p.formattedAddress || "",
    lat: p.location?.latitude,
    lng: p.location?.longitude,
    photoUrl: p.photos?.[0]?.name
      ? `/api/photo?name=${encodeURIComponent(p.photos[0].name)}`
      : null,
    mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
      p.displayName?.text || ""
    )}&destination_place_id=${p.id}`,
  }));
}

app.post("/api/search", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({ error: "Server is missing GOOGLE_PLACES_API_KEY" });
    }

    const { lat, lng, radiusMeters, destinationText, cuisine, price, minRating } = req.body;

    const textQueryParts = [cuisine || "", "restaurants"];
    if (destinationText) textQueryParts.push(`in ${destinationText}`);
    const textQuery = textQueryParts.filter(Boolean).join(" ").trim();

    let places = await placesTextSearch({
      textQuery,
      lat,
      lng,
      radiusMeters,
      priceLevels: price && REVERSE_PRICE_MAP[price] ? REVERSE_PRICE_MAP[price] : undefined,
    });

    if (minRating) {
      places = places.filter((p) => p.rating && p.rating >= minRating);
    }

    res.json({ places });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.data || err.message || "Search failed" });
  }
});

// "Do" tab: search real activity venues by category, tagging each result
// with the category's typical group-size range so the app can filter by
// group size without needing per-venue capacity data (which Places doesn't have).
app.post("/api/search-activities", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({ error: "Server is missing GOOGLE_PLACES_API_KEY" });
    }

    const { lat, lng, radiusMeters, destinationText, categories, groupSize } = req.body;
    const activeCategories = categories && categories.length ? categories : Object.keys(CATEGORY_INFO);

    const resultsByCategory = await Promise.all(
      activeCategories.map(async (catId) => {
        const info = CATEGORY_INFO[catId];
        if (!info) return [];
        const textQueryParts = [info.query];
        if (destinationText) textQueryParts.push(`in ${destinationText}`);
        try {
          const places = await placesTextSearch({
            textQuery: textQueryParts.join(" "),
            lat,
            lng,
            radiusMeters,
            maxResultCount: 6,
          });
          return places.map((p) => ({
            ...p,
            category: info.label,
            groupRange: info.groupRange,
          }));
        } catch {
          return [];
        }
      })
    );

    let places = resultsByCategory.flat();

    // Dedupe (a venue could plausibly match more than one category query)
    const seen = new Set();
    places = places.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));

    if (groupSize) {
      places = places.filter((p) => groupSize >= p.groupRange[0] && groupSize <= p.groupRange[1]);
    }

    res.json({ places: places.slice(0, 12) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || "Search failed" });
  }
});

app.get("/api/photo", async (req, res) => {
  try {
    const { name } = req.query;
    if (!name) return res.status(400).send("Missing photo name");

    const url = `${PLACES_BASE}/${name}/media?maxWidthPx=480&key=${API_KEY}`;
    const photoRes = await fetch(url);
    res.set("Content-Type", photoRes.headers.get("content-type") || "image/jpeg");
    res.send(Buffer.from(await photoRes.arrayBuffer()));
  } catch (err) {
    console.error(err);
    res.status(500).send("Photo failed to load");
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`WhereTo backend running on http://localhost:${PORT}`));
