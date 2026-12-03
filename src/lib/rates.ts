import { unstable_cache } from "next/cache";
import { WARDS, WARD_BY_JA, BASELINE_DATE } from "@/data/wardInfo";
import { LAYOUTS, type Layout, type RatesPayload, type WardRates } from "@/lib/types";

/** Refresh live market data at most once per day */
export const REFRESH_SECONDS = 60 * 60 * 24;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/** Minimum wards a parse must yield before we trust a live source */
const MIN_WARDS = 20;

/** Pauses before the second and third attempt at a page */
const RETRY_DELAYS_MS = [800, 2500];

/**
 * Fetch a page, retrying a couple of times. LIFULL HOME'S intermittently
 * answers a perfectly good request with an empty HTTP 202 bot-challenge and
 * serves the real page on the next try; with a single attempt per day, one
 * unlucky response cost the whole day's cross-check.
 *
 * Deliberately `no-store`: the assembled payload is already cached for a day
 * by unstable_cache below, so this adds no upstream traffic, and Next's fetch
 * cache would otherwise hold on to the 202 and hand it back to the retries.
 */
async function fetchHtml(url: string): Promise<string | null> {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt - 1]));
    }
    try {
      const res = await fetch(url, {
        headers: { "user-agent": UA, "accept-language": "ja,en;q=0.8" },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      // Only a real 200 counts; anything else is worth another attempt
      if (res.status === 200) return await res.text();
    } catch {
      // network error or timeout: fall through to the next attempt
    }
  }
  return null;
}

/** Extract 「◯◯区 … N.N万円」 pairs from a market-rate page (used for HOME'S) */
function parseWardPrices(html: string): Map<string, number> {
  const out = new Map<string, number>();
  // Allow markup between the number and 万円 (HOME'S wraps the digits in a span)
  const re =
    /([一-鿿]+区)[\s\S]{0,250}?([0-9]+(?:\.[0-9]+)?)\s*(?:<\/span>)?\s*万円/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const ward = WARD_BY_JA[m[1]];
    if (ward && !out.has(ward.id)) {
      out.set(ward.id, Math.round(parseFloat(m[2]) * 10000));
    }
  }
  return out;
}

/** SUUMO's layout bucket names, mapped onto ours */
const SUUMO_BUCKETS: Record<string, Layout> = {
  ワンルーム: "1R",
  "1K/1DK": "1K",
  "1LDK/2K/2DK": "1LDK",
  "2LDK/3K/3DK": "2LDK",
};

/** Plausible monthly rent for a Tokyo ward average, in yen. Anything outside is a parse error. */
const MIN_RENT = 30_000;
const MAX_RENT = 1_500_000;

type SuumoRents = Map<string, Partial<Record<Layout, number>>>;

/** One building type's series: municipality -> layout cells */
function readSeries(series: unknown): SuumoRents {
  const out: SuumoRents = new Map();
  if (!series || typeof series !== "object") return out;
  for (const entry of Object.values(series as Record<string, unknown>)) {
    const e = entry as { name?: unknown; data?: unknown };
    if (typeof e?.name !== "string" || !Array.isArray(e.data)) continue;
    const ward = WARD_BY_JA[e.name];
    if (!ward) continue; // the series also covers the Tama cities and islands

    const rents: Partial<Record<Layout, number>> = {};
    for (const cell of e.data as { name?: unknown; val?: unknown }[]) {
      const layout =
        typeof cell?.name === "string" ? SUUMO_BUCKETS[cell.name] : undefined;
      // Buckets with too few listings are published as "-"
      if (!layout || typeof cell.val !== "number") continue;
      const yen = Math.round(cell.val * 10000);
      if (yen >= MIN_RENT && yen <= MAX_RENT) rents[layout] = yen;
    }
    out.set(ward.id, rents);
  }
  return out;
}

export interface SuumoMatrix {
  mansion: SuumoRents;
  apartment: SuumoRents;
}

/**
 * SUUMO 賃貸相場 for Tokyo. The page embeds its sortable table as JSON
 * (#js-sortMatrix-data): for each building type, every municipality's average
 * rent in five layout buckets. Every figure we serve is one SUUMO measured for
 * that ward, layout and building type — nothing is scaled or inferred.
 *
 * The mansion series decides whether the source is trusted at all; the
 * apartment series rides along and may be sparse.
 *
 * Exported for the parser's own sanity checks; not used elsewhere.
 */
export function parseSuumoMatrix(html: string): SuumoMatrix | null {
  const m = html.match(
    /<script id="js-sortMatrix-data" type="application\/json">\s*([\s\S]*?)\s*<\/script>/
  );
  if (!m) return null;

  let matrix: { mansion?: unknown; apartment?: unknown };
  try {
    matrix = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (!matrix || typeof matrix !== "object") return null;

  const mansion = readSeries(matrix.mansion);
  // Trust the source only if it covers nearly every ward with a 1K figure
  const covered = [...mansion.values()].filter((r) => r["1K"] != null).length;
  if (covered < MIN_WARDS) return null;

  return { mansion, apartment: readSeries(matrix.apartment) };
}

async function fetchSuumo(): Promise<SuumoMatrix | null> {
  const html = await fetchHtml("https://suumo.jp/chintai/soba/tokyo/");
  return html ? parseSuumoMatrix(html) : null;
}

/**
 * LIFULL HOME'S 家賃相場 for Tokyo — per-ward aggregate average across
 * layouts. Used as a cross-check figure shown in the UI.
 */
async function fetchHomesAverage(): Promise<Map<string, number> | null> {
  const html = await fetchHtml(
    "https://www.homes.co.jp/chintai/tokyo/city/price/"
  );
  if (!html) return null;
  const parsed = parseWardPrices(html);
  return parsed.size >= MIN_WARDS ? parsed : null;
}

/**
 * Assemble per-ward rates. Each layout takes SUUMO's live measured average for
 * that layout; a layout SUUMO did not publish today (or a failed fetch) falls
 * back to the baseline snapshot for that one cell, and is reported as such.
 */
async function assembleRates(): Promise<RatesPayload> {
  const [suumo, homes] = await Promise.all([fetchSuumo(), fetchHomesAverage()]);

  const liveSources: string[] = [];
  if (suumo) liveSources.push("SUUMO");
  if (homes) liveSources.push("LIFULL HOME'S");

  const rates: WardRates[] = WARDS.map((w) => {
    const live = suumo?.mansion.get(w.id) ?? {};
    const rents = {} as Record<Layout, number>;
    const liveLayouts: Layout[] = [];
    for (const layout of LAYOUTS) {
      const v = live[layout];
      if (v != null) {
        rents[layout] = v;
        liveLayouts.push(layout);
      } else {
        rents[layout] = w.baseline[layout];
      }
    }
    return {
      wardId: w.id,
      rents,
      liveLayouts,
      apartmentRents: suumo?.apartment.get(w.id) ?? {},
      homesAverage: homes?.get(w.id),
    };
  });

  return {
    source: suumo ? "live" : "baseline",
    liveSources,
    updatedAt: suumo ? new Date().toISOString() : `${BASELINE_DATE}T00:00:00Z`,
    refreshSeconds: REFRESH_SECONDS,
    rates,
  };
}

/**
 * Daily-cached market rates. The whole assembled payload is cached for 24h
 * so every visitor sees the same day's figures and upstream sites are hit
 * at most once per day per source.
 */
export const getMarketRates = unstable_cache(assembleRates, ["market-rates-v3"], {
  revalidate: REFRESH_SECONDS,
});
