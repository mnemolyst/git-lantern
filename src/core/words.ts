export function duration(ms: number) {
  const s = ms / 1000;
  return s < 90 ? `${Math.max(1, Math.round(s))} second${s < 1.5 ? "" : "s"}` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`;
}
