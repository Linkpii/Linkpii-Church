"use client";

import { useId, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "./ChartTooltip";
import { BarGradient } from "./BarGradient";

// Magnitude comparison across nominal categories (no natural order) — the
// dataviz skill's rule here is sequential color, ONE hue for every bar
// (never a value-ramp / darker-where-bigger on nominal categories). The hue is
// the Linkpii gold. Colours are CSS variables (globals.css), so the chart
// follows light/dark without re-rendering or a second hard-coded palette.
const SEQUENTIAL_HUE = "var(--chart-1)";
// One step darker (lighter in dark mode) — the hovered bar "lifts", per the
// dataviz skill's interaction rules (a hovered mark should visibly respond).
const SEQUENTIAL_HUE_HOVER = "var(--chart-1-hover)";

export type MagnitudeDatum = { label: string; value: number };

export function MagnitudeBarChart({
  data,
  height = 260,
  valueSuffix = "",
}: {
  data: MagnitudeDatum[];
  height?: number;
  valueSuffix?: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const baseId = `mag-${uid}`;
  const hoverId = `mag-${uid}-h`;

  if (data.length === 0) {
    return <p className="text-sm text-muted py-10 text-center">No data yet.</p>;
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 24, right: 12, left: 0, bottom: 4 }} barCategoryGap="26%">
        <defs>
          <BarGradient id={baseId} color={SEQUENTIAL_HUE} />
          <BarGradient id={hoverId} color={SEQUENTIAL_HUE_HOVER} />
        </defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 5" />
        <XAxis
          dataKey="label"
          axisLine={{ stroke: "var(--chart-axis-line)" }}
          tickLine={false}
          tick={{ fill: "var(--chart-axis-text)", fontSize: 12 }}
          interval={0}
        />
        <YAxis hide domain={[0, (max: number) => Math.ceil(max * 1.2) || 1]} />
        {/* The cursor rect highlights the whole category band on hover — not
            just the bar's own pixels — so the hit target is bigger than the
            mark, per the dataviz skill. Recharts computes it from the
            category scale automatically, no extra geometry needed. */}
        <Tooltip
          cursor={{ fill: "var(--primary-soft)", opacity: 0.7 }}
          content={(props) => (
            <ChartTooltip {...props} color={SEQUENTIAL_HUE} formatValue={(v) => `${v.toLocaleString()}${valueSuffix}`} />
          )}
        />
        <Bar
          dataKey="value"
          radius={[8, 8, 0, 0]}
          maxBarSize={44}
          isAnimationActive={false}
          onMouseEnter={(_, index) => setActiveIndex(index)}
          onMouseLeave={() => setActiveIndex(null)}
        >
          {data.map((_, i) => (
            <Cell key={i} fill={`url(#${i === activeIndex ? hoverId : baseId})`} />
          ))}
          <LabelList
            dataKey="value"
            position="top"
            formatter={(v: string | number | boolean | null | undefined) =>
              v === null || v === undefined ? "" : `${Number(v).toLocaleString()}${valueSuffix}`
            }
            style={{ fill: "var(--chart-label)", fontSize: 13, fontWeight: 700 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
