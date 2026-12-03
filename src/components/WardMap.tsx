"use client";

import { useMemo, useState } from "react";
import wardGeo from "@/data/tokyoWards.json";
import { WARD_BY_ID } from "@/data/wardInfo";
import { useLocale } from "@/lib/i18n";
import { STRINGS } from "@/lib/strings";
import type { BuildingType, Layout } from "@/lib/types";
import { formatMan } from "@/lib/format";

interface WardShape {
  id: string;
  nameEn: string;
  nameJa: string;
  path: string;
  cx: number;
  cy: number;
}

interface Props {
  /** rent in yen per wardId for the currently selected layout */
  rents: Record<string, number>;
  layout: Layout;
  building: BuildingType;
  selected: string | null;
  onSelect: (wardId: string) => void;
}

/** Interpolate a sequential blue→indigo scale by t ∈ [0,1] */
function scaleColor(t: number): string {
  const h = 210 + t * 30;
  const s = 45 + t * 40;
  const l = 88 - t * 55;
  return `hsl(${h} ${s}% ${l}%)`;
}

export default function WardMap({
  rents,
  layout,
  building,
  selected,
  onSelect,
}: Props) {
  const shapes = (wardGeo as { viewBox: string; wards: WardShape[] }).wards;
  const viewBox = (wardGeo as { viewBox: string }).viewBox;
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const { locale } = useLocale();
  const t9 = STRINGS[locale];

  const [min, max] = useMemo(() => {
    const vals = Object.values(rents);
    return [Math.min(...vals), Math.max(...vals)];
  }, [rents]);

  const t = (wardId: string) => {
    const v = rents[wardId];
    if (v == null || max === min) return 0.5;
    // Linear, so a ward's colour sits exactly where the legend says its rent
    // does. (A square-root curve used to spread the cheap wards apart, but it
    // painted them up to 25 points further along the scale than their value.)
    return (v - min) / (max - min);
  };

  const active = hovered ?? focused ?? selected;
  const activeWard = active ? WARD_BY_ID[active] : null;

  return (
    <div className="relative">
      <svg
        viewBox={viewBox}
        role="group"
        aria-label={t9.mapAriaLabel}
        // Capped between sm and lg: the map is near-square, so at tablet width
        // an uncapped one filled the whole first screen and pushed the
        // calculator out of view.
        className="mx-auto block h-auto w-full max-w-md select-none lg:max-w-none"
      >
        {shapes.map((w) => {
          const isActive = w.id === selected;
          const isHover = w.id === hovered;
          const isFocus = w.id === focused;
          const rent = rents[w.id];
          const wardName = locale === "ja" ? w.nameJa : w.nameEn;
          return (
            <path
              key={w.id}
              d={w.path}
              // No published figure: a neutral grey, never a colour off the scale
              fill={rent != null ? scaleColor(t(w.id)) : "#94a3b8"}
              fillOpacity={rent != null ? 1 : 0.35}
              stroke={isActive || isFocus ? "#f59e0b" : "#ffffff"}
              strokeWidth={isActive || isFocus ? 3 : isHover ? 2 : 1}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              aria-pressed={isActive}
              aria-label={
                rent != null
                  ? `${wardName} ${formatMan(rent)}`
                  : `${wardName} — ${t9.noData}`
              }
              onMouseEnter={() => setHovered(w.id)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setFocused(w.id)}
              onBlur={() => setFocused(null)}
              onClick={() => onSelect(w.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  // Space would otherwise scroll the page as well
                  e.preventDefault();
                  onSelect(w.id);
                }
              }}
            >
              {/* aria-label wins for assistive tech; <title> is the mouse tooltip */}
              <title>{`${w.nameEn} ${w.nameJa}`}</title>
            </path>
          );
        })}
        {/* label the active ward at its centroid */}
        {active &&
          (() => {
            const s = shapes.find((x) => x.id === active);
            if (!s) return null;
            return (
              <g pointerEvents="none">
                <text
                  x={s.cx}
                  y={s.cy}
                  textAnchor="middle"
                  // Font size is in viewBox units, so it shrinks with the map.
                  // Stepping it up on narrow screens keeps the label near 13px
                  // on a phone, where a fixed 22 units rendered at about 9px.
                  className="fill-white text-[32px] font-bold sm:text-[26px] lg:text-[22px]"
                  paintOrder="stroke"
                  stroke="#1e293b"
                  strokeWidth="5"
                >
                  {locale === "ja" ? s.nameJa : s.nameEn}
                </text>
              </g>
            );
          })()}
      </svg>

      {/* legend: same linear scale as the fills, with units and a marker
          for the selected ward */}
      <div className="mt-2">
        <div
          className="relative h-2 rounded-full"
          style={{
            background: `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1]
              .map((x) => `${scaleColor(x)} ${x * 100}%`)
              .join(", ")})`,
          }}
        >
          {selected && rents[selected] != null && (
            <span
              aria-hidden
              className="absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full bg-slate-900 ring-2 ring-white dark:bg-white dark:ring-slate-900"
              style={{ left: `${t(selected) * 100}%` }}
            />
          )}
        </div>
        <div className="mt-1 flex justify-between text-xs tabular-nums text-slate-500 dark:text-slate-400">
          <span>{formatMan(min)}円</span>
          <span>{formatMan((min + max) / 2)}円</span>
          <span>{formatMan(max)}円</span>
        </div>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {t9.legendCaption(layout, t9.buildingLabels[building])}
        </p>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {t9.mapHint}
      </p>

      {/* hover/selection info card */}
      <div className="mt-3 min-h-[5.5rem] rounded-xl border border-slate-200 bg-white/70 p-3 text-sm dark:border-slate-700 dark:bg-slate-800/70">
        {activeWard ? (
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">
                {locale === "ja" ? (
                  <>
                    {activeWard.nameJa}{" "}
                    <span className="text-slate-500 dark:text-slate-400">{activeWard.nameEn}</span>
                  </>
                ) : (
                  <>
                    {activeWard.nameEn}{" "}
                    <span className="text-slate-500 dark:text-slate-400">{activeWard.nameJa}</span>
                  </>
                )}
              </span>
              <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                {rents[activeWard.id] != null
                  ? formatMan(rents[activeWard.id])
                  : t9.noData}
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {" "}
                  {t9.perMonth} · {layout}
                </span>
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {locale === "ja" ? activeWard.blurbJa : activeWard.blurb}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              🚉 {locale === "ja" ? activeWard.accessJa : activeWard.access}
            </p>
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">&nbsp;</p>
        )}
      </div>
    </div>
  );
}
