export function renderMoistureChart(readings, alertThresholdPct) {
  if (!readings || readings.length === 0) {
    return `<div class="loading-state">No moisture readings recorded yet.</div>`;
  }
  const w = 640;
  const h = 190;
  const padL = 36;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const minTs = readings[0].ts;
  const maxTs = readings[readings.length - 1].ts || minTs + 1;
  const spanTs = Math.max(1, maxTs - minTs);

  const pts = readings.map((r, idx) => {
    const x =
      readings.length === 1
        ? padL + plotW / 2
        : padL + ((r.ts - minTs) / spanTs) * plotW;
    const pct = Math.max(0, Math.min(100, Number(r.moisture_pct || 0)));
    const y = padT + plotH - (pct / 100) * plotH;
    return { x, y, pct, idx };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} ` +
    `L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const threshY = padT + plotH - (Math.max(0, Math.min(100, alertThresholdPct)) / 100) * plotH;

  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Soil moisture percentage chart">
    <defs>
      <linearGradient id="m-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#16a34a" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#16a34a" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.15"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.15"/>
    <line x1="${padL}" y1="${threshY.toFixed(1)}" x2="${w - padR}" y2="${threshY.toFixed(1)}" stroke="#dc2626" stroke-dasharray="4 4" stroke-width="1.5"/>
    <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.6">100%</text>
    <text x="${padL - 4}" y="${threshY + 3}" text-anchor="end" font-size="10" fill="#dc2626">${alertThresholdPct}%</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.6">0%</text>
    <path d="${areaPath}" fill="url(#m-grad)"/>
    <path d="${linePath}" fill="none" stroke="#16a34a" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`;
}

export function renderLuxChart(readings, luxMin, luxMax) {
  const valid = (readings || []).filter((r) => r.lux_compensated !== null && r.lux_compensated !== undefined);
  if (valid.length === 0) {
    return `<div class="loading-state">No ambient light readings recorded yet.</div>`;
  }
  const w = 640;
  const h = 170;
  const padL = 46;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxVal = Math.max(luxMax || 1000, ...valid.map((r) => Number(r.lux_compensated || 0)), 500);
  const barW = Math.max(3, Math.min(18, plotW / valid.length - 2));

  const bars = valid
    .map((r, i) => {
      const val = Number(r.lux_compensated || 0);
      const x = padL + (i / Math.max(1, valid.length)) * plotW;
      const barH = Math.max(2, (val / maxVal) * plotH);
      const y = padT + plotH - barH;
      const fill = val < luxMin ? "#94a3b8" : val > luxMax ? "#f59e0b" : "#eab308";
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="${fill}" opacity="0.88"/>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Ambient light lux history">
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.15"/>
    <text x="${padL - 4}" y="${padT + 9}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.6">${Math.round(maxVal)}</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.6">0 lx</text>
    ${bars}
  </svg>`;
}
