"use client";

import { useMemo, useState } from "react";
import WardMap from "@/components/WardMap";
import { WARD_BY_ID } from "@/data/wardInfo";
import {
  calculateMoveInCost,
  DEFAULTS,
  estimateManagementFee,
  type CalcInput,
  type LineItem,
} from "@/lib/costEngine";
import { formatMan, formatYen } from "@/lib/format";
import { useLocale } from "@/lib/i18n";
import { STRINGS, type Strings } from "@/lib/strings";
import {
  BUILDING_TYPES,
  LAYOUTS,
  type BuildingType,
  type Layout,
  type RatesPayload,
  type WardRates,
} from "@/lib/types";

/** A ward's average for one layout and building type, if SUUMO published one */
function rentFor(
  r: WardRates | undefined,
  layout: Layout,
  building: BuildingType
): number | undefined {
  if (!r) return undefined;
  return building === "mansion" ? r.rents[layout] : r.apartmentRents?.[layout];
}

/** A full, real calendar date in yyyy-mm-dd form */
function isCompleteDate(v: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + "T00:00:00").getTime())
  );
}

function todayPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  // Format from local parts. toISOString() converts to UTC first, which lands
  // on the wrong calendar day for anyone whose offset has pushed them into a
  // different date than UTC — a day early in Tokyo (UTC+9) in the morning,
  // a day late in the Americas in the evening.
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const CATEGORY_STYLE = {
  refundable: {
    cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300",
    bar: "#34d399",
  },
  prepaid: {
    cls: "bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300",
    bar: "#38bdf8",
  },
  gone: {
    cls: "bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300",
    bar: "#fb7185",
  },
} as const;

function categoryLabel(t: Strings, c: keyof typeof CATEGORY_STYLE): string {
  return c === "refundable"
    ? t.catRefundable
    : c === "prepaid"
      ? t.catPrepaid
      : t.catGone;
}

export default function CostExplorer({
  initialRates,
}: {
  initialRates: RatesPayload;
}) {
  const { locale } = useLocale();
  const t = STRINGS[locale];

  const [layout, setLayout] = useState<Layout>("1K");
  const [building, setBuilding] = useState<BuildingType>("mansion");
  /** True once the user has typed their own rent or management fee */
  const [edited, setEdited] = useState(false);
  /** The typed figures a ward/layout/building change just overwrote, if any */
  const [replaced, setReplaced] = useState<{
    rent: number;
    managementFee: number;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>("nakano");

  // Seed both fields from the same starting rent, so the management fee is
  // never an estimate for a different figure than the one shown beside it.
  const initialRent =
    initialRates.rates.find((r) => r.wardId === "nakano")?.rents["1K"] ?? 90000;
  const [rent, setRent] = useState<number>(initialRent);
  const [managementFee, setManagementFee] = useState<number>(
    estimateManagementFee(initialRent)
  );
  const [moveInDate, setMoveInDate] = useState<string>(todayPlus(30));
  // The last complete date entered. A date input reports "" while it is being
  // cleared or retyped; the engine used to read that as "the 1st of this
  // month" and quietly recalculate. The total stays on this until a full date
  // is back.
  const [validDate, setValidDate] = useState<string>(moveInDate);
  const dateMissing = moveInDate !== validDate;
  const [shikikinMonths, setShikikinMonths] = useState(DEFAULTS.shikikinMonths);
  const [reikinMonths, setReikinMonths] = useState(DEFAULTS.reikinMonths);
  const [agencyFeeMonths, setAgencyFeeMonths] = useState(
    DEFAULTS.agencyFeeMonths
  );
  const [guarantorRate, setGuarantorRate] = useState(DEFAULTS.guarantorRate);
  const [fireInsurance, setFireInsurance] = useState(DEFAULTS.fireInsurance);
  const [keyExchange, setKeyExchange] = useState(DEFAULTS.keyExchange);
  const [sanitization, setSanitization] = useState(0);
  const [supportService, setSupportService] = useState(DEFAULTS.supportService);
  const [openItem, setOpenItem] = useState<string | null>(null);

  const rentByWard = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of initialRates.rates) {
      // A ward with no published figure is left out, and drawn as "no data"
      const v = rentFor(r, layout, building);
      if (v != null) out[r.wardId] = v;
    }
    return out;
  }, [initialRates, layout, building]);

  // Apartment figures are live-only; without them the toggle has nothing to show
  const hasApartmentData = useMemo(
    () =>
      initialRates.rates.some(
        (r) => Object.keys(r.apartmentRents ?? {}).length > 0
      ),
    [initialRates]
  );

  const selectWard = (
    wardId: string,
    nextLayout?: Layout,
    nextBuilding?: BuildingType
  ) => {
    const ly = nextLayout ?? layout;
    const avg = rentFor(
      initialRates.rates.find((r) => r.wardId === wardId),
      ly,
      nextBuilding ?? building
    );
    // Picking a ward with no published figure would retitle the total with
    // that ward while the rent still belonged to the previous one.
    if (avg == null && wardId !== selected) return;
    setSelected(wardId);
    if (avg) {
      // Loading an average is the point of picking a ward, so it goes ahead —
      // but if it lands on figures the user typed, keep them one click away.
      const nextFee = estimateManagementFee(avg);
      setReplaced(
        edited && (rent !== avg || managementFee !== nextFee)
          ? { rent, managementFee }
          : null
      );
      setEdited(false);
      setRent(avg);
      setManagementFee(nextFee);
    }
  };

  const undoReplace = () => {
    if (!replaced) return;
    setRent(replaced.rent);
    setManagementFee(replaced.managementFee);
    setEdited(true);
    setReplaced(null);
  };

  const switchLayout = (ly: Layout) => {
    setLayout(ly);
    if (selected) selectWard(selected, ly);
  };

  const switchBuilding = (b: BuildingType) => {
    setBuilding(b);
    if (selected) selectWard(selected, layout, b);
  };

  const input: CalcInput = {
    rent,
    managementFee,
    shikikinMonths,
    reikinMonths,
    agencyFeeMonths,
    guarantorRate,
    fireInsurance,
    keyExchange,
    moveInDate: validDate,
    sanitization,
    supportService,
  };
  const inputKey = JSON.stringify(input);
  const result = useMemo(
    () => calculateMoveInCost(input),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inputKey]
  );

  // "Lean" scenario: everything realistically negotiable pushed to its floor
  const lean = useMemo(
    () =>
      calculateMoveInCost({
        ...input,
        reikinMonths: 0,
        // Every override here must be a floor, never a raise. The agency fee
        // is the one a user can already set below this benchmark ("Zero
        // (direct/online agency)"), and assigning 0.5 flat billed them for
        // half a month they had removed — which made the "best case" land
        // above the total it was being compared against.
        agencyFeeMonths: Math.min(input.agencyFeeMonths, 0.5),
        fireInsurance: Math.min(input.fireInsurance, 8000),
        sanitization: 0,
        supportService: 0,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inputKey]
  );
  const savings = result.total - lean.total;

  // Whole-number shares of the total that add up to exactly 100: round down,
  // then hand the leftover points to the largest remainders. Rounding each
  // share on its own can print 34 + 33 + 34 = 101.
  const shares = useMemo(() => {
    const parts = {
      refundable: result.refundable,
      prepaid: result.prepaid,
      gone: result.gone,
    };
    const keys = Object.keys(parts) as (keyof typeof parts)[];
    const out = { refundable: 0, prepaid: 0, gone: 0 };
    if (result.total <= 0) return out;
    const exact = keys.map((k) => (parts[k] / result.total) * 100);
    keys.forEach((k, i) => (out[k] = Math.floor(exact[i])));
    let left = 100 - keys.reduce((n, k) => n + out[k], 0);
    const order = keys
      .map((k, i) => ({ k, frac: exact[i] - Math.floor(exact[i]) }))
      .sort((a, b) => b.frac - a.frac);
    for (const { k } of order) {
      if (left-- <= 0) break;
      out[k] += 1;
    }
    return out;
  }, [result.refundable, result.prepaid, result.gone, result.total]);

  const selectedWardInfo = selected ? WARD_BY_ID[selected] : null;
  const selectedRates = selected
    ? initialRates.rates.find((r) => r.wardId === selected)
    : null;

  const updated = new Date(initialRates.updatedAt);
  const dateLocale = locale === "ja" ? "ja-JP" : "en-US";

  return (
    <div className="grid gap-8 lg:grid-cols-[1.05fr_1fr]">
      {/* ── Left: map ─────────────────────────────────────────── */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">
            {t.mapHeading}{" "}
            <span className="block text-sm font-normal text-slate-500 dark:text-slate-400 sm:inline">
              {t.mapSub}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {hasApartmentData && (
              <div
                role="group"
                aria-label={t.buildingGroupLabel}
                className="flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700"
              >
                {BUILDING_TYPES.map((b) => (
                  <button
                    key={b}
                    type="button"
                    aria-pressed={building === b}
                    title={t.buildingHints[b]}
                    onClick={() => switchBuilding(b)}
                    className={`rounded-md px-3 py-2 font-medium transition-colors sm:px-2.5 sm:py-1 ${
                      building === b
                        ? "bg-indigo-600 text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    {t.buildingLabels[b]}
                  </button>
                ))}
              </div>
            )}
            <div
              role="group"
              aria-label={t.layoutGroupLabel}
              className="flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700"
            >
              {LAYOUTS.map((ly) => (
                <button
                  key={ly}
                  type="button"
                  aria-pressed={layout === ly}
                  onClick={() => switchLayout(ly)}
                  className={`rounded-md px-3 py-2 font-medium transition-colors sm:px-2.5 sm:py-1 ${
                    layout === ly
                      ? "bg-indigo-600 text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {ly}
                </button>
              ))}
            </div>
          </div>
        </div>

        <WardMap
          rents={rentByWard}
          layout={layout}
          building={building}
          selected={selected}
          onSelect={selectWard}
        />

        {/* data freshness */}
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
          <div className="flex items-start gap-2">
            <span
              aria-hidden
              className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${
                initialRates.source === "live"
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            {initialRates.source === "live" ? (
              <span>
                <strong className="text-slate-700 dark:text-slate-200">
                  {t.liveData}
                </strong>{" "}
                {t.liveFrom(
                  initialRates.liveSources.join(" + "),
                  updated.toLocaleDateString(dateLocale, {
                    month: "short",
                    day: "numeric",
                  })
                )}
              </span>
            ) : (
              <span>
                <strong className="text-slate-700 dark:text-slate-200">
                  {t.baselineData}
                </strong>{" "}
                {t.baselineFrom(
                  updated.toLocaleDateString(dateLocale, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                )}
              </span>
            )}
          </div>
          <p className="mt-1">
            {t.dataExplain}{" "}
            {selectedRates?.homesAverage && selectedWardInfo && (
              <>
                {t.crossCheck(
                  locale === "ja"
                    ? selectedWardInfo.nameJa
                    : selectedWardInfo.nameEn
                )}{" "}
                <strong>{formatMan(selectedRates.homesAverage)}</strong>
              </>
            )}
          </p>
        </div>
      </section>

      {/* ── Right: calculator ─────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-lg font-semibold">
          {t.calcHeading}{" "}
          <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
            {t.calcSub}
          </span>
        </h2>

        {/* inputs */}
        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <label className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.rentLabel}
            </span>
            <div className="flex items-center rounded-lg border border-slate-300 bg-white px-2 focus-within:ring-2 focus-within:ring-indigo-400 dark:border-slate-600 dark:bg-slate-800">
              <span className="text-slate-500 dark:text-slate-400">¥</span>
              <input
                type="number"
                step={1000}
                min={0}
                value={rent}
                onChange={(e) => {
                    setRent(Math.max(0, Number(e.target.value) || 0));
                    setEdited(true);
                    setReplaced(null);
                  }}
                className="w-full bg-transparent px-1 py-1.5 outline-none"
              />
                {/* Listings quote rent in 万 (ten-thousands), so show the figure
                    the way the user will meet it on SUUMO or at an agency. */}
                <span
                  aria-hidden
                  className="shrink-0 pl-1 text-xs tabular-nums text-slate-500 dark:text-slate-400"
                >
                  {formatMan(rent)}円
                </span>
            </div>
          </label>
          <label className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.mgmtLabel}
            </span>
            <div className="flex items-center rounded-lg border border-slate-300 bg-white px-2 focus-within:ring-2 focus-within:ring-indigo-400 dark:border-slate-600 dark:bg-slate-800">
              <span className="text-slate-500 dark:text-slate-400">¥</span>
              <input
                type="number"
                step={1000}
                min={0}
                value={managementFee}
                onChange={(e) => {
                  setManagementFee(Math.max(0, Number(e.target.value) || 0));
                  setEdited(true);
                  setReplaced(null);
                }}
                className="w-full bg-transparent px-1 py-1.5 outline-none"
              />
            </div>
          </label>
          {replaced && (
            <p
              role="status"
              className="col-span-1 -mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-900/30 dark:text-amber-100 sm:col-span-2"
            >
              <span>{t.replacedNotice(formatYen(replaced.rent))}</span>
              <button
                type="button"
                onClick={undoReplace}
                className="font-semibold underline underline-offset-2"
              >
                {t.undo}
              </button>
            </p>
          )}
          <label className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.dateLabel}
            </span>
            <input
              type="date"
              value={moveInDate}
              aria-invalid={dateMissing}
              aria-describedby={dateMissing ? "move-in-date-note" : undefined}
              onChange={(e) => {
                const v = e.target.value;
                setMoveInDate(v);
                if (isCompleteDate(v)) setValidDate(v);
              }}
              className={`w-full rounded-lg border bg-white px-2 py-1.5 outline-none focus:ring-2 focus:ring-indigo-400 dark:bg-slate-800 ${
                dateMissing
                  ? "border-amber-500"
                  : "border-slate-300 dark:border-slate-600"
              }`}
            />
            {dateMissing && (
              <span
                id="move-in-date-note"
                role="status"
                className="mt-1 block text-xs text-amber-800 dark:text-amber-200"
              >
                {t.dateMissing(
                  new Date(validDate + "T00:00:00").toLocaleDateString(
                    locale === "ja" ? "ja-JP" : "en-US",
                    { year: "numeric", month: "short", day: "numeric" }
                  )
                )}
              </span>
            )}
          </label>
          <label className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.guarantorLabel}
            </span>
            <select
              value={guarantorRate}
              onChange={(e) => setGuarantorRate(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 outline-none focus:ring-2 focus:ring-indigo-400 dark:border-slate-600 dark:bg-slate-800"
            >
              {(["0.5", "1", "0.3", "0"] as const).map((v) => (
                <option key={v} value={v}>
                  {t.guarantorOptions[v]}
                </option>
              ))}
            </select>
          </label>

          <MonthsPicker
            label={t.shikikinLabel}
            suffix={t.monthsSuffix}
            value={shikikinMonths}
            onChange={setShikikinMonths}
          />
          <MonthsPicker
            label={t.reikinLabel}
            suffix={t.monthsSuffix}
            value={reikinMonths}
            onChange={setReikinMonths}
          />

          <label className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.agencyLabel}
            </span>
            <select
              value={agencyFeeMonths}
              onChange={(e) => setAgencyFeeMonths(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 outline-none focus:ring-2 focus:ring-indigo-400 dark:border-slate-600 dark:bg-slate-800"
            >
              {(["1", "0.5", "0"] as const).map((v) => (
                <option key={v} value={v}>
                  {t.agencyOptions[v]}
                </option>
              ))}
            </select>
          </label>

          <div className="col-span-1">
            <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.addonsLabel}
            </span>
            <div className="flex flex-col gap-0.5 text-xs">
              <label className="flex items-center gap-2 py-1.5">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-indigo-600"
                  checked={sanitization > 0}
                  onChange={(e) =>
                    setSanitization(e.target.checked ? DEFAULTS.sanitization : 0)
                  }
                />
                {t.sanitizationAddon}
              </label>
              <label className="flex items-center gap-2 py-1.5">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-indigo-600"
                  checked={supportService > 0}
                  onChange={(e) =>
                    setSupportService(
                      e.target.checked ? DEFAULTS.supportService : 0
                    )
                  }
                />
                {t.supportAddon}
              </label>
            </div>
          </div>
        </div>

        {/* total */}
        <div className="mt-5 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 p-5 text-white shadow-lg">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <div className="text-xs uppercase tracking-wider text-indigo-100">
                {t.totalLabel}
                {selectedWardInfo &&
                  ` · ${locale === "ja" ? selectedWardInfo.nameJa : selectedWardInfo.nameEn}`}
              </div>
              <div className="text-4xl font-bold tabular-nums">
                {formatYen(result.total)}
              </div>
            </div>
            <div className="text-right text-sm text-indigo-100">
              {/* With no rent there is no multiple to state */}
              {rent > 0 && (
                <>
                  {t.monthsOfRent(result.totalMonthsOfRent.toFixed(1))}
                  <br />
                  <span className="text-xs text-indigo-100">
                    {t.negotiatedMultiple(lean.totalMonthsOfRent.toFixed(1))}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* stacked composition bar */}
          <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-white/20">
            {(["refundable", "prepaid", "gone"] as const).map((c) => {
              const v =
                c === "refundable"
                  ? result.refundable
                  : c === "prepaid"
                    ? result.prepaid
                    : result.gone;
              return (
                <div
                  key={c}
                  style={{
                    // an empty calculation must not produce NaN% widths
                    width: `${result.total > 0 ? (v / result.total) * 100 : 0}%`,
                    background: CATEGORY_STYLE[c].bar,
                  }}
                />
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-indigo-100">
            {(["refundable", "prepaid", "gone"] as const).map((c) => {
              const v =
                c === "refundable"
                  ? result.refundable
                  : c === "prepaid"
                    ? result.prepaid
                    : result.gone;
              return (
                <span key={c}>
                  <span
                    className="mr-1 inline-block h-2 w-2 rounded-full"
                    style={{ background: CATEGORY_STYLE[c].bar }}
                  />
                  {categoryLabel(t, c)} {formatYen(v)}
                  {result.total > 0 && (
                    <span className="ml-1 tabular-nums opacity-80">
                      {shares[c]}%
                    </span>
                  )}
                </span>
              );
            })}
          </div>

          {savings > 1000 && (
            <div className="mt-3 rounded-lg bg-white/15 px-3 py-2 text-xs">
              {t.leanTip}{" "}
              <strong className="tabular-nums">{formatYen(lean.total)}</strong>{" "}
              {t.leanSaving}{" "}
              <strong className="tabular-nums">{formatYen(savings)}</strong>
              {locale === "ja" ? "。" : "."}
            </div>
          )}
        </div>

        {/* line items */}
        <ul className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-700/60 dark:border-slate-700 dark:bg-slate-800/60">
          {result.items.map((item) => (
            <LineItemRow
              key={item.key}
              item={item}
              t={t}
              locale={locale}
              proratedDays={result.proratedDays}
              daysInMonth={result.daysInMonth}
              open={openItem === item.key}
              onToggle={() =>
                setOpenItem(openItem === item.key ? null : item.key)
              }
            />
          ))}
        </ul>
        <p className="mt-2 text-right text-xs text-slate-500 dark:text-slate-400">
          {t.itemsFootnote(result.proratedDays, result.daysInMonth)}
        </p>
      </section>
    </div>
  );
}

function MonthsPicker({
  label,
  suffix,
  value,
  onChange,
}: {
  label: string;
  suffix: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="col-span-1">
      <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <div
        role="group"
        aria-label={label}
        className="flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-600"
      >
        {[0, 0.5, 1, 2].map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={value === m}
            onClick={() => onChange(m)}
            className={`flex-1 rounded-md px-1 py-2 text-xs font-medium transition-colors sm:py-1 ${
              value === m
                ? "bg-indigo-600 text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            {m}
            {suffix}
          </button>
        ))}
      </div>
    </div>
  );
}

function LineItemRow({
  item,
  t,
  locale,
  proratedDays,
  daysInMonth,
  open,
  onToggle,
}: {
  item: LineItem;
  t: Strings;
  locale: "en" | "ja";
  proratedDays: number;
  daysInMonth: number;
  open: boolean;
  onToggle: () => void;
}) {
  const style = CATEGORY_STYLE[item.category];
  const text = t.fees[item.key];
  const detail = text?.detail
    .replace("{days}", String(proratedDays))
    .replace("{total}", String(daysInMonth));

  const primary = locale === "ja" ? item.nameJa : item.nameEn;
  const secondary = locale === "ja" ? item.nameEn : item.nameJa;

  return (
    <li>
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-700/40"
        aria-expanded={open}
      >
        <div className="min-w-0 flex-1 break-keep">
          <span className="font-medium">{primary}</span>{" "}
          <span className="text-xs text-slate-500 dark:text-slate-400">{secondary}</span>
          {/* The pill below is sm:inline only, so without this the category —
              whether the money comes back — is invisible on a phone. */}
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 sm:hidden">
            {categoryLabel(t, item.category)}
          </span>
        </div>
        <span
          className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium sm:inline ${style.cls}`}
        >
          {categoryLabel(t, item.category)}
        </span>
        <span className="shrink-0 font-mono tabular-nums">
          {formatYen(item.amount)}
        </span>
        <span
          className={`text-slate-500 transition-transform dark:text-slate-400 ${open ? "rotate-90" : ""}`}
        >
          ›
        </span>
      </button>
      {open && text && (
        <div className="space-y-2 px-4 pb-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          <p>{detail}</p>
          {text.negotiation && (
            <p className="rounded-lg bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
              <strong>{t.negotiatePrefix}</strong> {text.negotiation}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
