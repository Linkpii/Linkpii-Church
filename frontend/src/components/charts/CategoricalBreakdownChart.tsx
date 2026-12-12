"use client";

import { useId, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "./ChartTooltip";
import { BarGradient } from "./BarGradient";

// Fixed categorical slot order (validated together — see the dataviz
// skill's palette.md). Never re-ordered by value: a category keeps its
// color even as counts change week to week.
const SLOT_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
// Each slot's hovered step (darker in light mode, lighter in dark mode).
const SLOT_HOVER_COLORS = ["var(--chart-1-hover)", "var(--chart-2-hover)", "var(--chart-3-hover)", "var(--chart-4-hover)"];

export type CategoricalDatum = { label: string; value: number };

// Slots 3 (aqua) and 4 (yellow) sit below 3:1 contrast on the light
// surface — the dataviz skill's "relief rule" for that case is mandatory
// visible direct labels, which this chart always renders.
export function CategoricalBreakdownChart({ data, height = 260 }: { data: CategoricalDatum[]; height?: number }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");

  if (data.length === 0) {
    return <p className="text-sm text-muted py-10 text-center">No check-ins yet.</p>;
  }

  const total = data.reduce((sum, d) => sum + d.value, 0);
  const colorForLabel = (label: string) => {
    const i = data.findIndex((d) => d.label === label);
    return SLOT_COLORS[(i < 0 ? 0 : i) % SLOT_COLORS.length];
  };

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 24, right: 12, left: 0, bottom: 4 }} barCategoryGap="26%">
        <defs>
          {SLOT_COLORS.map((color, i) => (
            <BarGradient key={`b${i}`} id={`cat-${uid}-${i}`} color={color} />
          ))}
          {SLOT_HOVER_COLORS.map((color, i) => (
            <BarGradient key={`h${i}`} id={`cat-${uid}-${i}-h`} color={color} />
          ))}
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
        {/* Same category-wide cursor highlight as MagnitudeBarChart — see
            the comment there. The tooltip also surfaces each slice's share
            of the total, which the direct labels alone don't show. */}
        <Tooltip
          cursor={{ fill: "var(--primary-soft)", opacity: 0.7 }}
          content={(props) => (
            <ChartTooltip
              {...props}
              color={colorForLabel}
              formatValue={(v) => `${v.toLocaleString()}${total > 0 ? ` (${Math.round((v / total) * 100)}%)` : ""}`}
            />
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
          {data.map((_, i) => {
            const slot = i % SLOT_COLORS.length;
            return <Cell key={i} fill={`url(#cat-${uid}-${slot}${i === activeIndex ? "-h" : ""})`} />;
          })}
          <LabelList
            dataKey="value"
            position="top"
            formatter={(v: string | number | boolean | null | undefined) =>
              v === null || v === undefined ? "" : Number(v).toLocaleString()
            }
            style={{ fill: "var(--chart-label)", fontSize: 13, fontWeight: 700 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
