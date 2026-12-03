/**
 * Layout buckets, matching the ones SUUMO publishes market averages for.
 * Each is a measured figure — none is derived from another.
 */
export type Layout = "1R" | "1K" | "1LDK" | "2LDK";

export const LAYOUTS: Layout[] = ["1R", "1K", "1LDK", "2LDK"];

export const LAYOUT_LABELS: Record<Layout, string> = {
  "1R": "Studio, no separate kitchen",
  "1K": "1K / 1DK",
  "1LDK": "1LDK / 2K / 2DK",
  "2LDK": "2LDK / 3K / 3DK",
};

/**
 * マンション (mansion): a concrete or steel-frame apartment building.
 * アパート (apartment): a wood or light-steel-frame one, usually two storeys
 * and noticeably cheaper. Listing sites report the two separately.
 */
export type BuildingType = "mansion" | "apartment";

export const BUILDING_TYPES: BuildingType[] = ["mansion", "apartment"];

export interface WardInfo {
  id: string;
  nameEn: string;
  nameJa: string;
  blurb: string;
  blurbJa: string;
  access: string;
  accessJa: string;
  /** Baseline average monthly rent in yen, by layout */
  baseline: Record<Layout, number>;
}

/** Per-ward market rates served by /api/rates */
export interface WardRates {
  wardId: string;
  /** Average monthly rent in yen, by layout */
  rents: Record<Layout, number>;
  /** Layouts whose figure came from today's live fetch rather than the baseline snapshot */
  liveLayouts: Layout[];
  /**
   * Live averages for wood-frame apartments. No baseline exists for these, so
   * a layout is simply absent when SUUMO has too few listings to publish one
   * or when the live fetch failed.
   */
  apartmentRents: Partial<Record<Layout, number>>;
  /** Cross-check aggregate average from LIFULL HOME'S in yen, if available */
  homesAverage?: number;
}

export type RatesSource = "live" | "baseline";

export interface RatesPayload {
  source: RatesSource;
  /** Which upstream sites responded on the last refresh */
  liveSources: string[];
  /** ISO timestamp of when this data was assembled */
  updatedAt: string;
  /** Data refreshes at most once per this many seconds */
  refreshSeconds: number;
  rates: WardRates[];
}
