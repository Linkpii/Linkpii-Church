// A soft top-to-bottom shine for bars: the series colour, lightened a little
// at the top. Defined from the same CSS variables as the bars, so it follows
// the light/dark theme with no extra code.
export function BarGradient({ id, color }: { id: string; color: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" style={{ stopColor: `color-mix(in srgb, ${color} 78%, white)` }} />
      <stop offset="100%" style={{ stopColor: color }} />
    </linearGradient>
  );
}
