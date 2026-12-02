// Where leads come from: web search (Tavily) for public posts, founders and brands, and OpenStreetMap for local businesses.
// Only public information is read, and nothing is posted anywhere from here.
import { getTavilyKey } from "@/lib/settings";

export class SourceError extends Error {}

export type SearchHit = { title: string; url: string; content: string; published?: string };

/** Web search with Tavily. Throws when it cannot search, so a run reports the real reason instead of "no leads". */
export async function searchWeb(query: string, opts: { max?: number; timeRange?: "day" | "week" | "month"; domains?: string[] } = {}): Promise<SearchHit[]> {
  const key = await getTavilyKey();
  if (!key) throw new SourceError("Web search needs a Tavily key (free at tavily.com). Add it in Settings, under Images, video, search and publishing.");
  const base = (process.env.TAVILY_BASE_URL || "https://api.tavily.com").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/search`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: opts.max ?? 8, ...(opts.timeRange ? { time_range: opts.timeRange } : {}), ...(opts.domains?.length ? { include_domains: opts.domains } : {}) }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new SourceError("Could not reach Tavily for web search.");
  }
  if (res.status === 401 || res.status === 403) throw new SourceError("Tavily rejected the key. Check it in Settings.");
  if (res.status === 429 || res.status === 432 || res.status === 433) throw new SourceError("Tavily's search limit for this month is used up. It resets monthly, or upgrade the Tavily plan.");
  if (!res.ok) throw new SourceError(`Tavily returned an error (${res.status}).`);
  const json = (await res.json()) as { results?: { title?: string; url?: string; content?: string; published_date?: string }[] };
  return (json.results ?? []).filter((r) => r.url).map((r) => ({ title: r.title ?? "", url: r.url!, content: (r.content ?? "").slice(0, 1200), published: r.published_date }));
}

/** OpenStreetMap tags for each business category the owner can pick. */
export const PLACE_CATEGORIES: Record<string, { label: string; filters: string[] }> = {
  real_estate: { label: "Real estate agents and builders", filters: ['["office"="estate_agent"]', '["office"="construction_company"]', '["craft"="builder"]'] },
  school: { label: "Schools, colleges and coaching", filters: ['["amenity"="school"]', '["amenity"="college"]', '["amenity"="training"]'] },
  clinic: { label: "Clinics, doctors and dentists", filters: ['["amenity"="clinic"]', '["amenity"="doctors"]', '["amenity"="dentist"]', '["healthcare"="clinic"]'] },
  hospital: { label: "Hospitals", filters: ['["amenity"="hospital"]'] },
  hotel: { label: "Hotels and guest houses", filters: ['["tourism"="hotel"]', '["tourism"="guest_house"]', '["tourism"="resort"]'] },
  restaurant: { label: "Restaurants and cafes", filters: ['["amenity"="restaurant"]', '["amenity"="cafe"]'] },
  furniture: { label: "Furniture and home decor shops", filters: ['["shop"="furniture"]', '["shop"="interior_decoration"]', '["shop"="kitchen"]'] },
  car: { label: "Car and bike showrooms", filters: ['["shop"="car"]', '["shop"="motorcycle"]'] },
  jewellery: { label: "Jewellery shops", filters: ['["shop"="jewelry"]'] },
  gym: { label: "Gyms and fitness centres", filters: ['["leisure"="fitness_centre"]'] },
  salon: { label: "Salons and beauty", filters: ['["shop"="hairdresser"]', '["shop"="beauty"]'] },
  factory: { label: "Factories and industries", filters: ['["man_made"="works"]', '["landuse"="industrial"]["name"]'] },
};

export type Place = { osmId: string; name: string; website: string | null; email: string | null; phone: string | null; address: string; category: string };

const UA = { "user-agent": "PlinkmindGrowth/1.0 (self-hosted marketing tool; contact via site)" };

/** Finds the OpenStreetMap area for a place name such as "Raipur, Chhattisgarh". */
async function areaId(place: string): Promise<number> {
  const base = (process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/search?${new URLSearchParams({ q: place, format: "jsonv2", limit: "5" })}`, { headers: UA, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new SourceError("Could not reach OpenStreetMap to find the place.");
  }
  if (!res.ok) throw new SourceError(`OpenStreetMap could not look up "${place}" (${res.status}).`);
  const rows = (await res.json()) as { osm_type?: string; osm_id?: number }[];
  const rel = rows.find((r) => r.osm_type === "relation" && r.osm_id);
  if (!rel) throw new SourceError(`OpenStreetMap does not know "${place}" as an area. Write it as "City, State", for example "Raipur, Chhattisgarh".`);
  return 3600000000 + rel.osm_id!;
}

const tag = (t: Record<string, string>, ...keys: string[]) => keys.map((k) => t[k]?.trim()).find(Boolean) ?? null;

/** Businesses of one category in one place, from OpenStreetMap. Free, with no key. Only named ones are returned. */
export async function findPlaces(place: string, category: string, limit = 150): Promise<Place[]> {
  const cat = PLACE_CATEGORIES[category];
  if (!cat) throw new SourceError(`Unknown business category "${category}".`);
  const area = await areaId(place);
  const query = `[out:json][timeout:60];area(${area})->.a;(${cat.filters.map((f) => `nwr${f}["name"](area.a);`).join("")});out center tags ${limit};`;
  const base = (process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(base, { method: "POST", headers: { ...UA, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(90000) });
  } catch {
    throw new SourceError("Could not reach OpenStreetMap's business search (Overpass).");
  }
  if (res.status === 429 || res.status === 504) throw new SourceError("OpenStreetMap's business search is busy. It will be tried again on the next run.");
  if (!res.ok) throw new SourceError(`OpenStreetMap's business search returned an error (${res.status}).`);
  const json = (await res.json()) as { elements?: { type: string; id: number; tags?: Record<string, string> }[] };
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const el of json.elements ?? []) {
    const t = el.tags ?? {};
    if (!t.name) continue;
    const key = `${t.name.toLowerCase()}|${(t["addr:street"] ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let website = tag(t, "website", "contact:website", "url");
    if (website && !/^https?:\/\//i.test(website)) website = `http://${website}`;
    out.push({
      osmId: `${el.type}/${el.id}`,
      name: t.name,
      website,
      email: tag(t, "email", "contact:email"),
      phone: tag(t, "phone", "contact:phone", "contact:mobile"),
      address: tag(t, "addr:full") ?? [t["addr:housenumber"], t["addr:street"], t["addr:suburb"], t["addr:city"]].filter(Boolean).join(", "),
      category,
    });
  }
  return out;
}
